from datetime import timedelta
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.config import settings
from backend.core.audit import write_audit_log
from backend.core.auth import AuthContext, get_role_level, require_auth, require_role
from backend.core.mailer import send_email
from backend.core.permission import can_grantor_grant_scope, resolve_user_scope
from backend.core.security import utcnow
from backend.core.ulid import generate_id
from backend.database import get_db
from backend.models import AccessGrant, AgencyMembership, FileEntry, User
from backend.schemas.common import DeactivateUserRequest, UserApproveRequest, UserRoleUpdate

router = APIRouter(prefix="/api/users", tags=["users"])


@router.get("/list")
def list_users(
    status_filter: str | None = None,
    ctx: AuthContext = Depends(require_role("dept_head")),
    db: Session = Depends(get_db),
):
    stmt = select(AgencyMembership, User).join(User, AgencyMembership.user_id == User.id).where(
        AgencyMembership.org_id == ctx.org_id
    )
    if ctx.role != "admin":
        stmt = stmt.where(AgencyMembership.approval_status == "active")
        if status_filter and status_filter != "active":
            return []
    elif status_filter:
        stmt = stmt.where(AgencyMembership.approval_status == status_filter)
    rows = db.execute(stmt.order_by(User.name.asc())).all()
    return [
        {
            "id": u.id,
            "email": u.email,
            "name": u.name,
            "function_name": m.function_name or u.function_name,
            "role": m.role,
            "approval_status": m.approval_status,
            "created_at": m.created_at,
        }
        for m, u in rows
    ]


@router.post("/{user_id}/approve")
def approve_user(
    user_id: str,
    payload: UserApproveRequest,
    ctx: AuthContext = Depends(require_role("dept_head")),
    db: Session = Depends(get_db),
):
    if get_role_level(payload.role) > get_role_level(ctx.role):
        raise HTTPException(status_code=403, detail="Cannot assign a role higher than your own")

    membership = db.scalar(
        select(AgencyMembership).where(
            AgencyMembership.org_id == ctx.org_id,
            AgencyMembership.user_id == user_id,
        )
    )
    if not membership:
        raise HTTPException(status_code=404, detail="User membership not found")

    granter_scope = resolve_user_scope(db, ctx.org_id, ctx.user_id, ctx.role)
    for g in payload.grants:
        if not can_grantor_grant_scope(db, ctx, granter_scope, g.scope_type, g.scope_id, g.data_sets):
            raise HTTPException(
                status_code=403,
                detail=f"Cannot grant scope '{g.scope_type}:{g.scope_id}' outside your own access",
            )

    membership.role = payload.role
    membership.approval_status = "active"
    if payload.function_name:
        membership.function_name = payload.function_name

    for g in payload.grants:
        db.add(
            AccessGrant(
                id=generate_id(),
                org_id=ctx.org_id,
                principal_type="user",
                principal_id=user_id,
                scope_type=g.scope_type,
                scope_id=g.scope_id,
                data_sets=g.data_sets,
                source="explicit",
                granted_by=ctx.user_id,
            )
        )

    user = db.get(User, user_id)
    write_audit_log(
        db,
        org_id=ctx.org_id,
        user_id=ctx.user_id,
        action="user_approve",
        resource_type="user",
        resource_id=user_id,
        resource_name=user.email if user else user_id,
        metadata={"role": payload.role, "grants_count": len(payload.grants)},
    )
    db.commit()
    if user:
        send_email(user.email, f"Access approved for {ctx.org.name}", f"Your role is {payload.role}.")
    return {"approved": True, "user_id": user_id, "role": membership.role}


@router.post("/{user_id}/reject")
def reject_user(
    user_id: str,
    ctx: AuthContext = Depends(require_role("dept_head")),
    db: Session = Depends(get_db),
):
    membership = db.scalar(
        select(AgencyMembership).where(
            AgencyMembership.org_id == ctx.org_id,
            AgencyMembership.user_id == user_id,
        )
    )
    if not membership:
        raise HTTPException(status_code=404, detail="User membership not found")
    membership.approval_status = "rejected"
    write_audit_log(
        db,
        org_id=ctx.org_id,
        user_id=ctx.user_id,
        action="user_reject",
        resource_type="user",
        resource_id=user_id,
    )
    db.commit()
    return {"rejected": True}


