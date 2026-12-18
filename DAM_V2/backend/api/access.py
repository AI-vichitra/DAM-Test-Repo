from datetime import datetime, timezone
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.core.audit import write_audit_log
from backend.core.auth import AuthContext, get_role_level, require_auth, require_role
from backend.core.mailer import send_email
from backend.core.permission import can_grantor_grant_scope, resolve_user_scope
from backend.core.security import utcnow
from backend.core.ulid import generate_id
from backend.database import get_db
from backend.models import AccessGrant, AccessRequest, AgencyMembership, Company, Group, Project, User, Vertical, Vocabulary
from backend.schemas.common import AccessRequestCreate, AccessRequestDecision, GrantCreateRequest

router = APIRouter(prefix="/api/access", tags=["access"])


def _validate_access_request_scope(db: Session, org_id: str, payload: AccessRequestCreate) -> None:
    if payload.scope_type not in ("vertical", "company", "project", "data_set"):
        raise HTTPException(status_code=400, detail="Invalid scope_type")
    if payload.data_sets is not None and (not payload.data_sets or any(not value.strip() for value in payload.data_sets)):
        raise HTTPException(status_code=422, detail="data_sets must contain non-empty dataset names")
    if payload.scope_type == "data_set" and not payload.data_sets:
        raise HTTPException(status_code=422, detail="A data_set request must specify at least one dataset")

    vertical: Vertical | None = None
    if payload.scope_type == "vertical":
        vertical = db.scalar(select(Vertical).where(Vertical.id == payload.scope_id, Vertical.org_id == org_id))
    elif payload.scope_type == "company":
        company = db.scalar(select(Company).where(Company.id == payload.scope_id, Company.org_id == org_id))
        if company:
            vertical = db.scalar(select(Vertical).where(Vertical.id == company.vertical_id, Vertical.org_id == org_id))
    else:
        project = db.scalar(select(Project).where(Project.id == payload.scope_id, Project.org_id == org_id))
        if project:
            company = db.scalar(select(Company).where(Company.id == project.company_id, Company.org_id == org_id))
            if company:
                vertical = db.scalar(select(Vertical).where(Vertical.id == company.vertical_id, Vertical.org_id == org_id))

    if not vertical:
        raise HTTPException(status_code=404, detail="Requested scope not found")

    if payload.data_sets:
        valid_values = set(
            db.scalars(
                select(Vocabulary.value).where(
                    Vocabulary.org_id == org_id,
                    Vocabulary.field == "data_set",
                    Vocabulary.active.is_(True),
                    Vocabulary.department_kind.in_([vertical.kind, "client_facing"]),
                )
            ).all()
        )
        if valid_values and not set(payload.data_sets).issubset(valid_values):
            raise HTTPException(status_code=422, detail="Request contains an invalid dataset for this scope")


def _resolve_scope_labels(db: Session, org_id: str) -> dict[tuple[str, str], str]:
    labels: dict[tuple[str, str], str] = {}
    verts = {v.id: v for v in db.scalars(select(Vertical).where(Vertical.org_id == org_id)).all()}
    comps = {c.id: c for c in db.scalars(select(Company).where(Company.org_id == org_id)).all()}
    projs = {p.id: p for p in db.scalars(select(Project).where(Project.org_id == org_id)).all()}
    for vid, v in verts.items():
        labels[("vertical", vid)] = v.name
    for cid, c in comps.items():
        labels[("company", cid)] = c.name
    for pid, p in projs.items():
        comp = comps.get(p.company_id)
        name = f"{comp.name} / {p.name}" if comp else p.name
        labels[("project", pid)] = name
        labels[("data_set", pid)] = name
    return labels


