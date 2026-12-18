from datetime import datetime, timezone
import hmac
from urllib.parse import urlencode

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from fastapi.responses import RedirectResponse
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from backend.config import settings
from backend.core.audit import write_audit_log
from backend.core.auth import AuthContext, get_current_user_only, require_auth
from backend.core.mailer import send_email
from backend.core.permission import resolve_user_scope
from backend.core.rate_limit import AttemptLimiter
from backend.core.security import (
    create_access_token,
    generate_otp_code,
    hash_password,
    verify_password,
)
from backend.core.ulid import generate_id
from backend.database import get_db
from backend.models import (
    AccessGrant,
    AgencyMembership,
    Invite,
    Organization,
    SignInMethod,
    User,
)
from backend.schemas.common import (
    CompleteProfileRequest,
    GoogleMockOrCodeRequest,
    InviteAcceptRequest,
    InviteOnboardRequest,
    LinkMethodRequest,
    LoginRequest,
    RegisterRequest,
    VerifyEmailRequest,
)

router = APIRouter(prefix="/api/auth", tags=["auth"])

_invite_attempts = AttemptLimiter(max_attempts=5, window_seconds=900)


def _invite_attempt_key(request: Request, token: str) -> str:
    return f"{request.client.host if request.client else 'unknown'}:{token}"


def _check_invite_attempts(request: Request, token: str) -> str:
    key = _invite_attempt_key(request, token)
    retry = _invite_attempts.retry_after(key)
    if retry is not None:
        raise HTTPException(status_code=429, detail="Too many invalid invite codes. Try again later.", headers={"Retry-After": str(retry)})
    return key


def _claim_pending_invite(db: Session, invite: Invite, now: datetime) -> None:
    result = db.execute(
        update(Invite)
        .where(Invite.id == invite.id, Invite.status == "pending")
        .values(status="accepted", accepted_at=now)
    )
    if result.rowcount != 1:
        db.rollback()
        raise HTTPException(status_code=409, detail="Invite has already been accepted")


def _normalize_email(email: str) -> str:
    return email.strip().lower()


def _issue_user_session(response: Response, user: User, org_id: str | None) -> str:
    token = create_access_token(
        subject=user.id,
        extra={"kind": "user", "email": user.email, "org_id": org_id},
    )
    response.set_cookie(
        key="dam_token",
        value=token,
        httponly=True,
        samesite="lax",
        max_age=settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60,
    )
    return token


@router.post("/register", status_code=status.HTTP_201_CREATED)
def register_email_password(payload: RegisterRequest, db: Session = Depends(get_db)):
    email = _normalize_email(payload.email)
    existing = db.scalar(select(User).where(User.email == email))
    if existing:
        raise HTTPException(status_code=409, detail="An account with this email already exists")

    code = generate_otp_code()
    user = User(
        id=generate_id(),
        email=email,
        name=payload.name.strip(),
        function_name=payload.function_name.strip(),
        email_verified=False,
        email_verification_code=code,
        password_hash=hash_password(payload.password),
    )
    db.add(user)
    db.flush()
    db.add(
        SignInMethod(
            id=generate_id(),
            user_id=user.id,
            provider="password",
            provider_uid=email,
            verified=False,
        )
    )
    db.commit()

    send_email(
        email,
        "Verify your DAM email address",
        f"Your verification code is: {code}",
    )
    return {
        "user_id": user.id,
        "email": user.email,
        "email_verified": False,
        "message": "Verification code sent. Verify your email before signing in.",
    }


@router.post("/verify-email")
def verify_email(payload: VerifyEmailRequest, db: Session = Depends(get_db)):
    email = _normalize_email(payload.email)
    user = db.scalar(select(User).where(User.email == email))
    if not user:
        raise HTTPException(status_code=404, detail="Account not found")
    if user.email_verified:
        return {"verified": True}
    if not user.email_verification_code or user.email_verification_code != payload.code.strip():
        raise HTTPException(status_code=400, detail="Invalid verification code")

    user.email_verified = True
    user.email_verification_code = None
    method = db.scalar(
        select(SignInMethod).where(
            SignInMethod.user_id == user.id,
            SignInMethod.provider == "password",
        )
    )
    if method:
        method.verified = True
    db.commit()
    return {"verified": True}


