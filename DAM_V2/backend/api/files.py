from __future__ import annotations

from datetime import datetime, timezone
import mimetypes
from pathlib import Path
import shutil

from fastapi import APIRouter, Depends, File, Form, Header, HTTPException, Query, UploadFile, status
from fastapi.responses import FileResponse, StreamingResponse
from sqlalchemy import and_, or_, select
from sqlalchemy.orm import Session

from backend.api.nomenclature import get_effective_rule
from backend.core.audit import write_audit_log
from backend.core.auth import AuthContext, get_role_level, require_auth, require_role
from backend.core.hasher import hash_file, md5_bytes, sha256_bytes
from backend.core.mailer import send_email
from backend.core.nomenclature import build_file_name, slugify_segment, validate_file_name
from backend.core.permission import (
    can_user_do,
    compile_access_filter,
    is_file_in_scope,
    resolve_user_scope,
)
from backend.core.security import utcnow
from backend.core.storage import build_storage_key, get_storage_adapter
from backend.core.ulid import generate_id
from backend.database import get_db
from backend.models import (
    AgencyMembership,
    Company,
    FileEntry,
    FileVersion,
    Project,
    UploadSession,
    User,
    Vertical,
    Vocabulary,
)
from backend.schemas.common import (
    BulkDeleteRequest,
    ChunkUploadInitRequest,
    FileCopyRequest,
    FileMetadataUpdate,
    FileMoveRequest,
    FileRenameRequest,
)

router = APIRouter(prefix="/api/files", tags=["files"])


def _serialize_file(f: FileEntry) -> dict:
    return {
        "id": f.id,
        "org_id": f.org_id,
        "parent_id": f.parent_id,
        "type": f.type,
        "name": f.name,
        "description": f.description,
        "tags": f.tags or [],
        "vertical_id": f.vertical_id,
        "company_id": f.company_id,
        "project_id": f.project_id,
        "data_set": f.data_set,
        "author_id": f.author_id,
        "custodian_id": f.custodian_id,
        "content_hash": f.content_hash,
        "mime_type": f.mime_type,
        "size": f.size,
        "version": f.version,
        "source_file_id": f.source_file_id,
        "deleted_at": f.deleted_at,
        "created_at": f.created_at,
        "updated_at": f.updated_at,
    }


def _get_scoped_entry_or_404(
    db: Session,
    ctx: AuthContext,
    file_id: str,
    *,
    include_deleted: bool = False,
) -> tuple[FileEntry, object]:
    """Enforce org_id filter AND user access scope. Out-of-scope returns 404 (never 403)."""
    scope = resolve_user_scope(db, ctx.org_id, ctx.user_id, ctx.role)
    stmt = select(FileEntry).where(FileEntry.id == file_id, FileEntry.org_id == ctx.org_id)
    if not include_deleted:
        stmt = stmt.where(FileEntry.deleted_at.is_(None))
    entry = db.scalar(stmt)
    if not entry or not is_file_in_scope(scope, entry):
        raise HTTPException(status_code=404, detail="Resource not found")
    return entry, scope


def _resolve_folder_path(db: Session, org_id: str, folder_id: str) -> str:
    parts: list[str] = []
    cur_id: str | None = folder_id
    for _ in range(10):
        if not cur_id or cur_id == "root":
            break
        folder = db.scalar(select(FileEntry).where(FileEntry.id == cur_id, FileEntry.org_id == org_id))
        if not folder:
            break
        parts.insert(0, folder.name)
        cur_id = folder.parent_id
    return " > ".join(parts) if parts else "Workspace"


def _validate_dataset_in_vocabulary(db: Session, org_id: str, department_kind: str, data_set: str) -> None:
    valid_vals = db.scalars(
        select(Vocabulary.value).where(
            Vocabulary.org_id == org_id,
            Vocabulary.field == "data_set",
            Vocabulary.active.is_(True),
            or_(Vocabulary.department_kind == department_kind, Vocabulary.department_kind == "client_facing"),
        )
    ).all()
    if valid_vals and data_set not in valid_vals:
        raise HTTPException(
            status_code=422,
            detail=f"Invalid data_set '{data_set}'. Must be one of: {', '.join(sorted(set(valid_vals)))}",
        )


