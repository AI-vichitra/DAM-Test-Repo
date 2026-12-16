from datetime import datetime
from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from backend.api.files import _serialize_file
from backend.core.auth import AuthContext, require_auth
from backend.core.permission import compile_access_filter, resolve_user_scope
from backend.database import get_db
from backend.models import Company, FileEntry

router = APIRouter(prefix="/api/search", tags=["search"])


@router.get("")
def search_files(
    q: str = "",
    vertical_id: str | None = None,
    company_id: str | None = None,
    project_id: str | None = None,
    client_group_id: str | None = None,
    data_set: str | None = None,
    file_type: str | None = None,
    date_from: datetime | None = None,
    date_to: datetime | None = None,
    include_folders: bool = False,
    limit: int = Query(default=50, ge=1, le=200),
    ctx: AuthContext = Depends(require_auth),
    db: Session = Depends(get_db),
):
    """Keyword + metadata search strictly scoped by compile_access_filter(scope).
    Hidden files never appear in results, counts, or filter facets.
    """
    scope = resolve_user_scope(db, ctx.org_id, ctx.user_id, ctx.role)
    access_filter = compile_access_filter(scope)

    stmt = select(FileEntry).where(
        FileEntry.org_id == ctx.org_id,
        FileEntry.deleted_at.is_(None),
        access_filter,
    )
    if not include_folders:
        stmt = stmt.where(FileEntry.type == "file")
    if vertical_id:
        stmt = stmt.where(FileEntry.vertical_id == vertical_id)
    if company_id:
        stmt = stmt.where(FileEntry.company_id == company_id)
    if project_id:
        stmt = stmt.where(FileEntry.project_id == project_id)
    if client_group_id:
        cg_company_ids = db.scalars(
            select(Company.id).where(Company.org_id == ctx.org_id, Company.client_group_id == client_group_id)
        ).all()
        stmt = stmt.where(FileEntry.company_id.in_(cg_company_ids or ["__none__"]))
    if data_set:
        stmt = stmt.where(FileEntry.data_set == data_set)
    if date_from:
        stmt = stmt.where(FileEntry.created_at >= date_from)
    if date_to:
        stmt = stmt.where(FileEntry.created_at <= date_to)

    rows = db.scalars(stmt.order_by(FileEntry.updated_at.desc())).all()

    q_norm = q.strip().lower()
    ft_norm = file_type.strip().lower().lstrip(".") if file_type else None

    matched: list[FileEntry] = []
    for f in rows:
        if ft_norm and not f.name.lower().endswith(f".{ft_norm}"):
            continue
        if q_norm:
            haystack_parts = [f.name.lower(), (f.description or "").lower()]
            haystack_parts.extend(str(t).lower() for t in (f.tags or []))
            if not any(q_norm in part for part in haystack_parts):
                continue
        matched.append(f)

    total = len(matched)
    results = matched[:limit]
    return {
        "total": total,
        "results": [_serialize_file(f) for f in results],
    }
