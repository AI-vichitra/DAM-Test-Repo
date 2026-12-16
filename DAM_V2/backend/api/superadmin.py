from datetime import timedelta
import hmac
from pathlib import Path
import shutil
from fastapi import APIRouter, Depends, HTTPException, Response, status
from sqlalchemy import delete, select, update
from sqlalchemy.orm import Session

from backend.config import settings
from backend.core.audit import write_audit_log
from backend.core.auth import require_superadmin
from backend.core.bootstrap import seed_org_defaults
from backend.core.mailer import send_email
from backend.core.nomenclature import slugify_segment
from backend.core.security import create_access_token, generate_otp_code, generate_token, utcnow
from backend.core.storage import get_storage_adapter
from backend.core.ulid import generate_id
from backend.database import get_db
from backend.models import (
    AccessGrant,
    AccessRequest,
    AgencyMembership,
    AuditLog,
    ClientGroup,
    Collection,
    CollectionItem,
    Company,
    Favourite,
    FileEntry,
    FileVersion,
    FolderRequest,
    Group,
    GroupMember,
    InternalShare,
    Invite,
    NomenclatureRule,
    Organization,
    Project,
    ShareLink,
    UploadSession,
    Vertical,
    Vocabulary,
)
from backend.schemas.common import OrgCreateRequest, SuperadminLoginRequest

router = APIRouter(prefix="/api/superadmin", tags=["superadmin"])


@router.post("/login")
def superadmin_login(payload: SuperadminLoginRequest, response: Response):
    email_ok = hmac.compare_digest(payload.email.strip().lower(), settings.SUPERADMIN_EMAIL.strip().lower())
    pass_ok = hmac.compare_digest(payload.password, settings.SUPERADMIN_PASSWORD)
    if not (email_ok and pass_ok):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid superadmin credentials")

    token = create_access_token(
        subject=settings.SUPERADMIN_EMAIL,
        extra={"kind": "superadmin"},
        secret_key=settings.SUPERADMIN_SECRET_KEY,
    )
    response.set_cookie(key="superadmin_token", value=token, httponly=True, samesite="lax")
    return {"access_token": token, "token_type": "bearer", "email": settings.SUPERADMIN_EMAIL}


@router.get("/agencies")
def list_agencies(
    _admin: str = Depends(require_superadmin),
    db: Session = Depends(get_db),
):
    orgs = db.scalars(select(Organization).order_by(Organization.created_at.desc())).all()
    return [
        {
            "id": o.id,
            "name": o.name,
            "slug": o.slug,
            "status": o.status,
            "external_links_enabled": o.external_links_enabled,
            "created_at": o.created_at,
        }
        for o in orgs
    ]


@router.post("/agencies", status_code=status.HTTP_201_CREATED)
def create_agency_workspace(
    payload: OrgCreateRequest,
    superadmin_email: str = Depends(require_superadmin),
    db: Session = Depends(get_db),
):
    """Stage 1: Super admin creates agency workspace, seeds defaults, and optionally invites the org admin."""
    slug = slugify_segment(payload.name, max_len=80, keep_case=False)
    existing = db.scalar(
        select(Organization).where((Organization.name == payload.name.strip()) | (Organization.slug == slug))
    )
    if existing:
        raise HTTPException(status_code=409, detail="Agency with that name already exists")

    org = Organization(
        id=generate_id(),
        name=payload.name.strip(),
        slug=slug,
        status="active",
    )
    db.add(org)
    db.flush()

    seed_org_defaults(db, org.id)

    invite_info = None
    if payload.admin_email:
        inv_email = payload.admin_email.strip().lower()
        tok = generate_token(24)
        code = generate_otp_code()
        inv = Invite(
            id=generate_id(),
            org_id=org.id,
            email=inv_email,
            role="admin",
            function_name="Admin",
            grants_json=[],
            token=tok,
            verification_code=code,
            status="pending",
            expires_at=utcnow() + timedelta(days=7),
        )
        db.add(inv)
        invite_url = f"{settings.FRONTEND_URL}/invite/{tok}"
        email_sent, email_err = send_email(
            inv_email,
            f"You are invited as Admin for {org.name} (DAM)",
            (
                f"Hello,\n\n"
                f"You have been invited as Organization Admin for {org.name}.\n\n"
                f"Open your invite link to set up your account and join:\n{invite_url}\n\n"
                f"Verification code: {code}\n"
                f"This invite expires in 7 days.\n"
            ),
        )
        invite_info = {
            "invite_id": inv.id,
            "email": inv_email,
            "token": tok,
            "invite_url": invite_url,
            "verification_code": code,
            "email_sent": email_sent,
            "email_error": email_err,
        }

    write_audit_log(
        db,
        org_id=org.id,
        user_id=superadmin_email,
        action="agency_create",
        resource_type="organization",
        resource_id=org.id,
        resource_name=org.name,
    )
    db.commit()
    return {
        "id": org.id,
        "name": org.name,
        "slug": org.slug,
        "status": org.status,
        "admin_invite": invite_info,
    }