def _process_ingest(
    db: Session,
    *,
    ctx: AuthContext,
    dest_folder: FileEntry,
    data_set: str,
    description: str,
    original_filename: str,
    mime_type: str,
    file_bytes: bytes | None,
    src_temp_path: Path | None,
    tags: list[str],
    custom_filename: str | None,
    enforce_original_name: bool = False,
    confirm_duplicate: bool,
    conflict_resolution: str | None,
    source_file_id: str | None,
) -> dict:
    scope = resolve_user_scope(db, ctx.org_id, ctx.user_id, ctx.role)
    if not can_user_do(ctx, "upload", scope, dest_folder):
        raise HTTPException(status_code=403, detail="Upload permission denied")

    if not dest_folder.company_id:
        raise HTTPException(
            status_code=422,
            detail="Files must be uploaded inside a Company or Project folder, not at root/vertical level.",
        )

    comp = db.scalar(select(Company).where(Company.id == dest_folder.company_id, Company.org_id == ctx.org_id))
    if not comp:
        raise HTTPException(status_code=404, detail="Destination company not found")
    vert = db.get(Vertical, comp.vertical_id)
    proj = (
        db.scalar(select(Project).where(Project.id == dest_folder.project_id, Project.org_id == ctx.org_id))
        if dest_folder.project_id
        else None
    )

    _validate_dataset_in_vocabulary(db, ctx.org_id, vert.kind if vert else "client_facing", data_set)

    # If uploading at Company/Project root, automatically place file in the matching data-set subfolder
    if not dest_folder.data_set:
        ds_subfolder = db.scalar(
            select(FileEntry).where(
                FileEntry.org_id == ctx.org_id,
                FileEntry.parent_id == dest_folder.id,
                FileEntry.type == "folder",
                FileEntry.data_set == data_set,
                FileEntry.deleted_at.is_(None),
            )
        )
        if ds_subfolder:
            dest_folder = ds_subfolder

    # Check source_file_id if linking an exported derivative
    if source_file_id:
        src_entry = db.scalar(
            select(FileEntry).where(
                FileEntry.id == source_file_id,
                FileEntry.org_id == ctx.org_id,
                FileEntry.deleted_at.is_(None),
            )
        )
        if not src_entry or not is_file_in_scope(scope, src_entry):
            raise HTTPException(status_code=404, detail="Source file not found")

    # Compute hashes + size
    if file_bytes is not None:
        size = len(file_bytes)
        sha_hex = sha256_bytes(file_bytes)
        md5_hex = md5_bytes(file_bytes)
    elif src_temp_path is not None:
        size = src_temp_path.stat().st_size
        sha_hex, md5_hex = hash_file(src_temp_path)
    else:
        raise HTTPException(status_code=400, detail="No file content supplied")

    if size > ctx.org.max_upload_bytes:
        raise HTTPException(status_code=413, detail="File exceeds organization max upload size")

    # Build/validate filename server-side
    tpl, max_len = get_effective_rule(db, ctx.org_id, comp.vertical_id)
    effective_desc = slugify_segment(
        (description or "").strip() or Path(original_filename).stem,
        max_len=max_len,
        keep_case=False,
    )

    if custom_filename:
        ok, errs = validate_file_name(
            custom_filename,
            company_name=comp.name,
            project_name=proj.name if proj else None,
            data_set=data_set,
            version=1,
            template=tpl,
            max_description_len=max_len,
        )
        if not ok:
            raise HTTPException(status_code=422, detail={"message": "Nomenclature validation failed", "errors": errs})
        target_name = custom_filename
    else:
        target_name = build_file_name(
            company_name=comp.name,
            project_name=proj.name if proj else None,
            data_set=data_set,
            description=effective_desc,
            version=1,
            original_filename=original_filename,
            template=tpl,
            max_description_len=max_len,
        )
        if enforce_original_name:
            orig_ok, orig_errs = validate_file_name(
                original_filename,
                company_name=comp.name,
                project_name=proj.name if proj else None,
                data_set=data_set,
                version=1,
                template=tpl,
                max_description_len=max_len,
            )
            if not orig_ok:
                return {
                    "status": "nomenclature_warning",
                    "nomenclature_warning": True,
                    "original_filename": original_filename,
                    "suggested_name": target_name,
                    "errors": orig_errs,
                }
            target_name = original_filename

    # Duplicate content check (agency-wide)
    existing_dup = db.scalar(
        select(FileEntry).where(
            FileEntry.org_id == ctx.org_id,
            FileEntry.type == "file",
            FileEntry.content_hash == sha_hex,
            FileEntry.deleted_at.is_(None),
        )
    )
    if existing_dup and not confirm_duplicate:
        if is_file_in_scope(scope, existing_dup):
            return {
                "status": "duplicate_warning",
                "duplicate": True,
                "existing_file": _serialize_file(existing_dup),
                "existing_folder_path": _resolve_folder_path(db, ctx.org_id, existing_dup.parent_id),
                "proposed_name": target_name,
            }
        else:
            # User CANNOT see the duplicate -> reveal nothing, proceed with upload & notify admins
            admin_users = db.execute(
                select(User)
                .join(AgencyMembership, AgencyMembership.user_id == User.id)
                .where(
                    AgencyMembership.org_id == ctx.org_id,
                    AgencyMembership.approval_status == "active",
                    AgencyMembership.role.in_(["admin", "dept_head"]),
                )
            ).scalars().all()
            for adm in admin_users:
                send_email(
                    adm.email,
                    f"Duplicate content uploaded in {ctx.org.name}",
                    f"User {ctx.user.email} uploaded a file matching hash {sha_hex[:12]}... (existing file {existing_dup.id} outside uploader's scope).",
                )
            write_audit_log(
                db,
                org_id=ctx.org_id,
                user_id=ctx.user_id,
                action="duplicate_hidden_alert",
                resource_type="file",
                resource_id=existing_dup.id,
                metadata={"content_hash": sha_hex},
            )

    # Same-name-in-folder check
    same_name_file = db.scalar(
        select(FileEntry).where(
            FileEntry.org_id == ctx.org_id,
            FileEntry.parent_id == dest_folder.id,
            FileEntry.type == "file",
            FileEntry.name == target_name,
            FileEntry.deleted_at.is_(None),
        )
    )
    storage = get_storage_adapter()
    ext = Path(original_filename).suffix.lower()

    if same_name_file:
        if not conflict_resolution:
            return {
                "status": "naming_conflict",
                "naming_conflict": True,
                "existing_file": _serialize_file(same_name_file),
                "proposed_name": target_name,
            }
        if conflict_resolution == "new_version":
            # Archive old version into FileVersion before updating head
            if not same_name_file.storage_path:
                raise HTTPException(status_code=500, detail="Existing file missing storage path")
            new_ver = same_name_file.version + 1
            new_name = build_file_name(
                company_name=comp.name,
                project_name=proj.name if proj else None,
                data_set=data_set,
                description=same_name_file.description or effective_desc,
                version=new_ver,
                original_filename=original_filename,
                template=tpl,
                max_description_len=max_len,
            )
            storage_key = build_storage_key(
                org_id=ctx.org_id,
                vertical_id=comp.vertical_id,
                company_id=comp.id,
                project_id=proj.id if proj else None,
                file_id=same_name_file.id,
                version=new_ver,
                ext=ext,
            )
            if file_bytes is not None:
                storage.save_bytes(storage_key, file_bytes)
            else:
                storage.save_file(storage_key, src_temp_path)  # type: ignore[arg-type]

            db.add(
                FileVersion(
                    id=generate_id(),
                    org_id=ctx.org_id,
                    file_id=same_name_file.id,
                    version=new_ver,
                    file_name=new_name,
                    storage_path=storage_key,
                    size=size,
                    content_hash=sha_hex,
                    uploaded_by=ctx.user_id,
                )
            )
            same_name_file.version = new_ver
            same_name_file.name = new_name
            same_name_file.storage_path = storage_key
            same_name_file.size = size
            same_name_file.content_hash = sha_hex
            same_name_file.md5_hash = md5_hex
            same_name_file.mime_type = mime_type
            same_name_file.custodian_id = ctx.user_id

            write_audit_log(
                db,
                org_id=ctx.org_id,
                user_id=ctx.user_id,
                action="upload_version",
                resource_type="file",
                resource_id=same_name_file.id,
                resource_name=new_name,
                metadata={"version": new_ver, "content_hash": sha_hex},
            )
            db.commit()
            return {"status": "uploaded", "file": _serialize_file(same_name_file)}

        elif conflict_resolution == "keep_both":
            # Make description distinct so names never collide
            suffix = 2
            while True:
                candidate_desc = slugify_segment(f"{effective_desc}-{suffix}", max_len=max_len, keep_case=False)
                candidate_name = build_file_name(
                    company_name=comp.name,
                    project_name=proj.name if proj else None,
                    data_set=data_set,
                    description=candidate_desc,
                    version=1,
                    original_filename=original_filename,
                    template=tpl,
                    max_description_len=max_len,
                )
                clash = db.scalar(
                    select(FileEntry.id).where(
                        FileEntry.org_id == ctx.org_id,
                        FileEntry.parent_id == dest_folder.id,
                        FileEntry.name == candidate_name,
                        FileEntry.deleted_at.is_(None),
                    )
                )
                if not clash:
                    effective_desc = candidate_desc
                    target_name = candidate_name
                    break
                suffix += 1
        else:
            raise HTTPException(status_code=400, detail="conflict_resolution must be 'new_version' or 'keep_both'")

    # Save brand-new file (version 1)
    file_id = generate_id()
    storage_key = build_storage_key(
        org_id=ctx.org_id,
        vertical_id=comp.vertical_id,
        company_id=comp.id,
        project_id=proj.id if proj else None,
        file_id=file_id,
        version=1,
        ext=ext,
    )
    if file_bytes is not None:
        storage.save_bytes(storage_key, file_bytes)
    else:
        storage.save_file(storage_key, src_temp_path)  # type: ignore[arg-type]

    entry = FileEntry(
        id=file_id,
        org_id=ctx.org_id,
        parent_id=dest_folder.id,
        type="file",
        name=target_name,
        description=effective_desc,
        tags=tags,
        vertical_id=comp.vertical_id,
        company_id=comp.id,
        project_id=proj.id if proj else None,
        data_set=data_set,
        author_id=ctx.user_id,
        custodian_id=ctx.user_id,
        content_hash=sha_hex,
        md5_hash=md5_hex,
        mime_type=mime_type,
        size=size,
        storage_path=storage_key,
        version=1,
        source_file_id=source_file_id,
    )
    db.add(entry)
    db.flush()
    db.add(
        FileVersion(
            id=generate_id(),
            org_id=ctx.org_id,
            file_id=file_id,
            version=1,
            file_name=target_name,
            storage_path=storage_key,
            size=size,
            content_hash=sha_hex,
            uploaded_by=ctx.user_id,
        )
    )
    write_audit_log(
        db,
        org_id=ctx.org_id,
        user_id=ctx.user_id,
        action="upload",
        resource_type="file",
        resource_id=file_id,
        resource_name=target_name,
        metadata={"company_id": comp.id, "project_id": proj.id if proj else None, "data_set": data_set, "size": size},
    )
    db.commit()
    return {"status": "uploaded", "file": _serialize_file(entry)}