@router.post("/login")
def login_email_password(payload: LoginRequest, response: Response, db: Session = Depends(get_db)):
    email = _normalize_email(payload.email)
    user = db.scalar(select(User).where(User.email == email))
    if not user or not verify_password(payload.password, user.password_hash):
        raise HTTPException(status_code=401, detail="Invalid email or password")
    if not user.email_verified:
        raise HTTPException(status_code=403, detail="Email must be verified before signing in")

    memberships = db.scalars(
        select(AgencyMembership).where(AgencyMembership.user_id == user.id)
    ).all()
    selected_org = payload.org_id
    if not selected_org:
        active_m = next((m for m in memberships if m.approval_status == "active"), None)
        selected_org = active_m.org_id if active_m else (memberships[0].org_id if memberships else None)

    selected_membership = next((m for m in memberships if m.org_id == selected_org), None)
    if selected_membership and selected_membership.approval_status in {"inactive", "deactivated", "rejected"}:
        raise HTTPException(
            status_code=403,
            detail=f"Membership status is '{selected_membership.approval_status}'",
        )

    token = _issue_user_session(response, user, selected_org)
    if selected_org:
        write_audit_log(
            db,
            org_id=selected_org,
            user_id=user.id,
            action="login",
            resource_type="user",
            resource_id=user.id,
            resource_name=user.email,
            metadata={"method": "password"},
        )
        db.commit()

    return {
        "access_token": token,
        "token_type": "bearer",
        "user": {
            "id": user.id,
            "email": user.email,
            "name": user.name,
            "function_name": user.function_name,
        },
        "active_org_id": selected_org,
        "memberships": [
            {
                "org_id": m.org_id,
                "role": m.role,
                "approval_status": m.approval_status,
            }
            for m in memberships
        ],
    }


@router.get("/google")
def google_oauth_start():
    if not settings.GOOGLE_CLIENT_ID:
        raise HTTPException(
            status_code=501,
            detail="Google OAuth is not configured. Use /api/auth/google/mock in dev or configure GOOGLE_CLIENT_ID.",
        )
    params = urlencode(
        {
            "client_id": settings.GOOGLE_CLIENT_ID,
            "redirect_uri": settings.GOOGLE_REDIRECT_URL,
            "response_type": "code",
            "scope": "openid email profile",
            "access_type": "offline",
            "prompt": "consent",
        }
    )
    return RedirectResponse(url=f"https://accounts.google.com/o/oauth2/v2/auth?{params}")


@router.get("/google/callback")
async def google_oauth_callback(code: str = Query(...), response: Response = None, db: Session = Depends(get_db)):
    if not settings.GOOGLE_CLIENT_ID or not settings.GOOGLE_CLIENT_SECRET:
        raise HTTPException(status_code=501, detail="Google OAuth credentials missing")

    async with httpx.AsyncClient(timeout=15) as client:
        token_resp = await client.post(
            "https://oauth2.googleapis.com/token",
            data={
                "code": code,
                "client_id": settings.GOOGLE_CLIENT_ID,
                "client_secret": settings.GOOGLE_CLIENT_SECRET,
                "redirect_uri": settings.GOOGLE_REDIRECT_URL,
                "grant_type": "authorization_code",
            },
        )
        if token_resp.status_code != 200:
            raise HTTPException(status_code=400, detail="Google OAuth token exchange failed")
        access_token = token_resp.json().get("access_token")
        userinfo_resp = await client.get(
            "https://www.googleapis.com/oauth2/v3/userinfo",
            headers={"Authorization": f"Bearer {access_token}"},
        )
        if userinfo_resp.status_code != 200:
            raise HTTPException(status_code=400, detail="Failed to fetch Google user profile")
        info = userinfo_resp.json()

    return _handle_google_login(
        db=db,
        response=response,
        email=_normalize_email(info["email"]),
        name=info.get("name", ""),
        google_sub=info["sub"],
        org_id=None,
    )


