from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.api.files import _get_scoped_entry_or_404, _serialize_file
from backend.core.audit import write_audit_log
from backend.core.auth import AuthContext, get_role_level, require_auth, require_role
from backend.core.permission import can_user_do, is_file_in_scope, resolve_user_scope
from backend.core.security import utcnow
from backend.core.ulid import generate_id
from backend.database import get_db
from backend.models import FileEntry, FolderRequest
from backend.schemas.common import FolderCreateRequest, FolderRequestCreate, FolderRequestDecision

router = APIRouter(prefix="/api/folders", tags=["folders"])


@router.post("", status_code=status.HTTP_201_CREATED)
def create_folder(
    payload: FolderCreateRequest,
    ctx: AuthContext = Depends(require_auth),
    db: Session = Depends(get_db),
):
    parent, scope = _get_scoped_entry_or_404(db, ctx, payload.parent_id)
    if parent.type != "folder":
        raise HTTPException(status_code=400, detail="parent_id must be a folder")
    if not can_user_do(ctx, "create_folder", scope, parent):
        raise HTTPException(status_code=403, detail="Insufficient permission to create folder; submit a folder request instead.")

    folder = FileEntry(
        id=generate_id(),
        org_id=ctx.org_id,
        parent_id=parent.id,
        type="folder",
        name=payload.name.strip(),
        vertical_id=parent.vertical_id,
        company_id=parent.company_id,
        project_id=parent.project_id,
        data_set=parent.data_set,
        author_id=ctx.user_id,
        custodian_id=ctx.user_id,
    )
    db.add(folder)
    write_audit_log(
        db,
        org_id=ctx.org_id,
        user_id=ctx.user_id,
        action="folder_create",
        resource_type="folder",
        resource_id=folder.id,
        resource_name=folder.name,
        metadata={"parent_id": parent.id},
    )
    db.commit()
    return _serialize_file(folder)


@router.get("/requests")
def list_folder_requests(ctx: AuthContext = Depends(require_auth), db: Session = Depends(get_db)):
    stmt = select(FolderRequest).where(FolderRequest.org_id == ctx.org_id)
    if get_role_level(ctx.role) < get_role_level("dept_head"):
        stmt = stmt.where(FolderRequest.requester_id == ctx.user_id)
    rows = db.scalars(stmt.order_by(FolderRequest.created_at.desc())).all()
    if ctx.role == "dept_head":
        scope = resolve_user_scope(db, ctx.org_id, ctx.user_id, ctx.role)
        visible = []
        for request in rows:
            parent = db.scalar(select(FileEntry).where(
                FileEntry.id == request.parent_folder_id,
                FileEntry.org_id == ctx.org_id,
                FileEntry.deleted_at.is_(None),
            ))
            if parent and is_file_in_scope(scope, parent):
                visible.append(request)
        rows = visible
    return [
        {
            "id": r.id,
            "requester_id": r.requester_id,
            "parent_folder_id": r.parent_folder_id,
            "requested_name": r.requested_name,
            "reason": r.reason,
            "status": r.status,
            "created_at": r.created_at,
        }
        for r in rows
    ]


@router.post("/requests", status_code=status.HTTP_201_CREATED)
def submit_folder_request(
    payload: FolderRequestCreate,
    ctx: AuthContext = Depends(require_auth),
    db: Session = Depends(get_db),
):
    parent, _ = _get_scoped_entry_or_404(db, ctx, payload.parent_folder_id)
    if parent.type != "folder":
        raise HTTPException(status_code=400, detail="parent_folder_id must be a folder")

    req = FolderRequest(
        id=generate_id(),
        org_id=ctx.org_id,
        requester_id=ctx.user_id,
        parent_folder_id=parent.id,
        requested_name=payload.requested_name.strip(),
        reason=payload.reason.strip(),
        status="pending",
    )
    db.add(req)
    db.commit()
    return {"id": req.id, "status": req.status}


@router.post("/requests/{request_id}")
def decide_folder_request(
    request_id: str,
    payload: FolderRequestDecision,
    ctx: AuthContext = Depends(require_role("dept_head")),
    db: Session = Depends(get_db),
):
    req = db.scalar(
        select(FolderRequest).where(FolderRequest.id == request_id, FolderRequest.org_id == ctx.org_id)
    )
    if not req or req.status != "pending":
        raise HTTPException(status_code=404, detail="Pending folder request not found")

    parent, _ = _get_scoped_entry_or_404(db, ctx, req.parent_folder_id)
    req.reviewer_id = ctx.user_id
    req.decided_at = utcnow()
    if payload.approved:
        req.status = "approved"
        folder = FileEntry(
            id=generate_id(),
            org_id=ctx.org_id,
            parent_id=parent.id,
            type="folder",
            name=req.requested_name,
            vertical_id=parent.vertical_id,
            company_id=parent.company_id,
            project_id=parent.project_id,
            data_set=parent.data_set,
            author_id=req.requester_id,
            custodian_id=req.requester_id,
        )
        db.add(folder)
        write_audit_log(
            db,
            org_id=ctx.org_id,
            user_id=ctx.user_id,
            action="folder_request_approve",
            resource_type="folder",
            resource_id=folder.id,
            resource_name=folder.name,
        )
        db.commit()
        return {"status": "approved", "folder": _serialize_file(folder)}

    req.status = "declined"
    db.commit()
    return {"status": "declined"}