@router.post("/upload")
async def upload_file(
    parent_id: str = Form(...),
    data_set: str = Form(...),
    description: str = Form(default=""),
    tags: str = Form(default=""),
    custom_filename: str | None = Form(default=None),
    enforce_original_name: bool = Form(default=False),
    confirm_duplicate: bool = Form(default=False),
    conflict_resolution: str | None = Form(default=None),
    source_file_id: str | None = Form(default=None),
    file: UploadFile = File(...),
    ctx: AuthContext = Depends(require_auth),
    db: Session = Depends(get_db),
):
    dest_folder, _ = _get_scoped_entry_or_404(db, ctx, parent_id)
    if dest_folder.type != "folder":
        raise HTTPException(status_code=400, detail="Destination parent_id must be a folder")

    raw = await file.read()
    tag_list = [t.strip() for t in tags.split(",") if t.strip()] if tags else []
    mime = file.content_type or mimetypes.guess_type(file.filename or "")[0] or "application/octet-stream"

    return _process_ingest(
        db,
        ctx=ctx,
        dest_folder=dest_folder,
        data_set=data_set,
        description=description,
        original_filename=file.filename or "upload.bin",
        mime_type=mime,
        file_bytes=raw,
        src_temp_path=None,
        tags=tag_list,
        custom_filename=custom_filename,
        enforce_original_name=enforce_original_name,
        confirm_duplicate=confirm_duplicate,
        conflict_resolution=conflict_resolution,
        source_file_id=source_file_id,
    )