@router.post("/google/dev")
def google_dev_login(payload: GoogleMockOrCodeRequest, response: Response, db: Session = Depends(get_db)):
    """Development/staging Google sign-in endpoint when OAuth credentials aren't configured."""
    if settings.APP_ENV not in ("development", "test"):
        raise HTTPException(status_code=403, detail="Dev Google login disabled in production")
    email = _normalize_email(payload.email)
    sub = payload.google_sub or f"google-dev-{email}"
    return _handle_google_login(
        db=db,
        response=response,
        email=email,
        name=payload.name or email.split("@")[0],
        google_sub=sub,
        org_id=payload.org_id,
    )


def _handle_google_login(
    *,
    db: Session,
    response: Response,
    email: str,
    name: str,
    google_sub: str,
    org_id: str | None,
):
    user = db.scalar(select(User).where(User.google_sub == google_sub))
    if not user:
        by_email = db.scalar(select(User).where(User.email == email))
        if by_email:
            # Rule from User Flow Stage 2: Second sign-in method requires explicit confirmation
            method = db.scalar(
                select(SignInMethod).where(
                    SignInMethod.user_id == by_email.id,
                    SignInMethod.provider == "google",
                )
            )
            if not method or not method.verified:
                code = generate_otp_code()
                by_email.email_verification_code = code
                db.commit()
                send_email(
                    email,
                    "Confirm linking Google sign-in to your DAM account",
                    f"Confirmation code to link Google login: {code}",
                )
                return {
                    "link_confirmation_required": True,
                    "email": email,
                    "message": "An account already exists with this email. Sign in with password and confirm linking Google.",
                }
            user = by_email
        else:
            user = User(
                id=generate_id(),
                email=email,
                name=name,
                email_verified=True,
                google_sub=google_sub,
            )
            db.add(user)
            db.flush()
            db.add(
                SignInMethod(
                    id=generate_id(),
                    user_id=user.id,
                    provider="google",
                    provider_uid=google_sub,
                    verified=True,
                )
            )
            db.commit()

    memberships = db.scalars(
        select(AgencyMembership).where(AgencyMembership.user_id == user.id)
    ).all()
    selected_org = org_id
    if not selected_org:
        active_m = next((m for m in memberships if m.approval_status == "active"), None)
        selected_org = active_m.org_id if active_m else (memberships[0].org_id if memberships else None)

    token = _issue_user_session(response, user, selected_org)
    if selected_org:
        write_audit_log(
            db,
            org_id=selected_org,
            user_id=user.id,
            action="login",
            resource_type="user",
            resource_id=user.id,
            resource_name=user.email,
            metadata={"method": "google"},
        )
        db.commit()

    return {
        "access_token": token,
        "token_type": "bearer",
        "user": {
            "id": user.id,
            "email": user.email,
            "name": user.name,
            "function_name": user.function_name,
        },
        "active_org_id": selected_org,
        "memberships": [
            {
                "org_id": m.org_id,
                "role": m.role,
                "approval_status": m.approval_status,
            }
            for m in memberships
        ],
    }


