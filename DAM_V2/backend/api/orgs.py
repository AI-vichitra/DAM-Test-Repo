from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.core.audit import write_audit_log
from backend.core.auth import AuthContext, get_current_user_only, require_auth, require_role
from backend.core.nomenclature import slugify_segment
from backend.core.permission import resolve_user_scope
from backend.core.ulid import generate_id
from backend.database import get_db
from backend.models import AgencyMembership, Company, Organization, Project, User, Vertical, Vocabulary
from backend.schemas.common import OrgCreateRequest, OrgSettingsUpdate, VocabularyUpdate

router = APIRouter(prefix="/api", tags=["orgs"])


@router.post("/orgs/create", status_code=status.HTTP_201_CREATED)
def request_org_creation(
    payload: OrgCreateRequest,
    user_and_org: tuple[User, str | None] = Depends(get_current_user_only),
    db: Session = Depends(get_db),
):
    """Authenticated user requests a new agency workspace; remains pending until superadmin approves."""
    user, _ = user_and_org
    slug = slugify_segment(payload.name, max_len=80, keep_case=False)
    existing = db.scalar(
        select(Organization).where((Organization.name == payload.name.strip()) | (Organization.slug == slug))
    )
    if existing:
        raise HTTPException(status_code=409, detail="Organization with that name already exists")

    org = Organization(
        id=generate_id(),
        name=payload.name.strip(),
        slug=slug,
        status="pending",
    )
    db.add(org)
    db.flush()
    db.add(
        AgencyMembership(
            id=generate_id(),
            org_id=org.id,
            user_id=user.id,
            role="admin",
            approval_status="pending",
            function_name=user.function_name or "Admin",
        )
    )
    db.commit()
    return {"id": org.id, "name": org.name, "status": org.status}


@router.get("/orgs/my-agencies")
def get_my_agencies(
    user_and_org: tuple[User, str | None] = Depends(get_current_user_only),
    db: Session = Depends(get_db),
):
    user, _ = user_and_org
    rows = db.execute(
        select(AgencyMembership, Organization)
        .join(Organization, AgencyMembership.org_id == Organization.id)
        .where(AgencyMembership.user_id == user.id)
    ).all()
    return [
        {
            "org_id": o.id,
            "name": o.name,
            "slug": o.slug,
            "org_status": o.status,
            "role": m.role,
            "approval_status": m.approval_status,
        }
        for m, o in rows
    ]


@router.get("/orgs/settings")
def get_org_settings(ctx: AuthContext = Depends(require_auth)):
    return {
        "id": ctx.org.id,
        "name": ctx.org.name,
        "slug": ctx.org.slug,
        "status": ctx.org.status,
        "external_links_enabled": ctx.org.external_links_enabled,
        "external_link_min_role": ctx.org.external_link_min_role,
        "trash_retention_days": ctx.org.trash_retention_days,
        "max_upload_bytes": ctx.org.max_upload_bytes,
    }


@router.put("/orgs/settings")
def update_org_settings(
    payload: OrgSettingsUpdate,
    ctx: AuthContext = Depends(require_role("admin")),
    db: Session = Depends(get_db),
):
    if payload.external_links_enabled is not None:
        ctx.org.external_links_enabled = payload.external_links_enabled
    if payload.external_link_min_role is not None:
        if payload.external_link_min_role not in ("intern", "team_member", "team_lead", "dept_head", "admin"):
            raise HTTPException(status_code=400, detail="Invalid role")
        ctx.org.external_link_min_role = payload.external_link_min_role
    if payload.trash_retention_days is not None:
        ctx.org.trash_retention_days = payload.trash_retention_days
    if payload.max_upload_bytes is not None:
        ctx.org.max_upload_bytes = payload.max_upload_bytes

    write_audit_log(
        db,
        org_id=ctx.org_id,
        user_id=ctx.user_id,
        action="org_settings_update",
        resource_type="organization",
        resource_id=ctx.org_id,
        resource_name=ctx.org.name,
        metadata=payload.model_dump(exclude_none=True),
    )
    db.commit()
    return get_org_settings(ctx)