# ── Resumable Chunked Upload ───────────────────────────────────────────────────
@router.post("/upload-init")
def init_chunked_upload(
    payload: ChunkUploadInitRequest,
    ctx: AuthContext = Depends(require_auth),
    db: Session = Depends(get_db),
):
    dest_folder, scope = _get_scoped_entry_or_404(db, ctx, payload.parent_id)
    if not can_user_do(ctx, "upload", scope, dest_folder):
        raise HTTPException(status_code=403, detail="Upload permission denied")
    if payload.total_size > ctx.org.max_upload_bytes:
        raise HTTPException(status_code=413, detail="File exceeds organization max upload size")

    sess = UploadSession(
        id=generate_id(),
        org_id=ctx.org_id,
        user_id=ctx.user_id,
        parent_id=payload.parent_id,
        data_set=payload.data_set,
        description=payload.description,
        original_filename=payload.original_filename,
        mime_type=payload.mime_type,
        total_size=payload.total_size,
        chunk_size=payload.chunk_size,
        received_chunks=[],
        status="in_progress",
    )
    db.add(sess)
    db.commit()
    return {"upload_id": sess.id, "chunk_size": sess.chunk_size, "received_chunks": []}


@router.get("/upload-status/{upload_id}")
def get_chunked_upload_status(
    upload_id: str,
    ctx: AuthContext = Depends(require_auth),
    db: Session = Depends(get_db),
):
    sess = db.scalar(
        select(UploadSession).where(
            UploadSession.id == upload_id,
            UploadSession.org_id == ctx.org_id,
            UploadSession.user_id == ctx.user_id,
        )
    )
    if not sess:
        raise HTTPException(status_code=404, detail="Upload session not found")
    return {
        "upload_id": sess.id,
        "status": sess.status,
        "received_chunks": sorted(sess.received_chunks or []),
        "total_size": sess.total_size,
        "chunk_size": sess.chunk_size,
    }


@router.post("/upload-chunk/{upload_id}")
async def upload_chunk(
    upload_id: str,
    chunk_index: int = Query(..., ge=0),
    chunk: UploadFile = File(...),
    ctx: AuthContext = Depends(require_auth),
    db: Session = Depends(get_db),
):
    sess = db.scalar(
        select(UploadSession).where(
            UploadSession.id == upload_id,
            UploadSession.org_id == ctx.org_id,
            UploadSession.user_id == ctx.user_id,
        )
    )
    if not sess or sess.status != "in_progress":
        raise HTTPException(status_code=404, detail="Active upload session not found")

    storage = get_storage_adapter()
    chunk_key = f"_chunks/{ctx.org_id}/{upload_id}/{chunk_index:06d}"
    data = await chunk.read()
    storage.save_bytes(chunk_key, data)

    received = set(sess.received_chunks or [])
    received.add(chunk_index)
    sess.received_chunks = sorted(received)
    db.commit()
    return {"upload_id": upload_id, "chunk_index": chunk_index, "received_chunks": sess.received_chunks}


@router.post("/upload-complete/{upload_id}")
def complete_chunked_upload(
    upload_id: str,
    confirm_duplicate: bool = Query(default=False),
    conflict_resolution: str | None = Query(default=None),
    custom_filename: str | None = Query(default=None),
    enforce_original_name: bool = Query(default=False),
    tags: str = Query(default=""),
    ctx: AuthContext = Depends(require_auth),
    db: Session = Depends(get_db),
):
    sess = db.scalar(
        select(UploadSession).where(
            UploadSession.id == upload_id,
            UploadSession.org_id == ctx.org_id,
            UploadSession.user_id == ctx.user_id,
        )
    )
    if not sess or sess.status != "in_progress":
        raise HTTPException(status_code=404, detail="Active upload session not found")

    dest_folder, _ = _get_scoped_entry_or_404(db, ctx, sess.parent_id)
    storage = get_storage_adapter()
    assembled_key = f"_chunks/{ctx.org_id}/{upload_id}/assembled"
    assembled_path = storage.get_local_path(assembled_key)

    with assembled_path.open("wb") as out:
        for idx in sorted(sess.received_chunks or []):
            part_path = storage.get_local_path(f"_chunks/{ctx.org_id}/{upload_id}/{idx:06d}")
            if not part_path.is_file():
                raise HTTPException(status_code=400, detail=f"Missing chunk {idx}")
            with part_path.open("rb") as part_f:
                shutil.copyfileobj(part_f, out)

    tag_list = [t.strip() for t in tags.split(",") if t.strip()] if tags else []
    res = _process_ingest(
        db,
        ctx=ctx,
        dest_folder=dest_folder,
        data_set=sess.data_set,
        description=sess.description,
        original_filename=sess.original_filename,
        mime_type=sess.mime_type,
        file_bytes=None,
        src_temp_path=assembled_path,
        tags=tag_list,
        custom_filename=custom_filename,
        enforce_original_name=enforce_original_name,
        confirm_duplicate=confirm_duplicate,
        conflict_resolution=conflict_resolution,
        source_file_id=None,
    )
    if res.get("status") == "uploaded":
        sess.status = "completed"
        db.commit()
        shutil.rmtree(assembled_path.parent, ignore_errors=True)
    return res