def _serialize_grant(
    g: AccessGrant,
    *,
    user_map: dict[str, User] | None = None,
    group_map: dict[str, Group] | None = None,
    role_map: dict[str, str] | None = None,
    scope_labels: dict[tuple[str, str], str] | None = None,
) -> dict:
    now = datetime.now(timezone.utc)
    exp = g.expires_at
    if exp is not None and exp.tzinfo is None:
        exp = exp.replace(tzinfo=timezone.utc)
    is_expired = exp is not None and exp <= now

    principal_name = g.principal_id
    principal_email = ""
    principal_role = ""
    if g.principal_type == "user" and user_map and g.principal_id in user_map:
        u = user_map[g.principal_id]
        principal_name = u.name or u.email
        principal_email = u.email
        principal_role = (role_map or {}).get(u.id, "")
    elif g.principal_type == "group" and group_map and g.principal_id in group_map:
        principal_name = group_map[g.principal_id].name

    scope_name = (scope_labels or {}).get((g.scope_type, g.scope_id), g.scope_id)

    return {
        "id": g.id,
        "org_id": g.org_id,
        "principal_type": g.principal_type,
        "principal_id": g.principal_id,
        "principal_name": principal_name,
        "principal_email": principal_email,
        "principal_role": principal_role,
        "scope_type": g.scope_type,
        "scope_id": g.scope_id,
        "scope_name": scope_name,
        "data_sets": g.data_sets,
        "source": g.source,
        "granted_by": g.granted_by,
        "granted_at": g.granted_at,
        "expires_at": g.expires_at,
        "revoked_at": g.revoked_at,
        "revoked_by": g.revoked_by,
        "active": g.revoked_at is None and not is_expired,
    }


@router.get("/grants")
def list_grants(
    principal_id: str | None = None,
    scope_type: str | None = None,
    scope_id: str | None = None,
    include_inactive: bool = False,
    ctx: AuthContext = Depends(require_auth),
    db: Session = Depends(get_db),
):
    stmt = select(AccessGrant).where(AccessGrant.org_id == ctx.org_id)
    if get_role_level(ctx.role) < get_role_level("dept_head"):
        # Regular users can only inspect their own grants
        stmt = stmt.where(AccessGrant.principal_type == "user", AccessGrant.principal_id == ctx.user_id)
    elif principal_id:
        stmt = stmt.where(AccessGrant.principal_id == principal_id)

    if scope_type:
        stmt = stmt.where(AccessGrant.scope_type == scope_type)
    if scope_id:
        stmt = stmt.where(AccessGrant.scope_id == scope_id)

    rows = db.scalars(stmt.order_by(AccessGrant.granted_at.desc())).all()
    if ctx.role == "dept_head":
        scope = resolve_user_scope(db, ctx.org_id, ctx.user_id, ctx.role)
        rows = [g for g in rows if can_grantor_grant_scope(db, ctx, scope, g.scope_type, g.scope_id, g.data_sets)]
    user_map = {
        u.id: u
        for u in db.scalars(
            select(User).join(AgencyMembership, AgencyMembership.user_id == User.id).where(AgencyMembership.org_id == ctx.org_id)
        ).all()
    }
    role_map = {
        m.user_id: m.role
        for m in db.scalars(select(AgencyMembership).where(AgencyMembership.org_id == ctx.org_id)).all()
    }
    group_map = {g.id: g for g in db.scalars(select(Group).where(Group.org_id == ctx.org_id)).all()}
    scope_labels = _resolve_scope_labels(db, ctx.org_id)

    items = [
        _serialize_grant(
            g,
            user_map=user_map,
            group_map=group_map,
            role_map=role_map,
            scope_labels=scope_labels,
        )
        for g in rows
    ]
    if not include_inactive:
        items = [i for i in items if i["active"]]
    return items


