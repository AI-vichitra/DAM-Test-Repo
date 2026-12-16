from datetime import datetime, timedelta, timezone
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.config import settings
from backend.core.audit import write_audit_log
from backend.core.auth import AuthContext, get_role_level, require_role
from backend.core.mailer import send_email
from backend.core.permission import can_grantor_grant_scope, resolve_user_scope
from backend.core.security import generate_otp_code, generate_token, utcnow
from backend.core.ulid import generate_id
from backend.database import get_db
from backend.models import Invite, Organization
from backend.schemas.common import InviteCreateRequest

router = APIRouter(prefix="/api/invites", tags=["invites"])


@router.get("")
def list_invites(
    ctx: AuthContext = Depends(require_role("dept_head")),
    db: Session = Depends(get_db),
):
    rows = db.scalars(
        select(Invite).where(Invite.org_id == ctx.org_id).order_by(Invite.created_at.desc())
    ).all()
    return [
        {
            "id": i.id,
            "email": i.email,
            "role": i.role,
            "function_name": i.function_name,
            "grants": i.grants_json,
            "status": i.status,
            "token": i.token,
            "verification_code": i.verification_code,
            "expires_at": i.expires_at,
            "created_at": i.created_at,
        }
        for i in rows
    ]


@router.post("/create", status_code=status.HTTP_201_CREATED)
def create_invite(
    payload: InviteCreateRequest,
    ctx: AuthContext = Depends(require_role("dept_head")),
    db: Session = Depends(get_db),
):
    if get_role_level(payload.role) > get_role_level(ctx.role):
        raise HTTPException(status_code=403, detail="Cannot invite a user with a higher role than your own")

    granter_scope = resolve_user_scope(db, ctx.org_id, ctx.user_id, ctx.role)
    for g in payload.grants:
        if not can_grantor_grant_scope(db, ctx, granter_scope, g.scope_type, g.scope_id, g.data_sets):
            raise HTTPException(
                status_code=403,
                detail=f"You cannot grant scope '{g.scope_type}:{g.scope_id}' because you do not hold it",
            )

    email = payload.email.strip().lower()
    tok = generate_token(24)
    code = generate_otp_code()
    inv = Invite(
        id=generate_id(),
        org_id=ctx.org_id,
        email=email,
        role=payload.role,
        function_name=payload.function_name.strip(),
        grants_json=[g.model_dump() for g in payload.grants],
        token=tok,
        verification_code=code,
        status="pending",
        invited_by=ctx.user_id,
        expires_at=utcnow() + timedelta(days=payload.expires_days),
    )
    db.add(inv)
    write_audit_log(
        db,
        org_id=ctx.org_id,
        user_id=ctx.user_id,
        action="invite_create",
        resource_type="invite",
        resource_id=inv.id,
        resource_name=email,
        metadata={"role": payload.role, "grants_count": len(payload.grants)},
    )
    db.commit()

    invite_url = f"{settings.FRONTEND_URL}/invite/{tok}"
    email_sent, email_err = send_email(
        email,
        f"Invitation to join {ctx.org.name} on DAM",
        (
            f"Hello,\n\n"
            f"You have been invited to join {ctx.org.name} as {payload.role.replace('_', ' ')}.\n\n"
            f"Open your invite link to set up your account and join:\n{invite_url}\n\n"
            f"Verification code: {code}\n"
            f"This invite expires in {payload.expires_days} days.\n"
        ),
    )
    return {
        "id": inv.id,
        "email": inv.email,
        "role": inv.role,
        "token": inv.token,
        "invite_url": invite_url,
        "verification_code": inv.verification_code,
        "expires_at": inv.expires_at,
        "email_sent": email_sent,
        "email_error": email_err,
    }


@router.get("/validate/{token}")
def validate_invite(token: str, db: Session = Depends(get_db)):
    inv = db.scalar(select(Invite).where(Invite.token == token))
    if not inv:
        raise HTTPException(status_code=404, detail="Invite not found")

    now = datetime.now(timezone.utc)
    exp = inv.expires_at if inv.expires_at.tzinfo else inv.expires_at.replace(tzinfo=timezone.utc)
    if inv.status == "pending" and exp <= now:
        inv.status = "expired"
        db.commit()

    org = db.get(Organization, inv.org_id)
    return {
        "valid": inv.status == "pending",
        "status": inv.status,
        "email": inv.email,
        "role": inv.role,
        "org_name": org.name if org else "",
        "expires_at": inv.expires_at,
    }