@router.post("/agencies/{org_id}/approve")
def approve_agency(
    org_id: str,
    superadmin_email: str = Depends(require_superadmin),
    db: Session = Depends(get_db),
):
    org = db.get(Organization, org_id)
    if not org:
        raise HTTPException(status_code=404, detail="Agency not found")

    org.status = "active"
    pending_admins = db.scalars(
        select(AgencyMembership).where(
            AgencyMembership.org_id == org.id,
            AgencyMembership.approval_status == "pending",
        )
    ).all()
    for m in pending_admins:
        m.role = "admin"
        m.approval_status = "active"

    seed_org_defaults(db, org.id, actor_user_id=pending_admins[0].user_id if pending_admins else None)
    write_audit_log(
        db,
        org_id=org.id,
        user_id=superadmin_email,
        action="agency_approve",
        resource_type="organization",
        resource_id=org.id,
        resource_name=org.name,
    )
    db.commit()
    return {"id": org.id, "status": org.status}


@router.delete("/agencies/{org_id}")
def delete_agency(
    org_id: str,
    _superadmin_email: str = Depends(require_superadmin),
    db: Session = Depends(get_db),
):
    """Permanently delete an agency workspace, all its records, and its stored files."""
    org = db.get(Organization, org_id)
    if not org:
        raise HTTPException(status_code=404, detail="Agency not found")

    col_ids = list(db.scalars(select(Collection.id).where(Collection.org_id == org_id)).all())
    if col_ids:
        db.execute(delete(CollectionItem).where(CollectionItem.collection_id.in_(col_ids)))
    db.execute(delete(Collection).where(Collection.org_id == org_id))
    db.execute(delete(Favourite).where(Favourite.org_id == org_id))
    db.execute(delete(InternalShare).where(InternalShare.org_id == org_id))
    db.execute(delete(ShareLink).where(ShareLink.org_id == org_id))
    db.execute(delete(FolderRequest).where(FolderRequest.org_id == org_id))
    db.execute(delete(UploadSession).where(UploadSession.org_id == org_id))
    db.execute(delete(FileVersion).where(FileVersion.org_id == org_id))
    db.execute(update(FileEntry).where(FileEntry.org_id == org_id).values(source_file_id=None))
    db.execute(delete(FileEntry).where(FileEntry.org_id == org_id))
    db.execute(delete(AccessRequest).where(AccessRequest.org_id == org_id))
    db.execute(delete(AccessGrant).where(AccessGrant.org_id == org_id))
    db.execute(delete(GroupMember).where(GroupMember.org_id == org_id))
    db.execute(delete(Group).where(Group.org_id == org_id))
    db.execute(delete(Invite).where(Invite.org_id == org_id))
    db.execute(delete(NomenclatureRule).where(NomenclatureRule.org_id == org_id))
    db.execute(delete(Vocabulary).where(Vocabulary.org_id == org_id))
    db.execute(delete(Project).where(Project.org_id == org_id))
    db.execute(delete(Company).where(Company.org_id == org_id))
    db.execute(delete(ClientGroup).where(ClientGroup.org_id == org_id))
    db.execute(delete(Vertical).where(Vertical.org_id == org_id))
    db.execute(delete(AgencyMembership).where(AgencyMembership.org_id == org_id))
    db.execute(delete(AuditLog).where(AuditLog.org_id == org_id))
    db.delete(org)
    db.commit()

    # Clean up stored files on disk for this org
    storage = get_storage_adapter()
    for prefix in (f"orgs/{org_id}", f"_chunks/{org_id}"):
        p = Path(storage.get_local_path(f"{prefix}/_probe")).parent
        if p.exists():
            shutil.rmtree(p, ignore_errors=True)

    return {"deleted": True, "id": org_id}