@router.post("/grants", status_code=status.HTTP_201_CREATED)
def create_grants(
    payload: GrantCreateRequest,
    ctx: AuthContext = Depends(require_role("dept_head")),
    db: Session = Depends(get_db),
):
    if payload.principal_type not in ("user", "group"):
        raise HTTPException(status_code=400, detail="principal_type must be 'user' or 'group'")
    if payload.scope_type not in ("vertical", "company", "project", "data_set"):
        raise HTTPException(status_code=400, detail="Invalid scope_type")

    granter_scope = resolve_user_scope(db, ctx.org_id, ctx.user_id, ctx.role)
    if not can_grantor_grant_scope(db, ctx, granter_scope, payload.scope_type, payload.scope_id, payload.data_sets):
        raise HTTPException(
            status_code=403,
            detail="Grant blocked: you cannot grant access to a scope you do not hold",
        )

    created = []
    for pid in payload.principal_ids:
        grant = AccessGrant(
            id=generate_id(),
            org_id=ctx.org_id,
            principal_type=payload.principal_type,
            principal_id=pid,
            scope_type=payload.scope_type,
            scope_id=payload.scope_id,
            data_sets=payload.data_sets,
            source=payload.source,
            granted_by=ctx.user_id,
            expires_at=payload.expires_at,
        )
        db.add(grant)
        write_audit_log(
            db,
            org_id=ctx.org_id,
            user_id=ctx.user_id,
            action="grant",
            resource_type="grant",
            resource_id=grant.id,
            metadata={
                "principal_type": payload.principal_type,
                "principal_id": pid,
                "scope_type": payload.scope_type,
                "scope_id": payload.scope_id,
                "data_sets": payload.data_sets,
                "expires_at": payload.expires_at.isoformat() if payload.expires_at else None,
            },
        )
        created.append(grant)

    db.commit()
    return [_serialize_grant(g) for g in created]


@router.delete("/grants/{grant_id}")
def revoke_grant(
    grant_id: str,
    ctx: AuthContext = Depends(require_role("dept_head")),
    db: Session = Depends(get_db),
):
    grant = db.scalar(select(AccessGrant).where(AccessGrant.id == grant_id, AccessGrant.org_id == ctx.org_id))
    if not grant:
        raise HTTPException(status_code=404, detail="Grant not found")

    granter_scope = resolve_user_scope(db, ctx.org_id, ctx.user_id, ctx.role)
    if not can_grantor_grant_scope(db, ctx, granter_scope, grant.scope_type, grant.scope_id, grant.data_sets):
        raise HTTPException(status_code=403, detail="Cannot revoke a grant outside your scope")

    grant.revoked_at = utcnow()
    grant.revoked_by = ctx.user_id
    write_audit_log(
        db,
        org_id=ctx.org_id,
        user_id=ctx.user_id,
        action="revoke",
        resource_type="grant",
        resource_id=grant.id,
        metadata={"principal_id": grant.principal_id, "scope_type": grant.scope_type, "scope_id": grant.scope_id},
    )
    db.commit()
    return {"revoked": True, "id": grant.id}


@router.get("/requests")
def list_access_requests(
    status_filter: str | None = None,
    ctx: AuthContext = Depends(require_auth),
    db: Session = Depends(get_db),
):
    stmt = select(AccessRequest).where(AccessRequest.org_id == ctx.org_id)
    if get_role_level(ctx.role) < get_role_level("dept_head"):
        stmt = stmt.where(AccessRequest.requester_id == ctx.user_id)
    if status_filter:
        stmt = stmt.where(AccessRequest.status == status_filter)
    rows = db.scalars(stmt.order_by(AccessRequest.created_at.desc())).all()
    if ctx.role == "dept_head":
        scope = resolve_user_scope(db, ctx.org_id, ctx.user_id, ctx.role)
        rows = [r for r in rows if can_grantor_grant_scope(db, ctx, scope, r.scope_type, r.scope_id, r.data_sets)]
    scope_labels = _resolve_scope_labels(db, ctx.org_id)
    user_map = {
        u.id: u
        for u in db.scalars(
            select(User).join(AgencyMembership, AgencyMembership.user_id == User.id).where(AgencyMembership.org_id == ctx.org_id)
        ).all()
    }
    return [
        {
            "id": r.id,
            "requester_id": r.requester_id,
            "requester_name": (user_map[r.requester_id].name or user_map[r.requester_id].email) if r.requester_id in user_map else r.requester_id,
            "requester_email": user_map[r.requester_id].email if r.requester_id in user_map else "",
            "scope_type": r.scope_type,
            "scope_id": r.scope_id,
            "scope_name": scope_labels.get((r.scope_type, r.scope_id), r.scope_id),
            "data_sets": r.data_sets,
            "reason": r.reason,
            "status": r.status,
            "reviewer_id": r.reviewer_id,
            "decided_at": r.decided_at,
            "note": r.note,
            "created_at": r.created_at,
        }
        for r in rows
    ]


