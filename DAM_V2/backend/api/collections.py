from datetime import datetime, timezone
import re

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import and_, or_, select
from sqlalchemy.orm import Session

from backend.api.files import _get_scoped_entry_or_404, _serialize_file
from backend.core.audit import write_audit_log
from backend.core.auth import AuthContext, require_auth
from backend.core.permission import is_file_in_scope, resolve_user_scope
from backend.core.ulid import generate_id
from backend.database import get_db
from backend.models import Collection, CollectionItem, Company, FileEntry, GroupMember, InternalShare
from backend.schemas.common import CollectionCreate, CollectionItemAdd, CollectionUpdate

router = APIRouter(prefix="/api/collections", tags=["collections"])


def _active_collection_share_role(db: Session, ctx: AuthContext, collection_id: str) -> str | None:
    now = datetime.now(timezone.utc)
    group_ids = list(
        db.scalars(
            select(GroupMember.group_id).where(GroupMember.org_id == ctx.org_id, GroupMember.user_id == ctx.user_id)
        ).all()
    )
    filters = [and_(InternalShare.target_type == "user", InternalShare.target_id == ctx.user_id)]
    if group_ids:
        filters.append(and_(InternalShare.target_type == "group", InternalShare.target_id.in_(group_ids)))

    shares = db.scalars(
        select(InternalShare).where(
            InternalShare.org_id == ctx.org_id,
            InternalShare.resource_type == "collection",
            InternalShare.resource_id == collection_id,
            InternalShare.revoked_at.is_(None),
            or_(*filters),
        )
    ).all()
    rank = {"view": 1, "comment": 2, "download": 3, "edit": 4}
    best: str | None = None
    for s in shares:
        exp = s.expires_at if (s.expires_at is None or s.expires_at.tzinfo) else s.expires_at.replace(tzinfo=timezone.utc)
        if exp is not None and exp <= now:
            continue
        if best is None or rank.get(s.role, 0) > rank.get(best, 0):
            best = s.role
    return best


def _can_view_collection(db: Session, ctx: AuthContext, scope, collection: Collection) -> bool:
    return bool(scope.is_org_admin or collection.owner_id == ctx.user_id or _active_collection_share_role(db, ctx, collection.id))


@router.get("")
def list_collections(ctx: AuthContext = Depends(require_auth), db: Session = Depends(get_db)):
    scope = resolve_user_scope(db, ctx.org_id, ctx.user_id, ctx.role)
    rows = db.scalars(
        select(Collection)
        .where(Collection.org_id == ctx.org_id)
        .order_by(Collection.created_at.desc())
    ).all()
    result = []
    for c in rows:
        if not _can_view_collection(db, ctx, scope, c):
            continue
        item_count = len(
            db.scalars(
                select(CollectionItem.id)
                .join(FileEntry, CollectionItem.file_id == FileEntry.id)
                .where(CollectionItem.collection_id == c.id, FileEntry.deleted_at.is_(None))
            ).all()
        )
        result.append(
            {
                "id": c.id,
                "name": c.name,
                "company_id": c.company_id,
                "owner_id": c.owner_id,
                "item_count": item_count,
                "created_at": c.created_at,
            }
        )
    return result


@router.post("", status_code=status.HTTP_201_CREATED)
def create_collection(
    payload: CollectionCreate,
    ctx: AuthContext = Depends(require_auth),
    db: Session = Depends(get_db),
):
    comp = db.scalar(select(Company).where(Company.id == payload.company_id, Company.org_id == ctx.org_id))
    if not comp:
        raise HTTPException(status_code=404, detail="Company not found")

    scope = resolve_user_scope(db, ctx.org_id, ctx.user_id, ctx.role)
    if not scope.is_org_admin and comp.id not in scope.accessible_company_ids:
        raise HTTPException(status_code=404, detail="Company not found")

    col = Collection(
        id=generate_id(),
        org_id=ctx.org_id,
        owner_id=ctx.user_id,
        company_id=comp.id,
        name=payload.name.strip(),
    )
    db.add(col)
    db.flush()

    added_ids: list[str] = []
    seen_file_ids: set[str] = set()

    if payload.file_ids:
        for fid in payload.file_ids:
            if fid in seen_file_ids:
                continue
            entry = db.scalar(
                select(FileEntry).where(
                    FileEntry.id == fid,
                    FileEntry.org_id == ctx.org_id,
                    FileEntry.deleted_at.is_(None),
                )
            )
            if not entry or not is_file_in_scope(scope, entry):
                raise HTTPException(status_code=404, detail="File not found")
            if entry.type != "file":
                raise HTTPException(status_code=400, detail="Only files can be added to collections")
            if entry.company_id != comp.id:
                raise HTTPException(status_code=422, detail="A collection can only contain files from a single company.")
            db.add(CollectionItem(id=generate_id(), collection_id=col.id, file_id=entry.id))
            seen_file_ids.add(entry.id)
            added_ids.append(entry.id)

    if payload.auto_add_matching:
        col_name_low = col.name.lower()
        tokens = [t for t in re.findall(r"[a-z0-9]+", col_name_low) if len(t) >= 2]
        candidates = db.scalars(
            select(FileEntry).where(
                FileEntry.org_id == ctx.org_id,
                FileEntry.company_id == comp.id,
                FileEntry.type == "file",
                FileEntry.deleted_at.is_(None),
            )
        ).all()
        for f in candidates:
            if f.id in seen_file_ids or not is_file_in_scope(scope, f):
                continue
            haystack = f"{f.name} {f.description or ''} {' '.join(f.tags or [])}".lower()
            if col_name_low in haystack or any(tok in haystack for tok in tokens):
                db.add(CollectionItem(id=generate_id(), collection_id=col.id, file_id=f.id))
                seen_file_ids.add(f.id)
                added_ids.append(f.id)

    write_audit_log(
        db,
        org_id=ctx.org_id,
        user_id=ctx.user_id,
        action="collection_create",
        resource_type="collection",
        resource_id=col.id,
        resource_name=col.name,
        metadata={"company_id": comp.id, "item_count": len(added_ids)},
    )
    db.commit()
    return {
        "id": col.id,
        "name": col.name,
        "company_id": col.company_id,
        "owner_id": col.owner_id,
        "item_count": len(added_ids),
    }