@router.post("/link-method")
def link_signin_method(
    payload: LinkMethodRequest,
    user_and_org: tuple[User, str | None] = Depends(get_current_user_only),
    db: Session = Depends(get_db),
):
    user, _ = user_and_org
    if payload.provider == "google":
        if not payload.confirmation_code or payload.confirmation_code != user.email_verification_code:
            raise HTTPException(status_code=400, detail="Invalid confirmation code for linking Google sign-in")
        sub = payload.google_sub or f"google-dev-{user.email}"
        user.google_sub = sub
        user.email_verification_code = None
        existing = db.scalar(
            select(SignInMethod).where(SignInMethod.user_id == user.id, SignInMethod.provider == "google")
        )
        if existing:
            existing.verified = True
            existing.provider_uid = sub
        else:
            db.add(
                SignInMethod(
                    id=generate_id(),
                    user_id=user.id,
                    provider="google",
                    provider_uid=sub,
                    verified=True,
                )
            )
        db.commit()
        return {"linked": "google"}

    if payload.provider == "password":
        if not payload.password or len(payload.password) < 8:
            raise HTTPException(status_code=400, detail="Password must be at least 8 characters")
        user.password_hash = hash_password(payload.password)
        existing = db.scalar(
            select(SignInMethod).where(SignInMethod.user_id == user.id, SignInMethod.provider == "password")
        )
        if not existing:
            db.add(
                SignInMethod(
                    id=generate_id(),
                    user_id=user.id,
                    provider="password",
                    provider_uid=user.email,
                    verified=True,
                )
            )
        db.commit()
        return {"linked": "password"}

    raise HTTPException(status_code=400, detail="Unsupported provider")


@router.post("/complete-profile")
def complete_profile(
    payload: CompleteProfileRequest,
    user_and_org: tuple[User, str | None] = Depends(get_current_user_only),
    db: Session = Depends(get_db),
):
    """Self-signup profile completion: sets name + function and creates a pending agency membership if org_id is given."""
    user, session_org = user_and_org
    user.name = payload.name.strip()
    user.function_name = payload.function_name.strip()

    target_org_id = payload.org_id or session_org
    membership_status = None
    if target_org_id:
        org = db.get(Organization, target_org_id)
        if not org:
            raise HTTPException(status_code=404, detail="Organization not found")
        membership = db.scalar(
            select(AgencyMembership).where(
                AgencyMembership.org_id == target_org_id,
                AgencyMembership.user_id == user.id,
            )
        )
        if not membership:
            membership = AgencyMembership(
                id=generate_id(),
                org_id=target_org_id,
                user_id=user.id,
                role="team_member",
                approval_status="pending",
                function_name=user.function_name,
            )
            db.add(membership)
        else:
            membership.function_name = user.function_name
        membership_status = membership.approval_status

    db.commit()
    return {
        "user_id": user.id,
        "name": user.name,
        "function_name": user.function_name,
        "org_id": target_org_id,
        "approval_status": membership_status,
    }