# ── List & Read ────────────────────────────────────────────────────────────────
@router.get("/list")
def list_files(
    parent_id: str = "root",
    limit: int = Query(default=50, ge=1, le=200),
    cursor: str | None = None,
    sort: str = "name_asc",
    ctx: AuthContext = Depends(require_auth),
    db: Session = Depends(get_db),
):
    scope = resolve_user_scope(db, ctx.org_id, ctx.user_id, ctx.role)
    if parent_id != "root":
        parent = db.scalar(
            select(FileEntry).where(
                FileEntry.id == parent_id,
                FileEntry.org_id == ctx.org_id,
                FileEntry.deleted_at.is_(None),
            )
        )
        if not parent or not is_file_in_scope(scope, parent):
            raise HTTPException(status_code=404, detail="Folder not found")

    access_filter = compile_access_filter(scope)
    stmt = select(FileEntry).where(
        FileEntry.org_id == ctx.org_id,
        FileEntry.parent_id == parent_id,
        FileEntry.deleted_at.is_(None),
        access_filter,
    )
    if cursor:
        c_row = db.scalar(
            select(FileEntry).where(FileEntry.id == cursor, FileEntry.org_id == ctx.org_id)
        )
        if c_row:
            if sort == "name_asc":
                stmt = stmt.where(
                    or_(
                        FileEntry.type < c_row.type,
                        and_(
                            FileEntry.type == c_row.type,
                            or_(
                                FileEntry.name > c_row.name,
                                and_(FileEntry.name == c_row.name, FileEntry.id > c_row.id),
                            ),
                        ),
                    )
                )
            else:
                stmt = stmt.where(
                    or_(
                        FileEntry.type < c_row.type,
                        and_(
                            FileEntry.type == c_row.type,
                            or_(
                                FileEntry.created_at < c_row.created_at,
                                and_(FileEntry.created_at == c_row.created_at, FileEntry.id > c_row.id),
                            ),
                        ),
                    )
                )

    # Folders first, then files
    order_col = FileEntry.name.asc() if sort == "name_asc" else FileEntry.created_at.desc()
    stmt = stmt.order_by(FileEntry.type.desc(), order_col, FileEntry.id.asc()).limit(limit + 1)
    rows = list(db.scalars(stmt).all())
    next_cursor = rows[limit - 1].id if len(rows) > limit else None
    items = rows[:limit]
    return {
        "parent_id": parent_id,
        "items": [_serialize_file(f) for f in items],
        "next_cursor": next_cursor,
    }


@router.get("/trash")
def list_trash(ctx: AuthContext = Depends(require_auth), db: Session = Depends(get_db)):
    scope = resolve_user_scope(db, ctx.org_id, ctx.user_id, ctx.role)
    access_filter = compile_access_filter(scope)
    rows = db.scalars(
        select(FileEntry)
        .where(
            FileEntry.org_id == ctx.org_id,
            FileEntry.deleted_at.is_not(None),
            access_filter,
        )
        .order_by(FileEntry.deleted_at.desc())
    ).all()
    return [_serialize_file(f) for f in rows]


@router.get("/{file_id}")
def get_file_details(file_id: str, ctx: AuthContext = Depends(require_auth), db: Session = Depends(get_db)):
    entry, _ = _get_scoped_entry_or_404(db, ctx, file_id)
    return _serialize_file(entry)


@router.get("/{file_id}/versions")
def list_file_versions(file_id: str, ctx: AuthContext = Depends(require_auth), db: Session = Depends(get_db)):
    entry, _ = _get_scoped_entry_or_404(db, ctx, file_id)
    versions = db.scalars(
        select(FileVersion)
        .where(FileVersion.org_id == ctx.org_id, FileVersion.file_id == entry.id)
        .order_by(FileVersion.version.desc())
    ).all()
    return [
        {
            "id": v.id,
            "file_id": v.file_id,
            "version": v.version,
            "file_name": v.file_name,
            "size": v.size,
            "content_hash": v.content_hash,
            "uploaded_by": v.uploaded_by,
            "note": v.note,
            "created_at": v.created_at,
        }
        for v in versions
    ]


@router.post("/{file_id}/versions/{version_id}/restore")
def restore_file_version(
    file_id: str,
    version_id: str,
    ctx: AuthContext = Depends(require_auth),
    db: Session = Depends(get_db),
):
    """Restoring an older version adds it as a NEW latest version — history is never erased."""
    entry, scope = _get_scoped_entry_or_404(db, ctx, file_id)
    if not can_user_do(ctx, "upload", scope, entry):
        raise HTTPException(status_code=403, detail="Insufficient role to restore file version")

    target_ver = db.scalar(
        select(FileVersion).where(
            FileVersion.id == version_id,
            FileVersion.file_id == entry.id,
            FileVersion.org_id == ctx.org_id,
        )
    )
    if not target_ver:
        raise HTTPException(status_code=404, detail="Version not found")

    comp = db.get(Company, entry.company_id) if entry.company_id else None
    proj = db.get(Project, entry.project_id) if entry.project_id else None
    tpl, max_len = get_effective_rule(db, ctx.org_id, entry.vertical_id)

    new_ver_num = entry.version + 1
    new_name = (
        build_file_name(
            company_name=comp.name,
            project_name=proj.name if proj else None,
            data_set=entry.data_set or "Work",
            description=entry.description or "restored",
            version=new_ver_num,
            original_filename=target_ver.file_name,
            template=tpl,
            max_description_len=max_len,
        )
        if comp
        else target_ver.file_name
    )

    storage = get_storage_adapter()
    src_bytes = storage.read_bytes(target_ver.storage_path)
    ext = Path(target_ver.file_name).suffix.lower()
    new_key = build_storage_key(
        org_id=ctx.org_id,
        vertical_id=entry.vertical_id,
        company_id=entry.company_id,
        project_id=entry.project_id,
        file_id=entry.id,
        version=new_ver_num,
        ext=ext,
    )
    storage.save_bytes(new_key, src_bytes)

    new_ver_row = FileVersion(
        id=generate_id(),
        org_id=ctx.org_id,
        file_id=entry.id,
        version=new_ver_num,
        file_name=new_name,
        storage_path=new_key,
        size=target_ver.size,
        content_hash=target_ver.content_hash,
        uploaded_by=ctx.user_id,
        note=f"Restored from v{target_ver.version}",
    )
    db.add(new_ver_row)
    entry.version = new_ver_num
    entry.name = new_name
    entry.storage_path = new_key
    entry.size = target_ver.size
    entry.content_hash = target_ver.content_hash

    write_audit_log(
        db,
        org_id=ctx.org_id,
        user_id=ctx.user_id,
        action="version_restore",
        resource_type="file",
        resource_id=entry.id,
        resource_name=new_name,
        metadata={"restored_from_version": target_ver.version, "new_version": new_ver_num},
    )
    db.commit()
    return {"file": _serialize_file(entry), "new_version": new_ver_num}


