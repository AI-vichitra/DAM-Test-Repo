from datetime import datetime, timezone
from fastapi import APIRouter, Depends, Header, HTTPException, Query, status
from fastapi.responses import FileResponse
from sqlalchemy import and_, or_, select
from sqlalchemy.orm import Session

from backend.api.files import _get_scoped_entry_or_404, _serialize_file
from backend.api.collections import _active_collection_share_role, _can_view_collection
from backend.config import settings
from backend.core.audit import write_audit_log
from backend.core.auth import AuthContext, require_auth
from backend.core.permission import can_user_do, is_file_in_scope, resolve_user_scope
from backend.core.security import generate_token, hash_password, utcnow, verify_password
from backend.core.storage import get_storage_adapter
from backend.core.ulid import generate_id
from backend.database import get_db
from backend.models import Collection, CollectionItem, FileEntry, Group, GroupMember, InternalShare, ShareLink, User
from backend.schemas.common import InternalShareCreate, InternalShareUpdate, ShareLinkCreate

router = APIRouter(tags=["shares"])


def _ensure_utc(dt: datetime | None) -> datetime | None:
    if dt is None:
        return None
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def _resolve_resource_name(db: Session, org_id: str, resource_type: str, resource_id: str) -> str:
    if resource_type in ("file", "folder"):
        f = db.scalar(select(FileEntry).where(FileEntry.id == resource_id, FileEntry.org_id == org_id))
        return f.name if f else resource_id
    if resource_type == "collection":
        c = db.scalar(select(Collection).where(Collection.id == resource_id, Collection.org_id == org_id))
        return c.name if c else resource_id
    return resource_id


def _resolve_target_label(db: Session, org_id: str, target_type: str, target_id: str) -> tuple[str, str | None]:
    if target_type == "user":
        u = db.scalar(select(User).where(User.id == target_id))
        if u:
            return (u.name or u.email), u.email
    elif target_type == "group":
        g = db.scalar(select(Group).where(Group.id == target_id, Group.org_id == org_id))
        if g:
            return g.name, None
    return target_id, None


@router.get("/api/shares/shared-with-me")
def list_shared_with_me(ctx: AuthContext = Depends(require_auth), db: Session = Depends(get_db)):
    now = datetime.now(timezone.utc)
    scope = resolve_user_scope(db, ctx.org_id, ctx.user_id, ctx.role)
    group_ids = list(
        db.scalars(
            select(GroupMember.group_id).where(GroupMember.org_id == ctx.org_id, GroupMember.user_id == ctx.user_id)
        ).all()
    )
    filters = [and_(InternalShare.target_type == "user", InternalShare.target_id == ctx.user_id)]
    if group_ids:
        filters.append(and_(InternalShare.target_type == "group", InternalShare.target_id.in_(group_ids)))

    shares = db.scalars(
        select(InternalShare)
        .where(InternalShare.org_id == ctx.org_id, InternalShare.revoked_at.is_(None), or_(*filters))
        .order_by(InternalShare.created_at.desc())
    ).all()

    items = []
    for s in shares:
        exp = _ensure_utc(s.expires_at)
        if exp is not None and exp <= now:
            continue
        resource_data = None
        can_manage_access = False
        if s.resource_type in ("file", "folder"):
            f = db.scalar(
                select(FileEntry).where(
                    FileEntry.id == s.resource_id,
                    FileEntry.org_id == ctx.org_id,
                    FileEntry.deleted_at.is_(None),
                )
            )
            if not f:
                continue
            resource_data = _serialize_file(f)
            can_manage_access = can_user_do(ctx, "share_internal", scope, f)
        elif s.resource_type == "collection":
            col = db.scalar(
                select(Collection).where(Collection.id == s.resource_id, Collection.org_id == ctx.org_id)
            )
            if not col:
                continue
            resource_data = {"id": col.id, "name": col.name, "company_id": col.company_id}
            can_manage_access = bool(scope.is_org_admin or col.owner_id == ctx.user_id or _active_collection_share_role(db, ctx, col.id) == "edit")
        sharer_name, _ = _resolve_target_label(db, ctx.org_id, "user", s.shared_by)
        items.append(
            {
                "share_id": s.id,
                "resource_type": s.resource_type,
                "resource_id": s.resource_id,
                "role": s.role,
                "shared_by": s.shared_by,
                "shared_by_name": sharer_name,
                "can_manage_access": can_manage_access,
                "expires_at": s.expires_at,
                "resource": resource_data,
            }
        )
    return items