@router.get("/{collection_id}")
def get_collection_items(collection_id: str, ctx: AuthContext = Depends(require_auth), db: Session = Depends(get_db)):
    col = db.scalar(select(Collection).where(Collection.id == collection_id, Collection.org_id == ctx.org_id))
    if not col:
        raise HTTPException(status_code=404, detail="Collection not found")
    scope = resolve_user_scope(db, ctx.org_id, ctx.user_id, ctx.role)
    share_role = _active_collection_share_role(db, ctx, col.id)
    if not _can_view_collection(db, ctx, scope, col):
        raise HTTPException(status_code=404, detail="Collection not found")
    can_edit = bool(scope.is_org_admin or col.owner_id == ctx.user_id or share_role == "edit")
    files = db.scalars(
        select(FileEntry)
        .join(CollectionItem, CollectionItem.file_id == FileEntry.id)
        .where(
            CollectionItem.collection_id == col.id,
            FileEntry.org_id == ctx.org_id,
            FileEntry.deleted_at.is_(None),
        )
    ).all()
    visible = [_serialize_file(f) for f in files if share_role is not None or is_file_in_scope(scope, f)]
    return {"id": col.id, "name": col.name, "company_id": col.company_id, "can_edit": can_edit, "items": visible}


@router.patch("/{collection_id}")
def update_collection(
    collection_id: str,
    payload: CollectionUpdate,
    ctx: AuthContext = Depends(require_auth),
    db: Session = Depends(get_db),
):
    col = db.scalar(select(Collection).where(Collection.id == collection_id, Collection.org_id == ctx.org_id))
    if not col:
        raise HTTPException(status_code=404, detail="Collection not found")
    scope = resolve_user_scope(db, ctx.org_id, ctx.user_id, ctx.role)
    share_role = _active_collection_share_role(db, ctx, col.id)
    if not (scope.is_org_admin or col.owner_id == ctx.user_id or share_role == "edit"):
        raise HTTPException(status_code=403, detail="Insufficient permissions to edit this collection")

    col.name = payload.name.strip()
    write_audit_log(
        db,
        org_id=ctx.org_id,
        user_id=ctx.user_id,
        action="collection_rename",
        resource_type="collection",
        resource_id=col.id,
        resource_name=col.name,
    )
    db.commit()
    return {"id": col.id, "name": col.name, "company_id": col.company_id}


@router.post("/{collection_id}/items")
def add_collection_item(
    collection_id: str,
    payload: CollectionItemAdd,
    ctx: AuthContext = Depends(require_auth),
    db: Session = Depends(get_db),
):
    """Per PRD: A collection never mixes files from two companies."""
    col = db.scalar(select(Collection).where(Collection.id == collection_id, Collection.org_id == ctx.org_id))
    if not col:
        raise HTTPException(status_code=404, detail="Collection not found")

    scope = resolve_user_scope(db, ctx.org_id, ctx.user_id, ctx.role)
    share_role = _active_collection_share_role(db, ctx, col.id)
    if not (scope.is_org_admin or col.owner_id == ctx.user_id or share_role == "edit"):
        raise HTTPException(status_code=403, detail="Insufficient permissions to edit this collection")

    entry, _ = _get_scoped_entry_or_404(db, ctx, payload.file_id)
    if entry.type != "file":
        raise HTTPException(status_code=400, detail="Only files can be added to collections")
    if entry.company_id != col.company_id:
        raise HTTPException(
            status_code=422,
            detail="A collection can only contain files from a single company.",
        )

    exists = db.scalar(
        select(CollectionItem).where(
            CollectionItem.collection_id == col.id,
            CollectionItem.file_id == entry.id,
        )
    )
    if not exists:
        db.add(CollectionItem(id=generate_id(), collection_id=col.id, file_id=entry.id))
        db.commit()
    return {"added": True, "collection_id": col.id, "file_id": entry.id}


@router.delete("/{collection_id}/items/{file_id}")
def remove_collection_item(
    collection_id: str,
    file_id: str,
    ctx: AuthContext = Depends(require_auth),
    db: Session = Depends(get_db),
):
    col = db.scalar(select(Collection).where(Collection.id == collection_id, Collection.org_id == ctx.org_id))
    if not col:
        raise HTTPException(status_code=404, detail="Collection not found")

    scope = resolve_user_scope(db, ctx.org_id, ctx.user_id, ctx.role)
    share_role = _active_collection_share_role(db, ctx, col.id)
    if not (scope.is_org_admin or col.owner_id == ctx.user_id or share_role == "edit"):
        raise HTTPException(status_code=403, detail="Insufficient permissions to edit this collection")

    item = db.scalar(
        select(CollectionItem).where(
            CollectionItem.collection_id == col.id,
            CollectionItem.file_id == file_id,
        )
    )
    if item:
        db.delete(item)
        db.commit()
    return {"removed": True, "collection_id": col.id, "file_id": file_id}
