from datetime import datetime
from fastapi import APIRouter, Depends, Query
from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.api.files import _serialize_file
from backend.core.auth import AuthContext, require_auth, require_role
from backend.core.permission import is_file_in_scope, resolve_user_scope
from backend.database import get_db
from backend.models import AuditLog, FileEntry, User

router = APIRouter(prefix="/api/audit", tags=["audit"])


@router.get("/logs")
def get_audit_logs(
    user_id: str | None = None,
    action: str | None = None,
    resource_type: str | None = None,
    resource_id: str | None = None,
    date_from: datetime | None = None,
    date_to: datetime | None = None,
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    ctx: AuthContext = Depends(require_role("admin")),
    db: Session = Depends(get_db),
):
    stmt = select(AuditLog).where(AuditLog.org_id == ctx.org_id)
    if user_id:
        stmt = stmt.where(AuditLog.user_id == user_id)
    if action:
        stmt = stmt.where(AuditLog.action == action)
    if resource_type:
        stmt = stmt.where(AuditLog.resource_type == resource_type)
    if resource_id:
        stmt = stmt.where(AuditLog.resource_id == resource_id)
    if date_from:
        stmt = stmt.where(AuditLog.created_at >= date_from)
    if date_to:
        stmt = stmt.where(AuditLog.created_at <= date_to)

    rows = db.scalars(stmt.order_by(AuditLog.created_at.desc()).offset(offset).limit(limit)).all()
    user_ids = {r.user_id for r in rows if r.user_id}
    user_map = (
        {u.id: u for u in db.scalars(select(User).where(User.id.in_(user_ids))).all()}
        if user_ids
        else {}
    )
    return [
        {
            "id": r.id,
            "org_id": r.org_id,
            "user_id": r.user_id,
            "actor_name": (user_map[r.user_id].name or user_map[r.user_id].email) if r.user_id in user_map else r.user_id,
            "actor_email": user_map[r.user_id].email if r.user_id in user_map else "",
            "action": r.action,
            "resource_type": r.resource_type,
            "resource_id": r.resource_id,
            "resource_name": r.resource_name,
            "metadata": r.metadata_json or {},
            "created_at": r.created_at,
        }
        for r in rows
    ]


@router.get("/recent")
def get_recent_files(
    limit: int = Query(default=50, ge=1, le=100),
    ctx: AuthContext = Depends(require_auth),
    db: Session = Depends(get_db),
):
    """Last 50 files the signed-in user opened (preview/download), filtered to active scope."""
    logs = db.scalars(
        select(AuditLog)
        .where(
            AuditLog.org_id == ctx.org_id,
            AuditLog.user_id == ctx.user_id,
            AuditLog.resource_type == "file",
            AuditLog.action.in_(["preview", "download"]),
        )
        .order_by(AuditLog.created_at.desc())
        .limit(200)
    ).all()

    scope = resolve_user_scope(db, ctx.org_id, ctx.user_id, ctx.role)
    seen_ids: set[str] = set()
    recent_files = []
    for log in logs:
        fid = log.resource_id
        if not fid or fid in seen_ids:
            continue
        seen_ids.add(fid)
        entry = db.scalar(
            select(FileEntry).where(
                FileEntry.id == fid,
                FileEntry.org_id == ctx.org_id,
                FileEntry.deleted_at.is_(None),
            )
        )
        if entry and is_file_in_scope(scope, entry):
            item = _serialize_file(entry)
            item["last_opened_at"] = log.created_at
            item["last_action"] = log.action
            recent_files.append(item)
            if len(recent_files) >= limit:
                break

    return recent_files