@router.get("/api/shares/outgoing")
def list_outgoing_shares(ctx: AuthContext = Depends(require_auth), db: Session = Depends(get_db)):
    stmt_int = select(InternalShare).where(InternalShare.org_id == ctx.org_id)
    stmt_ext = select(ShareLink).where(ShareLink.org_id == ctx.org_id)
    if ctx.role != "admin":
        stmt_int = stmt_int.where(InternalShare.shared_by == ctx.user_id)
        stmt_ext = stmt_ext.where(ShareLink.created_by == ctx.user_id)

    internal_rows = db.scalars(stmt_int.order_by(InternalShare.created_at.desc())).all()
    link_rows = db.scalars(stmt_ext.order_by(ShareLink.created_at.desc())).all()

    internal_payload = []
    for s in internal_rows:
        target_name, target_email = _resolve_target_label(db, ctx.org_id, s.target_type, s.target_id)
        internal_payload.append(
            {
                "id": s.id,
                "resource_type": s.resource_type,
                "resource_id": s.resource_id,
                "resource_name": _resolve_resource_name(db, ctx.org_id, s.resource_type, s.resource_id),
                "target_type": s.target_type,
                "target_id": s.target_id,
                "target_name": target_name,
                "target_email": target_email,
                "role": s.role,
                "expires_at": s.expires_at,
                "revoked_at": s.revoked_at,
            }
        )

    links_payload = []
    for l in link_rows:
        links_payload.append(
            {
                "id": l.id,
                "resource_type": l.resource_type,
                "resource_id": l.resource_id,
                "resource_name": _resolve_resource_name(db, ctx.org_id, l.resource_type, l.resource_id),
                "token": l.token,
                "url": f"{settings.BASE_URL}/s/{l.token}",
                "expires_at": l.expires_at,
                "allow_download": l.allow_download,
                "view_count": l.view_count,
                "download_count": l.download_count,
                "revoked_at": l.revoked_at,
            }
        )

    return {"internal": internal_payload, "links": links_payload}


@router.post("/api/shares/internal", status_code=status.HTTP_201_CREATED)
def create_internal_share(
    payload: InternalShareCreate,
    ctx: AuthContext = Depends(require_auth),
    db: Session = Depends(get_db),
):
    if payload.role not in ("view", "comment", "download", "edit"):
        raise HTTPException(status_code=400, detail="Invalid share role")
    if payload.target_type not in ("user", "group"):
        raise HTTPException(status_code=400, detail="target_type must be 'user' or 'group'")

    scope = resolve_user_scope(db, ctx.org_id, ctx.user_id, ctx.role)
    if payload.resource_type in ("file", "folder"):
        entry, _ = _get_scoped_entry_or_404(db, ctx, payload.resource_id)
        if not can_user_do(ctx, "share_internal", scope, entry):
            raise HTTPException(status_code=403, detail="Insufficient role to share")
        res_name = entry.name
    elif payload.resource_type == "collection":
        col = db.scalar(
            select(Collection).where(Collection.id == payload.resource_id, Collection.org_id == ctx.org_id)
        )
        if not col or not _can_view_collection(db, ctx, scope, col):
            raise HTTPException(status_code=404, detail="Collection not found")
        if not (scope.is_org_admin or col.owner_id == ctx.user_id or _active_collection_share_role(db, ctx, col.id) == "edit"):
            raise HTTPException(status_code=403, detail="Insufficient permissions to share this collection")
        res_name = col.name
    else:
        raise HTTPException(status_code=400, detail="resource_type must be file, folder, or collection")

    created_ids = []
    for tid in payload.target_ids:
        share = InternalShare(
            id=generate_id(),
            org_id=ctx.org_id,
            resource_type=payload.resource_type,
            resource_id=payload.resource_id,
            target_type=payload.target_type,
            target_id=tid,
            role=payload.role,
            shared_by=ctx.user_id,
            expires_at=payload.expires_at,
        )
        db.add(share)
        created_ids.append(share.id)

    write_audit_log(
        db,
        org_id=ctx.org_id,
        user_id=ctx.user_id,
        action="share",
        resource_type=payload.resource_type,
        resource_id=payload.resource_id,
        resource_name=res_name,
        metadata={"target_type": payload.target_type, "target_ids": payload.target_ids, "role": payload.role},
    )
    db.commit()
    return {"share_ids": created_ids}