# ── Preview & Download ─────────────────────────────────────────────────────────
@router.get("/{file_id}/preview")
def preview_file(
    file_id: str,
    range_header: str | None = Header(default=None, alias="Range"),
    ctx: AuthContext = Depends(require_auth),
    db: Session = Depends(get_db),
):
    entry, _ = _get_scoped_entry_or_404(db, ctx, file_id)
    if entry.type != "file" or not entry.storage_path:
        raise HTTPException(status_code=404, detail="File not found")

    storage = get_storage_adapter()
    local_path = storage.get_local_path(entry.storage_path)
    if not local_path.is_file():
        raise HTTPException(status_code=404, detail="Stored file bytes not found")

    write_audit_log(
        db,
        org_id=ctx.org_id,
        user_id=ctx.user_id,
        action="preview",
        resource_type="file",
        resource_id=entry.id,
        resource_name=entry.name,
    )
    db.commit()

    file_size = local_path.stat().st_size
    if range_header and range_header.startswith("bytes="):
        spec = range_header.replace("bytes=", "").split(",")[0].strip()
        start_s, end_s = spec.split("-", 1)
        start = int(start_s) if start_s else 0
        end = int(end_s) if end_s else file_size - 1
        end = min(end, file_size - 1)
        if start > end or start >= file_size:
            raise HTTPException(status_code=416, detail="Requested Range Not Satisfiable")
        chunk_len = end - start + 1

        def _iter_range():
            with local_path.open("rb") as f:
                f.seek(start)
                remaining = chunk_len
                while remaining > 0:
                    data = f.read(min(65536, remaining))
                    if not data:
                        break
                    remaining -= len(data)
                    yield data

        headers = {
            "Content-Range": f"bytes {start}-{end}/{file_size}",
            "Accept-Ranges": "bytes",
            "Content-Length": str(chunk_len),
        }
        return StreamingResponse(_iter_range(), status_code=206, media_type=entry.mime_type, headers=headers)

    return FileResponse(local_path, media_type=entry.mime_type, filename=entry.name)


@router.get("/{file_id}/download")
def download_file(file_id: str, ctx: AuthContext = Depends(require_auth), db: Session = Depends(get_db)):
    entry, scope = _get_scoped_entry_or_404(db, ctx, file_id)
    if entry.type != "file" or not entry.storage_path:
        raise HTTPException(status_code=404, detail="File not found")
    if not can_user_do(ctx, "download", scope, entry):
        raise HTTPException(status_code=403, detail="Download permission denied")

    storage = get_storage_adapter()
    local_path = storage.get_local_path(entry.storage_path)
    if not local_path.is_file():
        raise HTTPException(status_code=404, detail="Stored file bytes not found")

    write_audit_log(
        db,
        org_id=ctx.org_id,
        user_id=ctx.user_id,
        action="download",
        resource_type="file",
        resource_id=entry.id,
        resource_name=entry.name,
    )
    db.commit()
    return FileResponse(
        local_path,
        media_type=entry.mime_type,
        filename=entry.name,
        content_disposition_type="attachment",
    )


# ── Rename / Metadata / Move / Copy / Delete / Restore ─────────────────────────
@router.post("/{file_id}/rename")
def rename_file(
    file_id: str,
    payload: FileRenameRequest,
    ctx: AuthContext = Depends(require_auth),
    db: Session = Depends(get_db),
):
    entry, scope = _get_scoped_entry_or_404(db, ctx, file_id)
    if not can_user_do(ctx, "rename", scope, entry):
        raise HTTPException(status_code=403, detail="Rename permission denied")

    old_name = entry.name
    if entry.type == "folder":
        if not payload.new_name:
            raise HTTPException(status_code=400, detail="new_name is required for folders")
        entry.name = payload.new_name.strip()
    else:
        comp = db.get(Company, entry.company_id) if entry.company_id else None
        proj = db.get(Project, entry.project_id) if entry.project_id else None
        tpl, max_len = get_effective_rule(db, ctx.org_id, entry.vertical_id)

        if payload.new_name and comp:
            ok, errs = validate_file_name(
                payload.new_name,
                company_name=comp.name,
                project_name=proj.name if proj else None,
                data_set=entry.data_set or "Work",
                version=entry.version,
                template=tpl,
            )
            if not ok:
                raise HTTPException(status_code=422, detail={"message": "Nomenclature validation failed", "errors": errs})
            entry.name = payload.new_name
        elif payload.description and comp:
            desc = slugify_segment(payload.description, max_len=max_len, keep_case=False)
            entry.description = desc
            entry.name = build_file_name(
                company_name=comp.name,
                project_name=proj.name if proj else None,
                data_set=entry.data_set or "Work",
                description=desc,
                version=entry.version,
                original_filename=entry.name,
                template=tpl,
                max_description_len=max_len,
            )
        else:
            raise HTTPException(status_code=400, detail="Provide description or compliant new_name")

    write_audit_log(
        db,
        org_id=ctx.org_id,
        user_id=ctx.user_id,
        action="rename",
        resource_type=entry.type,
        resource_id=entry.id,
        resource_name=entry.name,
        metadata={"old_name": old_name, "new_name": entry.name},
    )
    db.commit()
    return _serialize_file(entry)