@router.post("/invite/{token}")
def accept_invite(
    token: str,
    payload: InviteAcceptRequest,
    request: Request,
    response: Response,
    user_and_org: tuple[User, str | None] = Depends(get_current_user_only),
    db: Session = Depends(get_db),
):
    """Accept an invite link.
    SECURITY (Audit D1 fix):
    Must prove ownership of invite.email either by:
      - signed-in session user's verified email == invite.email, OR
      - providing the verification_code sent to invite.email (for existing users linking another email).
    Different email without valid verification_code -> 403 Forbidden.
    """
    user, _ = user_and_org
    invite = db.scalar(select(Invite).where(Invite.token == token))
    if not invite or invite.status != "pending":
        raise HTTPException(status_code=404, detail="Invite not found or already used")

    now = datetime.now(timezone.utc)
    exp = invite.expires_at if invite.expires_at.tzinfo else invite.expires_at.replace(tzinfo=timezone.utc)
    if exp <= now:
        invite.status = "expired"
        db.commit()
        raise HTTPException(status_code=410, detail="Invite has expired")

    same_email = user.email.lower() == invite.email.lower()
    attempt_key = _check_invite_attempts(request, token)
    valid_code = bool(payload.verification_code and hmac.compare_digest(payload.verification_code.strip(), invite.verification_code))
    if not same_email and not valid_code:
        _invite_attempts.record_failure(attempt_key)
        raise HTTPException(
            status_code=403,
            detail="This invite is bound to another email address. Sign in with the invited email or supply the verification code.",
        )

    _claim_pending_invite(db, invite, now)
    _invite_attempts.clear(attempt_key)

    if payload.name:
        user.name = payload.name.strip()
    if invite.function_name and not user.function_name:
        user.function_name = invite.function_name
    if payload.password and not user.password_hash:
        user.password_hash = hash_password(payload.password)

    membership = db.scalar(
        select(AgencyMembership).where(
            AgencyMembership.org_id == invite.org_id,
            AgencyMembership.user_id == user.id,
        )
    )
    if not membership:
        membership = AgencyMembership(
            id=generate_id(),
            org_id=invite.org_id,
            user_id=user.id,
            role=invite.role,
            approval_status="active",
            function_name=invite.function_name or user.function_name,
        )
        db.add(membership)
    else:
        membership.role = invite.role
        membership.approval_status = "active"

    # Apply pre-set grants atomically in the same transaction
    for g in invite.grants_json or []:
        db.add(
            AccessGrant(
                id=generate_id(),
                org_id=invite.org_id,
                principal_type="user",
                principal_id=user.id,
                scope_type=g["scope_type"],
                scope_id=g["scope_id"],
                data_sets=g.get("data_sets"),
                source="explicit",
                granted_by=invite.invited_by,
            )
        )

    write_audit_log(
        db,
        org_id=invite.org_id,
        user_id=user.id,
        action="invite_accept",
        resource_type="user",
        resource_id=user.id,
        resource_name=user.email,
        metadata={"role": invite.role, "grants_count": len(invite.grants_json or [])},
    )
    db.commit()

    new_token = _issue_user_session(response, user, invite.org_id)
    return {
        "accepted": True,
        "org_id": invite.org_id,
        "role": membership.role,
        "access_token": new_token,
    }


@router.post("/invite/{token}/onboard")
def onboard_and_accept_invite(
    token: str,
    payload: InviteOnboardRequest,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
):
    """One-step onboarding for invited users: verify invite code, create verified account, and accept invite."""
    invite = db.scalar(select(Invite).where(Invite.token == token))
    if not invite or invite.status != "pending":
        raise HTTPException(status_code=404, detail="Invite not found or already used")

    now = datetime.now(timezone.utc)
    exp = invite.expires_at if invite.expires_at.tzinfo else invite.expires_at.replace(tzinfo=timezone.utc)
    if exp <= now:
        invite.status = "expired"
        db.commit()
        raise HTTPException(status_code=410, detail="Invite has expired")

    attempt_key = _check_invite_attempts(request, token)
    if not hmac.compare_digest(payload.verification_code.strip(), invite.verification_code):
        _invite_attempts.record_failure(attempt_key)
        raise HTTPException(status_code=403, detail="Invalid invite verification code")

    email = _normalize_email(invite.email)
    user = db.scalar(select(User).where(User.email == email))
    if user:
        if user.password_hash:
            if not verify_password(payload.password, user.password_hash):
                raise HTTPException(
                    status_code=409,
                    detail="An account with this email already exists. Please sign in with your password or enter the matching password.",
                )
    _claim_pending_invite(db, invite, now)
    _invite_attempts.clear(attempt_key)
    if user:
        if not user.password_hash:
            user.password_hash = hash_password(payload.password)
            db.add(
                SignInMethod(
                    id=generate_id(),
                    user_id=user.id,
                    provider="password",
                    provider_uid=email,
                    verified=True,
                )
            )
        user.email_verified = True
        if payload.name.strip():
            user.name = payload.name.strip()
    else:
        user = User(
            id=generate_id(),
            email=email,
            name=payload.name.strip(),
            function_name=invite.function_name or "",
            email_verified=True,
            password_hash=hash_password(payload.password),
        )
        db.add(user)
        db.flush()
        db.add(
            SignInMethod(
                id=generate_id(),
                user_id=user.id,
                provider="password",
                provider_uid=email,
                verified=True,
            )
        )

    membership = db.scalar(
        select(AgencyMembership).where(
            AgencyMembership.org_id == invite.org_id,
            AgencyMembership.user_id == user.id,
        )
    )
    if not membership:
        membership = AgencyMembership(
            id=generate_id(),
            org_id=invite.org_id,
            user_id=user.id,
            role=invite.role,
            approval_status="active",
            function_name=invite.function_name or user.function_name,
        )
        db.add(membership)
    else:
        membership.role = invite.role
        membership.approval_status = "active"

    for g in invite.grants_json or []:
        db.add(
            AccessGrant(
                id=generate_id(),
                org_id=invite.org_id,
                principal_type="user",
                principal_id=user.id,
                scope_type=g["scope_type"],
                scope_id=g["scope_id"],
                data_sets=g.get("data_sets"),
                source="explicit",
                granted_by=invite.invited_by,
            )
        )

    write_audit_log(
        db,
        org_id=invite.org_id,
        user_id=user.id,
        action="invite_accept",
        resource_type="user",
        resource_id=user.id,
        resource_name=user.email,
        metadata={"role": invite.role, "grants_count": len(invite.grants_json or []), "onboarded": True},
    )
    db.commit()

    new_token = _issue_user_session(response, user, invite.org_id)
    return {
        "accepted": True,
        "org_id": invite.org_id,
        "role": membership.role,
        "access_token": new_token,
    }