@router.get("/orgs/structure")
def get_org_structure(
    ctx: AuthContext = Depends(require_auth),
    db: Session = Depends(get_db),
):
    """Return verticals -> companies -> projects tree scoped strictly to the signed-in user's access."""
    scope = resolve_user_scope(db, ctx.org_id, ctx.user_id, ctx.role)

    verticals = db.scalars(
        select(Vertical).where(Vertical.org_id == ctx.org_id).order_by(Vertical.name.asc())
    ).all()
    companies = db.scalars(
        select(Company).where(Company.org_id == ctx.org_id).order_by(Company.name.asc())
    ).all()
    projects = db.scalars(
        select(Project).where(Project.org_id == ctx.org_id).order_by(Project.name.asc())
    ).all()

    tree = []
    for v in verticals:
        if not scope.is_org_admin and v.id not in scope.accessible_vertical_ids:
            continue
        v_companies = []
        for c in companies:
            if c.vertical_id != v.id:
                continue
            if not scope.is_org_admin and c.id not in scope.accessible_company_ids:
                continue
            c_projects = []
            for p in projects:
                if p.company_id != c.id:
                    continue
                if not scope.is_org_admin and p.id not in scope.accessible_project_ids:
                    continue
                c_projects.append(
                    {
                        "id": p.id,
                        "name": p.name,
                        "slug": p.slug,
                        "restricted": p.restricted,
                        "status": p.status,
                        "folder_id": p.folder_id,
                    }
                )
            v_companies.append(
                {
                    "id": c.id,
                    "name": c.name,
                    "slug": c.slug,
                    "status": c.status,
                    "client_group_id": c.client_group_id,
                    "folder_id": c.folder_id,
                    "projects": c_projects,
                }
            )
        tree.append(
            {
                "id": v.id,
                "name": v.name,
                "slug": v.slug,
                "kind": v.kind,
                "folder_id": v.folder_id,
                "companies": v_companies,
            }
        )

    return {"org_id": ctx.org_id, "verticals": tree}


@router.get("/vocabulary")
def list_vocabulary(
    department_kind: str | None = None,
    ctx: AuthContext = Depends(require_auth),
    db: Session = Depends(get_db),
):
    stmt = select(Vocabulary).where(Vocabulary.org_id == ctx.org_id)
    if department_kind:
        stmt = stmt.where(Vocabulary.department_kind == department_kind)
    stmt = stmt.order_by(Vocabulary.department_kind.asc(), Vocabulary.sort_order.asc())
    rows = db.scalars(stmt).all()
    return [
        {
            "id": r.id,
            "department_kind": r.department_kind,
            "field": r.field,
            "value": r.value,
            "label": r.label,
            "sort_order": r.sort_order,
            "active": r.active,
        }
        for r in rows
    ]


@router.put("/vocabulary")
def update_vocabulary(
    payload: VocabularyUpdate,
    ctx: AuthContext = Depends(require_role("admin")),
    db: Session = Depends(get_db),
):
    for item in payload.items:
        existing = db.scalar(
            select(Vocabulary).where(
                Vocabulary.org_id == ctx.org_id,
                Vocabulary.department_kind == item.department_kind,
                Vocabulary.field == "data_set",
                Vocabulary.value == item.value,
            )
        )
        if existing:
            existing.label = item.label
            existing.sort_order = item.sort_order
            existing.active = item.active
        else:
            db.add(
                Vocabulary(
                    id=generate_id(),
                    org_id=ctx.org_id,
                    department_kind=item.department_kind,
                    field="data_set",
                    value=item.value,
                    label=item.label,
                    sort_order=item.sort_order,
                    active=item.active,
                )
            )
    write_audit_log(
        db,
        org_id=ctx.org_id,
        user_id=ctx.user_id,
        action="vocabulary_update",
        resource_type="vocabulary",
        metadata={"count": len(payload.items)},
    )
    db.commit()
    return list_vocabulary(None, ctx, db)