@router.put("/{file_id}/metadata")
def update_metadata(
    file_id: str,
    payload: FileMetadataUpdate,
    ctx: AuthContext = Depends(require_auth),
    db: Session = Depends(get_db),
):
    entry, scope = _get_scoped_entry_or_404(db, ctx, file_id)
    if not can_user_do(ctx, "edit_metadata", scope, entry):
        raise HTTPException(status_code=403, detail="Metadata edit permission denied")

    if payload.tags is not None:
        entry.tags = [t.strip() for t in payload.tags if t.strip()]
    if payload.description is not None:
        entry.description = payload.description.strip()
    if payload.data_set is not None:
        entry.data_set = payload.data_set
    if payload.source_file_id is not None:
        src, _ = _get_scoped_entry_or_404(db, ctx, payload.source_file_id)
        entry.source_file_id = src.id

    write_audit_log(
        db,
        org_id=ctx.org_id,
        user_id=ctx.user_id,
        action="metadata_update",
        resource_type=entry.type,
        resource_id=entry.id,
        resource_name=entry.name,
    )
    db.commit()
    return _serialize_file(entry)


@router.post("/{file_id}/move-preview")
def move_preview(
    file_id: str,
    payload: FileMoveRequest,
    ctx: AuthContext = Depends(require_auth),
    db: Session = Depends(get_db),
):
    """Show who will gain or lose access if this file is moved to destination_folder_id."""
    entry, _ = _get_scoped_entry_or_404(db, ctx, file_id)
    dest, _ = _get_scoped_entry_or_404(db, ctx, payload.destination_folder_id)
    if dest.type != "folder":
        raise HTTPException(status_code=400, detail="Destination must be a folder")

    members = db.execute(
        select(AgencyMembership, User)
        .join(User, AgencyMembership.user_id == User.id)
        .where(AgencyMembership.org_id == ctx.org_id, AgencyMembership.approval_status == "active")
    ).all()

    gained = []
    lost = []
    for m, u in members:
        u_scope = resolve_user_scope(db, ctx.org_id, u.id, m.role)
        had_before = is_file_in_scope(u_scope, entry)
        simulated = FileEntry(
            id=entry.id,
            org_id=entry.org_id,
            parent_id=dest.id,
            type=entry.type,
            name=entry.name,
            vertical_id=dest.vertical_id,
            company_id=dest.company_id,
            project_id=dest.project_id,
            data_set=dest.data_set or entry.data_set,
        )
        has_after = is_file_in_scope(u_scope, simulated)
        if not had_before and has_after:
            gained.append({"user_id": u.id, "email": u.email, "name": u.name})
        elif had_before and not has_after:
            lost.append({"user_id": u.id, "email": u.email, "name": u.name})

    return {"file_id": entry.id, "destination_folder_id": dest.id, "users_gaining_access": gained, "users_losing_access": lost}


@router.post("/{file_id}/move")
def move_file(
    file_id: str,
    payload: FileMoveRequest,
    ctx: AuthContext = Depends(require_auth),
    db: Session = Depends(get_db),
):
    entry, scope = _get_scoped_entry_or_404(db, ctx, file_id)
    dest, _ = _get_scoped_entry_or_404(db, ctx, payload.destination_folder_id)
    if dest.type != "folder":
        raise HTTPException(status_code=400, detail="Destination must be a folder")
    if not can_user_do(ctx, "move", scope, entry) or not can_user_do(ctx, "move", scope, dest):
        raise HTTPException(status_code=403, detail="Move permission denied")

    # If moving a file to a Company/Project root, route into matching data_set subfolder if present
    if entry.type == "file" and not dest.data_set and entry.data_set:
        ds_subfolder = db.scalar(
            select(FileEntry).where(
                FileEntry.org_id == ctx.org_id,
                FileEntry.parent_id == dest.id,
                FileEntry.type == "folder",
                FileEntry.data_set == entry.data_set,
                FileEntry.deleted_at.is_(None),
            )
        )
        if ds_subfolder:
            dest = ds_subfolder

    old_parent = entry.parent_id
    entry.parent_id = dest.id
    entry.vertical_id = dest.vertical_id
    entry.company_id = dest.company_id
    entry.project_id = dest.project_id
    if dest.data_set:
        entry.data_set = dest.data_set

    if entry.type == "file" and entry.company_id:
        comp = db.get(Company, entry.company_id)
        proj = db.get(Project, entry.project_id) if entry.project_id else None
        if comp:
            tpl, max_len = get_effective_rule(db, ctx.org_id, comp.vertical_id)
            entry.name = build_file_name(
                company_name=comp.name,
                project_name=proj.name if proj else None,
                data_set=entry.data_set or "Work",
                description=entry.description or "asset",
                version=entry.version,
                original_filename=entry.name,
                template=tpl,
                max_description_len=max_len,
            )

    write_audit_log(
        db,
        org_id=ctx.org_id,
        user_id=ctx.user_id,
        action="move",
        resource_type=entry.type,
        resource_id=entry.id,
        resource_name=entry.name,
        metadata={"from_parent": old_parent, "to_parent": dest.id},
    )
    db.commit()
    return _serialize_file(entry)


