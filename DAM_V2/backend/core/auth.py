from dataclasses import dataclass
from fastapi import Depends, Header, HTTPException, Request, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.config import settings
from backend.core.security import decode_token
from backend.database import get_db
from backend.models import AgencyMembership, Organization, User


@dataclass
class AuthContext:
    user: User
    org: Organization
    membership: AgencyMembership

    @property
    def user_id(self) -> str:
        return self.user.id

    @property
    def org_id(self) -> str:
        return self.org.id

    @property
    def role(self) -> str:
        return self.membership.role


ROLE_LEVELS: dict[str, int] = {
    "intern": 1,
    "team_member": 2,
    "team_lead": 3,
    "dept_head": 4,
    "admin": 5,
}


def get_role_level(role: str) -> int:
    return ROLE_LEVELS.get(role, 0)


def _extract_bearer(authorization: str | None) -> str | None:
    if not authorization:
        return None
    parts = authorization.split(" ", 1)
    if len(parts) == 2 and parts[0].lower() == "bearer":
        return parts[1].strip()
    return None


def get_current_user_only(
    request: Request,
    authorization: str | None = Header(default=None),
    db: Session = Depends(get_db),
) -> tuple[User, str | None]:
    """Authenticate the DAM user from Bearer token or cookie; org_id may come from token or X-Org-Id."""
    token = _extract_bearer(authorization) or request.cookies.get("dam_token")
    if not token:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Authentication required")

    try:
        payload = decode_token(token)
    except Exception:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or expired session")

    if payload.get("kind") != "user":
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid user session")

    user = db.get(User, payload.get("sub"))
    if not user:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="User not found")

    header_org_id = request.headers.get("X-Org-Id")
    org_id = header_org_id or payload.get("org_id")
    return user, org_id


def require_auth(
    user_and_org: tuple[User, str | None] = Depends(get_current_user_only),
    db: Session = Depends(get_db),
) -> AuthContext:
    """Require an authenticated user with an active membership in an active organization.
    SECURITY: org_id comes strictly from the verified session/membership, never arbitrary body fields.
    """
    user, requested_org_id = user_and_org

    if requested_org_id:
        membership = db.scalar(
            select(AgencyMembership).where(
                AgencyMembership.user_id == user.id,
                AgencyMembership.org_id == requested_org_id,
            )
        )
    else:
        membership = db.scalar(
            select(AgencyMembership)
            .where(
                AgencyMembership.user_id == user.id,
                AgencyMembership.approval_status == "active",
            )
            .order_by(AgencyMembership.created_at.asc())
        )

    if not membership:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="No agency membership found")

    if membership.approval_status != "active":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Membership status is '{membership.approval_status}'",
        )

    org = db.get(Organization, membership.org_id)
    if not org or org.status != "active":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Agency workspace is not active",
        )

    return AuthContext(user=user, org=org, membership=membership)


def require_role(min_role: str):
    min_level = get_role_level(min_role)

    def _checker(ctx: AuthContext = Depends(require_auth)) -> AuthContext:
        if get_role_level(ctx.role) < min_level:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Requires role '{min_role}' or higher",
            )
        return ctx

    return _checker


def require_superadmin(
    request: Request,
    authorization: str | None = Header(default=None),
) -> str:
    token = _extract_bearer(authorization) or request.cookies.get("superadmin_token")
    if not token:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Superadmin authentication required")
    try:
        payload = decode_token(token, secret_key=settings.SUPERADMIN_SECRET_KEY)
    except Exception:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or expired superadmin session")
    if payload.get("kind") != "superadmin":
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid superadmin token")
    return str(payload.get("sub"))