@router.put("/{user_id}/role")
def update_user_role(
    user_id: str,
    payload: UserRoleUpdate,
    ctx: AuthContext = Depends(require_role("admin")),
    db: Session = Depends(get_db),
):
    if payload.role not in ("intern", "team_member", "team_lead", "dept_head", "admin"):
        raise HTTPException(status_code=400, detail="Invalid role")
    membership = db.scalar(
        select(AgencyMembership).where(
            AgencyMembership.org_id == ctx.org_id,
            AgencyMembership.user_id == user_id,
        )
    )
    if not membership:
        raise HTTPException(status_code=404, detail="User membership not found")
    old_role = membership.role
    membership.role = payload.role
    write_audit_log(
        db,
        org_id=ctx.org_id,
        user_id=ctx.user_id,
        action="user_role_update",
        resource_type="user",
        resource_id=user_id,
        metadata={"old_role": old_role, "new_role": payload.role},
    )
    db.commit()
    return {"user_id": user_id, "role": membership.role}


@router.post("/{user_id}/deactivate")
def deactivate_or_handover_user(
    user_id: str,
    payload: DeactivateUserRequest,
    ctx: AuthContext = Depends(require_role("dept_head")),
    db: Session = Depends(get_db),
):
    """Stage 3 Handover & Deactivation:
    - Lists user's active grants
    - Validates dept_head only hands over within their own scope
    - Duplicates grants to target colleagues/groups (90-day expiry by default unless set otherwise)
    - Revokes old grants
    - If leaving agency (moving_teams=False): sets membership approval_status='deactivated' (preserving DAM account)
      and transfers file custodian_id to custodian_user_id or actor.
    """
    membership = db.scalar(
        select(AgencyMembership).where(
            AgencyMembership.org_id == ctx.org_id,
            AgencyMembership.user_id == user_id,
        )
    )
    if not membership:
        raise HTTPException(status_code=404, detail="User membership not found")

    if not payload.moving_teams and ctx.role != "admin":
        raise HTTPException(status_code=403, detail="Only an org admin can deactivate an agency member")

    now = utcnow()
    active_grants = db.scalars(
        select(AccessGrant).where(
            AccessGrant.org_id == ctx.org_id,
            AccessGrant.principal_type == "user",
            AccessGrant.principal_id == user_id,
            AccessGrant.revoked_at.is_(None),
        )
    ).all()

    granter_scope = resolve_user_scope(db, ctx.org_id, ctx.user_id, ctx.role)
    for g in active_grants:
        if not can_grantor_grant_scope(db, ctx, granter_scope, g.scope_type, g.scope_id, g.data_sets):
            raise HTTPException(
                status_code=403,
                detail="Cannot hand over access outside your own vertical/scope; an admin must handle this.",
            )

    expiry_days = payload.handover_expiry_days if payload.handover_expiry_days is not None else settings.HANDOVER_EXPIRY_DAYS
    handover_expires_at = now + timedelta(days=expiry_days) if expiry_days > 0 else None

    handed_over_count = 0
    for g in active_grants:
        for target_uid in payload.handover_to_user_ids:
            db.add(
                AccessGrant(
                    id=generate_id(),
                    org_id=ctx.org_id,
                    principal_type="user",
                    principal_id=target_uid,
                    scope_type=g.scope_type,
                    scope_id=g.scope_id,
                    data_sets=g.data_sets,
                    source="handover",
                    granted_by=ctx.user_id,
                    expires_at=handover_expires_at,
                )
            )
            handed_over_count += 1
        for target_gid in payload.handover_to_group_ids:
            db.add(
                AccessGrant(
                    id=generate_id(),
                    org_id=ctx.org_id,
                    principal_type="group",
                    principal_id=target_gid,
                    scope_type=g.scope_type,
                    scope_id=g.scope_id,
                    data_sets=g.data_sets,
                    source="handover",
                    granted_by=ctx.user_id,
                    expires_at=handover_expires_at,
                )
            )
            handed_over_count += 1
        # Revoke old grant
        g.revoked_at = now
        g.revoked_by = ctx.user_id

    custodian_transfers = 0
    if not payload.moving_teams:
        membership.approval_status = "deactivated"
        new_custodian = payload.custodian_user_id or (
            payload.handover_to_user_ids[0] if payload.handover_to_user_ids else ctx.user_id
        )
        authored_files = db.scalars(
            select(FileEntry).where(FileEntry.org_id == ctx.org_id, FileEntry.custodian_id == user_id)
        ).all()
        for f in authored_files:
            f.custodian_id = new_custodian
            custodian_transfers += 1

    write_audit_log(
        db,
        org_id=ctx.org_id,
        user_id=ctx.user_id,
        action="user_handover" if payload.moving_teams else "user_deactivate",
        resource_type="user",
        resource_id=user_id,
        metadata={
            "revoked_grants": len(active_grants),
            "handed_over_grants": handed_over_count,
            "custodian_transfers": custodian_transfers,
            "moving_teams": payload.moving_teams,
        },
    )
    db.commit()
    return {
        "user_id": user_id,
        "status": membership.approval_status,
        "revoked_grants": len(active_grants),
        "handed_over_grants": handed_over_count,
        "custodian_transfers": custodian_transfers,
    }