@router.get("/me")
def get_me(
    user_and_org: tuple[User, str | None] = Depends(get_current_user_only),
    db: Session = Depends(get_db),
):
    user, active_org_id = user_and_org
    memberships = db.scalars(select(AgencyMembership).where(AgencyMembership.user_id == user.id)).all()
    methods = db.scalars(select(SignInMethod).where(SignInMethod.user_id == user.id)).all()

    active_membership = None
    if active_org_id:
        active_membership = next((m for m in memberships if m.org_id == active_org_id), None)
    if not active_membership:
        active_membership = next((m for m in memberships if m.approval_status == "active"), None)

    scope_summary = None
    if active_membership and active_membership.approval_status == "active":
        scope = resolve_user_scope(db, active_membership.org_id, user.id, active_membership.role)
        scope_summary = {
            "is_org_admin": scope.is_org_admin,
            "vertical_ids": sorted(scope.accessible_vertical_ids),
            "company_ids": sorted(scope.accessible_company_ids),
            "project_ids": sorted(scope.accessible_project_ids),
        }

    return {
        "user": {
            "id": user.id,
            "email": user.email,
            "name": user.name,
            "function_name": user.function_name,
            "email_verified": user.email_verified,
        },
        "sign_in_methods": [{"provider": m.provider, "verified": m.verified} for m in methods],
        "memberships": [
            {
                "org_id": m.org_id,
                "role": m.role,
                "approval_status": m.approval_status,
                "function_name": m.function_name,
            }
            for m in memberships
        ],
        "active_org_id": active_membership.org_id if active_membership else None,
        "active_role": active_membership.role if active_membership else None,
        "active_approval_status": active_membership.approval_status if active_membership else None,
        "scope": scope_summary,
    }


@router.post("/logout")
def logout(
    response: Response,
    user_and_org: tuple[User, str | None] = Depends(get_current_user_only),
    db: Session = Depends(get_db),
):
    user, org_id = user_and_org
    if org_id:
        write_audit_log(
            db,
            org_id=org_id,
            user_id=user.id,
            action="logout",
            resource_type="user",
            resource_id=user.id,
            resource_name=user.email,
        )
        db.commit()
    response.delete_cookie("dam_token")
    return {"logged_out": True}