@router.post("/api/shares/link", status_code=status.HTTP_201_CREATED)
def create_external_share_link(
    payload: ShareLinkCreate,
    ctx: AuthContext = Depends(require_auth),
    db: Session = Depends(get_db),
):
    scope = resolve_user_scope(db, ctx.org_id, ctx.user_id, ctx.role)
    if not can_user_do(ctx, "share_external", scope):
        raise HTTPException(
            status_code=403,
            detail="External share links are disabled for this agency or your role",
        )

    now = datetime.now(timezone.utc)
    exp = _ensure_utc(payload.expires_at)
    if not exp or exp <= now:
        raise HTTPException(status_code=422, detail="External share links must have a future expiry timestamp")

    if payload.resource_type in ("file", "folder"):
        entry, _ = _get_scoped_entry_or_404(db, ctx, payload.resource_id)
        if not is_file_in_scope(scope, entry):
            raise HTTPException(status_code=404, detail="Resource not found")
        res_name = entry.name
    elif payload.resource_type == "collection":
        col = db.scalar(
            select(Collection).where(Collection.id == payload.resource_id, Collection.org_id == ctx.org_id)
        )
        if not col or not _can_view_collection(db, ctx, scope, col):
            raise HTTPException(status_code=404, detail="Collection not found")
        if not (scope.is_org_admin or col.owner_id == ctx.user_id):
            raise HTTPException(status_code=403, detail="Only the owner or an administrator can create an external link")
        res_name = col.name
    else:
        raise HTTPException(status_code=400, detail="Unsupported resource_type")

    tok = generate_token(24)
    link = ShareLink(
        id=generate_id(),
        org_id=ctx.org_id,
        resource_type=payload.resource_type,
        resource_id=payload.resource_id,
        created_by=ctx.user_id,
        token=tok,
        expires_at=exp,
        allow_download=payload.allow_download,
        password_hash=hash_password(payload.password) if payload.password else None,
    )
    db.add(link)
    write_audit_log(
        db,
        org_id=ctx.org_id,
        user_id=ctx.user_id,
        action="share_link_create",
        resource_type=payload.resource_type,
        resource_id=payload.resource_id,
        resource_name=res_name,
        metadata={"expires_at": exp.isoformat(), "allow_download": payload.allow_download},
    )
    db.commit()
    return {
        "id": link.id,
        "token": link.token,
        "url": f"{settings.BASE_URL}/s/{link.token}",
        "expires_at": link.expires_at,
        "allow_download": link.allow_download,
    }


@router.patch("/api/shares/{share_id}")
def update_internal_share_role(
    share_id: str,
    payload: InternalShareUpdate,
    ctx: AuthContext = Depends(require_auth),
    db: Session = Depends(get_db),
):
    if payload.role not in ("view", "comment", "download", "edit"):
        raise HTTPException(status_code=400, detail="Invalid share role")
    internal = db.scalar(
        select(InternalShare).where(InternalShare.id == share_id, InternalShare.org_id == ctx.org_id)
    )
    if not internal:
        raise HTTPException(status_code=404, detail="Share not found")
    if ctx.role != "admin" and internal.shared_by != ctx.user_id:
        raise HTTPException(status_code=403, detail="Cannot modify someone else's share")
    if internal.revoked_at is not None:
        raise HTTPException(status_code=400, detail="Cannot modify a revoked share")

    internal.role = payload.role
    write_audit_log(
        db,
        org_id=ctx.org_id,
        user_id=ctx.user_id,
        action="share_role_update",
        resource_type=internal.resource_type,
        resource_id=internal.resource_id,
        metadata={"share_id": internal.id, "role": payload.role},
    )
    db.commit()
    return {"id": internal.id, "role": internal.role}


@router.post("/api/shares/{share_id}/revoke")
def revoke_share(share_id: str, ctx: AuthContext = Depends(require_auth), db: Session = Depends(get_db)):
    now = utcnow()
    link = db.scalar(select(ShareLink).where(ShareLink.id == share_id, ShareLink.org_id == ctx.org_id))
    if link:
        if ctx.role != "admin" and link.created_by != ctx.user_id:
            raise HTTPException(status_code=403, detail="Cannot revoke someone else's share link")
        link.revoked_at = now
        write_audit_log(
            db,
            org_id=ctx.org_id,
            user_id=ctx.user_id,
            action="share_revoke",
            resource_type="share_link",
            resource_id=link.id,
        )
        db.commit()
        return {"revoked": True, "id": link.id}

    internal = db.scalar(
        select(InternalShare).where(InternalShare.id == share_id, InternalShare.org_id == ctx.org_id)
    )
    if internal:
        if ctx.role != "admin" and internal.shared_by != ctx.user_id:
            raise HTTPException(status_code=403, detail="Cannot revoke someone else's share")
        internal.revoked_at = now
        write_audit_log(
            db,
            org_id=ctx.org_id,
            user_id=ctx.user_id,
            action="share_revoke",
            resource_type="internal_share",
            resource_id=internal.id,
        )
        db.commit()
        return {"revoked": True, "id": internal.id}

    raise HTTPException(status_code=404, detail="Share not found")


