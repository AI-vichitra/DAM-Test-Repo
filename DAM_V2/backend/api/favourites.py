from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.api.files import _get_scoped_entry_or_404, _serialize_file
from backend.core.auth import AuthContext, require_auth
from backend.core.permission import compile_access_filter, resolve_user_scope
from backend.core.ulid import generate_id
from backend.database import get_db
from backend.models import Favourite, FileEntry

router = APIRouter(prefix="/api/favourites", tags=["favourites"])


@router.get("")
def list_favourites(ctx: AuthContext = Depends(require_auth), db: Session = Depends(get_db)):
    scope = resolve_user_scope(db, ctx.org_id, ctx.user_id, ctx.role)
    access_filter = compile_access_filter(scope)
    rows = db.scalars(
        select(FileEntry)
        .join(Favourite, Favourite.file_id == FileEntry.id)
        .where(
            Favourite.org_id == ctx.org_id,
            Favourite.user_id == ctx.user_id,
            FileEntry.org_id == ctx.org_id,
            FileEntry.deleted_at.is_(None),
            access_filter,
        )
        .order_by(Favourite.created_at.desc())
    ).all()
    return [_serialize_file(f) for f in rows]


@router.post("/{file_id}")
def add_favourite(file_id: str, ctx: AuthContext = Depends(require_auth), db: Session = Depends(get_db)):
    entry, _ = _get_scoped_entry_or_404(db, ctx, file_id)
    exists = db.scalar(
        select(Favourite).where(
            Favourite.org_id == ctx.org_id,
            Favourite.user_id == ctx.user_id,
            Favourite.file_id == entry.id,
        )
    )
    if not exists:
        db.add(Favourite(id=generate_id(), org_id=ctx.org_id, user_id=ctx.user_id, file_id=entry.id))
        db.commit()
    return {"favourited": True, "file_id": entry.id}


@router.delete("/{file_id}")
def remove_favourite(file_id: str, ctx: AuthContext = Depends(require_auth), db: Session = Depends(get_db)):
    fav = db.scalar(
        select(Favourite).where(
            Favourite.org_id == ctx.org_id,
            Favourite.user_id == ctx.user_id,
            Favourite.file_id == file_id,
        )
    )
    if not fav:
        raise HTTPException(status_code=404, detail="Favourite not found")
    db.delete(fav)
    db.commit()
    return {"favourited": False}