@router.post("/{file_id}/copy")
def copy_file(
    file_id: str,
    payload: FileCopyRequest,
    ctx: AuthContext = Depends(require_auth),
    db: Session = Depends(get_db),
):
    entry, scope = _get_scoped_entry_or_404(db, ctx, file_id)
    dest, _ = _get_scoped_entry_or_404(db, ctx, payload.destination_folder_id)
    if entry.type != "file" or dest.type != "folder":
        raise HTTPException(status_code=400, detail="Only files can be copied into folders")
    if not can_user_do(ctx, "copy", scope, entry) or not can_user_do(ctx, "upload", scope, dest):
        raise HTTPException(status_code=403, detail="Copy permission denied")

    storage = get_storage_adapter()
    raw = storage.read_bytes(entry.storage_path)  # type: ignore[arg-type]
    return _process_ingest(
        db,
        ctx=ctx,
        dest_folder=dest,
        data_set=dest.data_set or entry.data_set or "Work",
        description=f"{entry.description or 'copy'}-copy",
        original_filename=entry.name,
        mime_type=entry.mime_type,
        file_bytes=raw,
        src_temp_path=None,
        tags=list(entry.tags or []),
        custom_filename=None,
        confirm_duplicate=True,
        conflict_resolution="keep_both",
        source_file_id=entry.id,
    )


def _soft_delete_recursive(db: Session, entry: FileEntry, actor_id: str, now: datetime) -> int:
    count = 1
    entry.deleted_at = now
    entry.deleted_by = actor_id
    if entry.type == "folder":
        children = db.scalars(
            select(FileEntry).where(
                FileEntry.org_id == entry.org_id,
                FileEntry.parent_id == entry.id,
                FileEntry.deleted_at.is_(None),
            )
        ).all()
        for ch in children:
            count += _soft_delete_recursive(db, ch, actor_id, now)
    return count


def _restore_recursive(db: Session, entry: FileEntry) -> int:
    count = 1
    entry.deleted_at = None
    entry.deleted_by = None
    if entry.type == "folder":
        children = db.scalars(
            select(FileEntry).where(
                FileEntry.org_id == entry.org_id,
                FileEntry.parent_id == entry.id,
                FileEntry.deleted_at.is_not(None),
            )
        ).all()
        for ch in children:
            count += _restore_recursive(db, ch)
    return count


@router.post("/{file_id}/delete")
def soft_delete_file(file_id: str, ctx: AuthContext = Depends(require_auth), db: Session = Depends(get_db)):
    entry, scope = _get_scoped_entry_or_404(db, ctx, file_id)
    if not can_user_do(ctx, "delete", scope, entry):
        raise HTTPException(status_code=403, detail="Delete permission denied")

    now = utcnow()
    affected = _soft_delete_recursive(db, entry, ctx.user_id, now)
    write_audit_log(
        db,
        org_id=ctx.org_id,
        user_id=ctx.user_id,
        action="delete",
        resource_type=entry.type,
        resource_id=entry.id,
        resource_name=entry.name,
        metadata={"items_trashed": affected},
    )
    db.commit()
    return {"trashed": True, "items_trashed": affected}


@router.post("/bulk/delete")
def bulk_delete(payload: BulkDeleteRequest, ctx: AuthContext = Depends(require_auth), db: Session = Depends(get_db)):
    now = utcnow()
    deleted_ids = []
    for fid in payload.file_ids:
        entry, scope = _get_scoped_entry_or_404(db, ctx, fid)
        if not can_user_do(ctx, "delete", scope, entry):
            raise HTTPException(status_code=403, detail=f"Delete permission denied for {fid}")
        _soft_delete_recursive(db, entry, ctx.user_id, now)
        deleted_ids.append(fid)
        write_audit_log(
            db,
            org_id=ctx.org_id,
            user_id=ctx.user_id,
            action="delete",
            resource_type=entry.type,
            resource_id=entry.id,
            resource_name=entry.name,
            metadata={"bulk": True},
        )
    db.commit()
    return {"trashed_ids": deleted_ids}


@router.post("/{file_id}/restore")
def restore_file(file_id: str, ctx: AuthContext = Depends(require_auth), db: Session = Depends(get_db)):
    entry, scope = _get_scoped_entry_or_404(db, ctx, file_id, include_deleted=True)
    if entry.deleted_at is None:
        return {"restored": False, "detail": "Item is not in trash"}
    if not can_user_do(ctx, "restore", scope, entry):
        raise HTTPException(status_code=403, detail="Restore permission denied")

    restored = _restore_recursive(db, entry)
    write_audit_log(
        db,
        org_id=ctx.org_id,
        user_id=ctx.user_id,
        action="restore",
        resource_type=entry.type,
        resource_id=entry.id,
        resource_name=entry.name,
        metadata={"items_restored": restored},
    )
    db.commit()
    return {"restored": True, "items_restored": restored, "file": _serialize_file(entry)}


@router.delete("/{file_id}/purge")
def purge_file(
    file_id: str,
    ctx: AuthContext = Depends(require_role("admin")),
    db: Session = Depends(get_db),
):
    """Permanently delete a trashed item and its stored versions (admin-only)."""
    entry = db.scalar(
        select(FileEntry).where(
            FileEntry.id == file_id,
            FileEntry.org_id == ctx.org_id,
        )
    )
    if not entry:
        raise HTTPException(status_code=404, detail="Resource not found")

    storage = get_storage_adapter()
    versions = db.scalars(
        select(FileVersion).where(FileVersion.org_id == ctx.org_id, FileVersion.file_id == entry.id)
    ).all()
    for v in versions:
        storage.delete(v.storage_path)
    if entry.storage_path:
        storage.delete(entry.storage_path)

    write_audit_log(
        db,
        org_id=ctx.org_id,
        user_id=ctx.user_id,
        action="purge",
        resource_type=entry.type,
        resource_id=entry.id,
        resource_name=entry.name,
    )
    db.delete(entry)
    db.commit()
    return {"purged": True}