@router.post("/requests", status_code=status.HTTP_201_CREATED)
def submit_access_request(
    payload: AccessRequestCreate,
    ctx: AuthContext = Depends(require_auth),
    db: Session = Depends(get_db),
):
    _validate_access_request_scope(db, ctx.org_id, payload)
    req = AccessRequest(
        id=generate_id(),
        org_id=ctx.org_id,
        requester_id=ctx.user_id,
        scope_type=payload.scope_type,
        scope_id=payload.scope_id,
        data_sets=payload.data_sets,
        reason=payload.reason.strip(),
        status="pending",
    )
    db.add(req)
    write_audit_log(
        db,
        org_id=ctx.org_id,
        user_id=ctx.user_id,
        action="access_request_create",
        resource_type="access_request",
        resource_id=req.id,
        metadata={"scope_type": payload.scope_type, "scope_id": payload.scope_id},
    )
    db.commit()
    return {"id": req.id, "status": req.status}


@router.post("/requests/{request_id}/approve")
def approve_access_request(
    request_id: str,
    payload: AccessRequestDecision,
    ctx: AuthContext = Depends(require_role("dept_head")),
    db: Session = Depends(get_db),
):
    req = db.scalar(select(AccessRequest).where(AccessRequest.id == request_id, AccessRequest.org_id == ctx.org_id))
    if not req or req.status != "pending":
        raise HTTPException(status_code=404, detail="Pending access request not found")

    granter_scope = resolve_user_scope(db, ctx.org_id, ctx.user_id, ctx.role)
    if not can_grantor_grant_scope(db, ctx, granter_scope, req.scope_type, req.scope_id, req.data_sets):
        raise HTTPException(status_code=403, detail="Cannot approve access outside your own scope")

    req.status = "approved"
    req.reviewer_id = ctx.user_id
    req.decided_at = utcnow()
    req.note = payload.note

    grant = AccessGrant(
        id=generate_id(),
        org_id=ctx.org_id,
        principal_type="user",
        principal_id=req.requester_id,
        scope_type=req.scope_type,
        scope_id=req.scope_id,
        data_sets=req.data_sets,
        source="explicit",
        granted_by=ctx.user_id,
        expires_at=payload.expires_at,
    )
    db.add(grant)
    write_audit_log(
        db,
        org_id=ctx.org_id,
        user_id=ctx.user_id,
        action="access_request_approve",
        resource_type="access_request",
        resource_id=req.id,
        metadata={"grant_id": grant.id, "requester_id": req.requester_id},
    )
    db.commit()

    requester = db.get(User, req.requester_id)
    if requester:
        send_email(requester.email, "Access Request Approved", f"Your request for {req.scope_type}:{req.scope_id} was approved.")
    return {"approved": True, "grant_id": grant.id}


@router.post("/requests/{request_id}/decline")
def decline_access_request(
    request_id: str,
    payload: AccessRequestDecision,
    ctx: AuthContext = Depends(require_role("dept_head")),
    db: Session = Depends(get_db),
):
    req = db.scalar(select(AccessRequest).where(AccessRequest.id == request_id, AccessRequest.org_id == ctx.org_id))
    if not req or req.status != "pending":
        raise HTTPException(status_code=404, detail="Pending access request not found")

    granter_scope = resolve_user_scope(db, ctx.org_id, ctx.user_id, ctx.role)
    if not can_grantor_grant_scope(db, ctx, granter_scope, req.scope_type, req.scope_id, req.data_sets):
        raise HTTPException(status_code=403, detail="Cannot decline a request outside your own scope")

    req.status = "declined"
    req.reviewer_id = ctx.user_id
    req.decided_at = utcnow()
    req.note = payload.note

    write_audit_log(
        db,
        org_id=ctx.org_id,
        user_id=ctx.user_id,
        action="access_request_decline",
        resource_type="access_request",
        resource_id=req.id,
        metadata={"note": payload.note},
    )
    db.commit()

    requester = db.get(User, req.requester_id)
    if requester:
        send_email(requester.email, "Access Request Declined", f"Reason: {payload.note or 'Not specified'}")
    return {"declined": True}