@router.post("/agencies/{org_id}/suspend")
def suspend_agency(
    org_id: str,
    superadmin_email: str = Depends(require_superadmin),
    db: Session = Depends(get_db),
):
    org = db.get(Organization, org_id)
    if not org:
        raise HTTPException(status_code=404, detail="Agency not found")
    org.status = "suspended"
    write_audit_log(
        db,
        org_id=org.id,
        user_id=superadmin_email,
        action="agency_suspend",
        resource_type="organization",
        resource_id=org.id,
        resource_name=org.name,
    )
    db.commit()
    return {"id": org.id, "status": org.status}


@router.delete("/agencies/{org_id}")
def delete_agency(
    org_id: str,
    _superadmin_email: str = Depends(require_superadmin),
    db: Session = Depends(get_db),
):
    """Permanently delete an agency workspace, all its records, and its stored files."""
    org = db.get(Organization, org_id)
    if not org:
        raise HTTPException(status_code=404, detail="Agency not found")

    col_ids = list(db.scalars(select(Collection.id).where(Collection.org_id == org_id)).all())
    if col_ids:
        db.execute(delete(CollectionItem).where(CollectionItem.collection_id.in_(col_ids)))
    db.execute(delete(Collection).where(Collection.org_id == org_id))
    db.execute(delete(Favourite).where(Favourite.org_id == org_id))
    db.execute(delete(InternalShare).where(InternalShare.org_id == org_id))
    db.execute(delete(ShareLink).where(ShareLink.org_id == org_id))
    db.execute(delete(FolderRequest).where(FolderRequest.org_id == org_id))
    db.execute(delete(UploadSession).where(UploadSession.org_id == org_id))
    db.execute(delete(FileVersion).where(FileVersion.org_id == org_id))
    db.execute(update(FileEntry).where(FileEntry.org_id == org_id).values(source_file_id=None))
    db.execute(delete(FileEntry).where(FileEntry.org_id == org_id))
    db.execute(delete(AccessRequest).where(AccessRequest.org_id == org_id))
    db.execute(delete(AccessGrant).where(AccessGrant.org_id == org_id))
    db.execute(delete(GroupMember).where(GroupMember.org_id == org_id))
    db.execute(delete(Group).where(Group.org_id == org_id))
    db.execute(delete(Invite).where(Invite.org_id == org_id))
    db.execute(delete(NomenclatureRule).where(NomenclatureRule.org_id == org_id))
    db.execute(delete(Vocabulary).where(Vocabulary.org_id == org_id))
    db.execute(delete(Project).where(Project.org_id == org_id))
    db.execute(delete(Company).where(Company.org_id == org_id))
    db.execute(delete(ClientGroup).where(ClientGroup.org_id == org_id))
    db.execute(delete(Vertical).where(Vertical.org_id == org_id))
    db.execute(delete(AgencyMembership).where(AgencyMembership.org_id == org_id))
    db.execute(delete(AuditLog).where(AuditLog.org_id == org_id))
    db.delete(org)
    db.commit()

    # Clean up stored files on disk for this org
    storage = get_storage_adapter()
    for prefix in (f"orgs/{org_id}", f"_chunks/{org_id}"):
        p = Path(storage.get_local_path(f"{prefix}/_probe")).parent
        if p.exists():
            shutil.rmtree(p, ignore_errors=True)

    return {"deleted": True, "id": org_id}