def _validate_public_link(db: Session, token: str, password: str | None) -> ShareLink:
    """Validate public external share link. Invalid/revoked/expired -> generic 404."""
    link = db.scalar(select(ShareLink).where(ShareLink.token == token))
    if not link or link.revoked_at is not None:
        raise HTTPException(status_code=404, detail="Not found")

    now = datetime.now(timezone.utc)
    exp = _ensure_utc(link.expires_at)
    if exp is not None and exp <= now:
        raise HTTPException(status_code=404, detail="Not found")

    if link.password_hash:
        if not password or not verify_password(password, link.password_hash):
            raise HTTPException(status_code=401, detail="Password required for this shared link")

    return link


@router.get("/s/{token}")
def access_external_share(
    token: str,
    password: str | None = Query(default=None),
    x_share_password: str | None = Header(default=None),
    db: Session = Depends(get_db),
):
    link = _validate_public_link(db, token, password or x_share_password)

    if link.resource_type == "file":
        entry = db.scalar(
            select(FileEntry).where(
                FileEntry.id == link.resource_id,
                FileEntry.org_id == link.org_id,
                FileEntry.deleted_at.is_(None),
            )
        )
        if not entry or not entry.storage_path:
            raise HTTPException(status_code=404, detail="Not found")
        link.view_count += 1
        write_audit_log(
            db,
            org_id=link.org_id,
            user_id="external_link",
            action="external_preview",
            resource_type="file",
            resource_id=entry.id,
            resource_name=entry.name,
            metadata={"share_link_id": link.id},
        )
        db.commit()
        return {
            "resource_type": "file",
            "id": entry.id,
            "name": entry.name,
            "mime_type": entry.mime_type,
            "size": entry.size,
            "allow_download": link.allow_download,
            "expires_at": link.expires_at,
            "preview_url": f"{settings.BASE_URL}/s/{token}/content",
            "download_url": f"{settings.BASE_URL}/s/{token}/download" if link.allow_download else None,
        }

    if link.resource_type == "collection":
        col = db.scalar(select(Collection).where(Collection.id == link.resource_id, Collection.org_id == link.org_id))
        if not col:
            raise HTTPException(status_code=404, detail="Not found")
        files = db.scalars(
            select(FileEntry)
            .join(CollectionItem, CollectionItem.file_id == FileEntry.id)
            .where(CollectionItem.collection_id == col.id, FileEntry.deleted_at.is_(None))
        ).all()
        link.view_count += 1
        db.commit()
        return {
            "resource_type": "collection",
            "name": col.name,
            "allow_download": link.allow_download,
            "expires_at": link.expires_at,
            "items": [{"id": f.id, "name": f.name, "size": f.size, "mime_type": f.mime_type} for f in files],
        }

    raise HTTPException(status_code=404, detail="Not found")


@router.get("/s/{token}/content")
def external_share_preview_bytes(
    token: str,
    password: str | None = Query(default=None),
    x_share_password: str | None = Header(default=None),
    db: Session = Depends(get_db),
):
    link = _validate_public_link(db, token, password or x_share_password)
    if link.resource_type != "file":
        raise HTTPException(status_code=404, detail="Not found")
    entry = db.scalar(
        select(FileEntry).where(
            FileEntry.id == link.resource_id,
            FileEntry.org_id == link.org_id,
            FileEntry.deleted_at.is_(None),
        )
    )
    if not entry or not entry.storage_path:
        raise HTTPException(status_code=404, detail="Not found")
    path = get_storage_adapter().get_local_path(entry.storage_path)
    if not path.is_file():
        raise HTTPException(status_code=404, detail="Not found")
    return FileResponse(path, media_type=entry.mime_type, filename=entry.name)


@router.get("/s/{token}/download")
def external_share_download(
    token: str,
    password: str | None = Query(default=None),
    x_share_password: str | None = Header(default=None),
    db: Session = Depends(get_db),
):
    link = _validate_public_link(db, token, password or x_share_password)
    if not link.allow_download:
        raise HTTPException(status_code=403, detail="Download is disabled for this share link (view-only)")
    if link.resource_type != "file":
        raise HTTPException(status_code=404, detail="Not found")
    entry = db.scalar(
        select(FileEntry).where(
            FileEntry.id == link.resource_id,
            FileEntry.org_id == link.org_id,
            FileEntry.deleted_at.is_(None),
        )
    )
    if not entry or not entry.storage_path:
        raise HTTPException(status_code=404, detail="Not found")
    path = get_storage_adapter().get_local_path(entry.storage_path)
    if not path.is_file():
        raise HTTPException(status_code=404, detail="Not found")

    link.download_count += 1
    write_audit_log(
        db,
        org_id=link.org_id,
        user_id="external_link",
        action="external_download",
        resource_type="file",
        resource_id=entry.id,
        resource_name=entry.name,
        metadata={"share_link_id": link.id},
    )
    db.commit()
    return FileResponse(path, media_type=entry.mime_type, filename=entry.name, content_disposition_type="attachment")
