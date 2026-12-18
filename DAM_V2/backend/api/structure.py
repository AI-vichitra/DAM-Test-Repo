from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.core.audit import write_audit_log
from backend.core.auth import AuthContext, require_auth, require_role
from backend.core.nomenclature import build_file_name, slugify_segment
from backend.core.permission import resolve_user_scope
from backend.core.ulid import generate_id
from backend.database import get_db
from backend.models import (
    ClientGroup,
    Company,
    FileEntry,
    Group,
    GroupMember,
    NomenclatureRule,
    Project,
    User,
    Vertical,
    Vocabulary,
)
from backend.schemas.common import (
    ClientGroupCreate,
    CompanyCreate,
    CompanyUpdate,
    GroupCreate,
    GroupMemberAdd,
    ProjectCreate,
    ProjectUpdate,
    VerticalCreate,
)

router = APIRouter(prefix="/api", tags=["structure"])


def _seed_dataset_subfolders(
    db: Session,
    *,
    org_id: str,
    parent_folder_id: str,
    vertical_id: str,
    company_id: str,
    project_id: str | None,
    department_kind: str,
    actor_user_id: str,
) -> None:
    vocab_rows = db.scalars(
        select(Vocabulary)
        .where(
            Vocabulary.org_id == org_id,
            Vocabulary.department_kind == department_kind,
            Vocabulary.field == "data_set",
            Vocabulary.active.is_(True),
        )
        .order_by(Vocabulary.sort_order.asc())
    ).all()
    if not vocab_rows and department_kind != "client_facing":
        vocab_rows = db.scalars(
            select(Vocabulary)
            .where(
                Vocabulary.org_id == org_id,
                Vocabulary.department_kind == "client_facing",
                Vocabulary.field == "data_set",
                Vocabulary.active.is_(True),
            )
            .order_by(Vocabulary.sort_order.asc())
        ).all()

    for v in vocab_rows:
        db.add(
            FileEntry(
                id=generate_id(),
                org_id=org_id,
                parent_id=parent_folder_id,
                type="folder",
                name=v.label,
                vertical_id=vertical_id,
                company_id=company_id,
                project_id=project_id,
                data_set=v.value,
                author_id=actor_user_id,
                custodian_id=actor_user_id,
            )
        )


def _refresh_generated_filenames(
    db: Session,
    *,
    org_id: str,
    company: Company,
    project: Project | None = None,
) -> int:
    """When a company or project is renamed, update generated filenames automatically without re-uploading."""
    stmt = select(FileEntry).where(
        FileEntry.org_id == org_id,
        FileEntry.type == "file",
        FileEntry.company_id == company.id,
    )
    if project is not None:
        stmt = stmt.where(FileEntry.project_id == project.id)

    files = db.scalars(stmt).all()
    rule = db.scalar(
        select(NomenclatureRule).where(
            NomenclatureRule.org_id == org_id,
            NomenclatureRule.vertical_id == company.vertical_id,
        )
    ) or db.scalar(
        select(NomenclatureRule).where(
            NomenclatureRule.org_id == org_id,
            NomenclatureRule.vertical_id.is_(None),
        )
    )
    tpl = rule.template if rule else None
    max_len = rule.max_description_len if rule else 40

    project_cache: dict[str, str] = {}
    if project is not None:
        project_cache[project.id] = project.name

    updated = 0
    for f in files:
        if not f.data_set or not f.description:
            continue
        proj_name = None
        if f.project_id:
            if f.project_id not in project_cache:
                p_obj = db.get(Project, f.project_id)
                project_cache[f.project_id] = p_obj.name if p_obj else ""
            proj_name = project_cache[f.project_id] or None

        f.name = build_file_name(
            company_name=company.name,
            project_name=proj_name,
            data_set=f.data_set,
            description=f.description,
            version=f.version,
            original_filename=f.name,
            template=tpl,
            max_description_len=max_len,
        )
        updated += 1
    return updated


# ── Verticals ──────────────────────────────────────────────────────────────────
@router.get("/verticals")
def list_verticals(ctx: AuthContext = Depends(require_auth), db: Session = Depends(get_db)):
    scope = resolve_user_scope(db, ctx.org_id, ctx.user_id, ctx.role)
    rows = db.scalars(select(Vertical).where(Vertical.org_id == ctx.org_id).order_by(Vertical.name.asc())).all()
    return [
        {"id": v.id, "name": v.name, "slug": v.slug, "kind": v.kind, "folder_id": v.folder_id}
        for v in rows
        if scope.is_org_admin or v.id in scope.accessible_vertical_ids
    ]


@router.post("/verticals", status_code=status.HTTP_201_CREATED)
def create_vertical(
    payload: VerticalCreate,
    ctx: AuthContext = Depends(require_role("admin")),
    db: Session = Depends(get_db),
):
    slug = slugify_segment(payload.name, keep_case=False)
    exists = db.scalar(select(Vertical).where(Vertical.org_id == ctx.org_id, Vertical.slug == slug))
    if exists:
        raise HTTPException(status_code=409, detail="Vertical already exists")

    v_id = generate_id()
    folder_id = generate_id()
    v = Vertical(id=v_id, org_id=ctx.org_id, name=payload.name.strip(), slug=slug, kind=payload.kind, folder_id=folder_id)
    db.add(v)
    db.flush()
    db.add(
        FileEntry(
            id=folder_id,
            org_id=ctx.org_id,
            parent_id="root",
            type="folder",
            name=v.name,
            vertical_id=v_id,
            author_id=ctx.user_id,
            custodian_id=ctx.user_id,
        )
    )
    write_audit_log(
        db,
        org_id=ctx.org_id,
        user_id=ctx.user_id,
        action="vertical_create",
        resource_type="vertical",
        resource_id=v_id,
        resource_name=v.name,
    )
    db.commit()
    return {"id": v.id, "name": v.name, "slug": v.slug, "kind": v.kind, "folder_id": v.folder_id}


@router.delete("/verticals/{vertical_id}")
def delete_vertical(
    vertical_id: str,
    ctx: AuthContext = Depends(require_role("admin")),
    db: Session = Depends(get_db),
):
    v = db.scalar(select(Vertical).where(Vertical.id == vertical_id, Vertical.org_id == ctx.org_id))
    if not v:
        raise HTTPException(status_code=404, detail="Vertical not found")
    has_companies = db.scalar(select(Company.id).where(Company.vertical_id == vertical_id, Company.org_id == ctx.org_id))
    if has_companies:
        raise HTTPException(status_code=409, detail="Cannot delete vertical that still contains companies")
    if v.folder_id:
        folder = db.scalar(select(FileEntry).where(FileEntry.id == v.folder_id, FileEntry.org_id == ctx.org_id))
        if folder:
            db.delete(folder)
    db.delete(v)
    write_audit_log(
        db,
        org_id=ctx.org_id,
        user_id=ctx.user_id,
        action="vertical_delete",
        resource_type="vertical",
        resource_id=vertical_id,
        resource_name=v.name,
    )
    db.commit()
    return {"deleted": True}


# ── Client Groups ──────────────────────────────────────────────────────────────
@router.get("/client-groups")
def list_client_groups(ctx: AuthContext = Depends(require_auth), db: Session = Depends(get_db)):
    rows = db.scalars(select(ClientGroup).where(ClientGroup.org_id == ctx.org_id).order_by(ClientGroup.name.asc())).all()
    scope = resolve_user_scope(db, ctx.org_id, ctx.user_id, ctx.role)
    if not scope.is_org_admin:
        visible_ids = set(db.scalars(select(Company.client_group_id).where(
            Company.org_id == ctx.org_id,
            Company.id.in_(scope.accessible_company_ids),
            Company.client_group_id.is_not(None),
        )).all())
        rows = [group for group in rows if group.id in visible_ids]
    return [{"id": g.id, "name": g.name, "slug": g.slug} for g in rows]


@router.post("/client-groups", status_code=status.HTTP_201_CREATED)
def create_client_group(
    payload: ClientGroupCreate,
    ctx: AuthContext = Depends(require_role("admin")),
    db: Session = Depends(get_db),
):
    slug = slugify_segment(payload.name, keep_case=False)
    exists = db.scalar(select(ClientGroup).where(ClientGroup.org_id == ctx.org_id, ClientGroup.slug == slug))
    if exists:
        raise HTTPException(status_code=409, detail="Client group already exists")
    cg = ClientGroup(id=generate_id(), org_id=ctx.org_id, name=payload.name.strip(), slug=slug)
    db.add(cg)
    db.commit()
    return {"id": cg.id, "name": cg.name, "slug": cg.slug}


# ── Companies ──────────────────────────────────────────────────────────────────
@router.get("/companies")
def list_companies(
    vertical_id: str | None = None,
    ctx: AuthContext = Depends(require_auth),
    db: Session = Depends(get_db),
):
    scope = resolve_user_scope(db, ctx.org_id, ctx.user_id, ctx.role)
    stmt = select(Company).where(Company.org_id == ctx.org_id)
    if vertical_id:
        stmt = stmt.where(Company.vertical_id == vertical_id)
    rows = db.scalars(stmt.order_by(Company.name.asc())).all()
    return [
        {
            "id": c.id,
            "vertical_id": c.vertical_id,
            "client_group_id": c.client_group_id,
            "name": c.name,
            "slug": c.slug,
            "status": c.status,
            "folder_id": c.folder_id,
        }
        for c in rows
        if scope.is_org_admin or c.id in scope.accessible_company_ids
    ]


@router.post("/companies", status_code=status.HTTP_201_CREATED)
def create_company(
    payload: CompanyCreate,
    ctx: AuthContext = Depends(require_role("admin")),
    db: Session = Depends(get_db),
):
    v = db.scalar(select(Vertical).where(Vertical.id == payload.vertical_id, Vertical.org_id == ctx.org_id))
    if not v:
        raise HTTPException(status_code=404, detail="Vertical not found")

    slug = slugify_segment(payload.name, keep_case=False)
    exists = db.scalar(
        select(Company).where(
            Company.org_id == ctx.org_id,
            Company.vertical_id == v.id,
            Company.slug == slug,
        )
    )
    if exists:
        raise HTTPException(status_code=409, detail="Company already exists in this vertical")

    comp_id = generate_id()
    folder_id = generate_id()
    comp = Company(
        id=comp_id,
        org_id=ctx.org_id,
        vertical_id=v.id,
        client_group_id=payload.client_group_id,
        name=payload.name.strip(),
        slug=slug,
        contract_ref=payload.contract_ref,
        start_date=payload.start_date,
        end_date=payload.end_date,
        folder_id=folder_id,
    )
    db.add(comp)
    db.flush()
    db.add(
        FileEntry(
            id=folder_id,
            org_id=ctx.org_id,
            parent_id=v.folder_id or "root",
            type="folder",
            name=comp.name,
            vertical_id=v.id,
            company_id=comp_id,
            author_id=ctx.user_id,
            custodian_id=ctx.user_id,
        )
    )
    # Auto-scaffold standard data-set sub-folders at company level (for files without project)
    _seed_dataset_subfolders(
        db,
        org_id=ctx.org_id,
        parent_folder_id=folder_id,
        vertical_id=v.id,
        company_id=comp_id,
        project_id=None,
        department_kind=v.kind,
        actor_user_id=ctx.user_id,
    )
    write_audit_log(
        db,
        org_id=ctx.org_id,
        user_id=ctx.user_id,
        action="company_create",
        resource_type="company",
        resource_id=comp_id,
        resource_name=comp.name,
    )
    db.commit()
    return {
        "id": comp.id,
        "vertical_id": comp.vertical_id,
        "name": comp.name,
        "slug": comp.slug,
        "status": comp.status,
        "folder_id": comp.folder_id,
    }


@router.patch("/companies/{company_id}")
def update_company(
    company_id: str,
    payload: CompanyUpdate,
    ctx: AuthContext = Depends(require_role("admin")),
    db: Session = Depends(get_db),
):
    comp = db.scalar(select(Company).where(Company.id == company_id, Company.org_id == ctx.org_id))
    if not comp:
        raise HTTPException(status_code=404, detail="Company not found")

    renamed = False
    if payload.name and payload.name.strip() != comp.name:
        comp.name = payload.name.strip()
        comp.slug = slugify_segment(comp.name, keep_case=False)
        if comp.folder_id:
            folder = db.get(FileEntry, comp.folder_id)
            if folder:
                folder.name = comp.name
        renamed = True

    if payload.status is not None:
        comp.status = payload.status
    if payload.client_group_id is not None:
        comp.client_group_id = payload.client_group_id
    if payload.account_owner_id is not None:
        comp.account_owner_id = payload.account_owner_id
    if payload.contract_ref is not None:
        comp.contract_ref = payload.contract_ref
    if payload.start_date is not None:
        comp.start_date = payload.start_date
    if payload.end_date is not None:
        comp.end_date = payload.end_date

    files_renamed = _refresh_generated_filenames(db, org_id=ctx.org_id, company=comp) if renamed else 0
    write_audit_log(
        db,
        org_id=ctx.org_id,
        user_id=ctx.user_id,
        action="company_update",
        resource_type="company",
        resource_id=comp.id,
        resource_name=comp.name,
        metadata={"files_renamed": files_renamed},
    )
    db.commit()
    return {"id": comp.id, "name": comp.name, "status": comp.status, "files_renamed": files_renamed}


# ── Projects ───────────────────────────────────────────────────────────────────
@router.get("/projects")
def list_projects(
    company_id: str | None = None,
    ctx: AuthContext = Depends(require_auth),
    db: Session = Depends(get_db),
):
    scope = resolve_user_scope(db, ctx.org_id, ctx.user_id, ctx.role)
    stmt = select(Project).where(Project.org_id == ctx.org_id)
    if company_id:
        stmt = stmt.where(Project.company_id == company_id)
    rows = db.scalars(stmt.order_by(Project.name.asc())).all()
    return [
        {
            "id": p.id,
            "company_id": p.company_id,
            "name": p.name,
            "slug": p.slug,
            "restricted": p.restricted,
            "status": p.status,
            "folder_id": p.folder_id,
        }
        for p in rows
        if scope.is_org_admin or p.id in scope.accessible_project_ids
    ]


@router.post("/projects", status_code=status.HTTP_201_CREATED)
def create_project(
    payload: ProjectCreate,
    ctx: AuthContext = Depends(require_role("admin")),
    db: Session = Depends(get_db),
):
    comp = db.scalar(select(Company).where(Company.id == payload.company_id, Company.org_id == ctx.org_id))
    if not comp:
        raise HTTPException(status_code=404, detail="Company not found")
    v = db.get(Vertical, comp.vertical_id)

    slug = slugify_segment(payload.name, keep_case=False)
    exists = db.scalar(
        select(Project).where(Project.org_id == ctx.org_id, Project.company_id == comp.id, Project.slug == slug)
    )
    if exists:
        raise HTTPException(status_code=409, detail="Project already exists under this company")

    proj_id = generate_id()
    folder_id = generate_id()
    proj = Project(
        id=proj_id,
        org_id=ctx.org_id,
        company_id=comp.id,
        name=payload.name.strip(),
        slug=slug,
        restricted=payload.restricted,
        start_date=payload.start_date,
        end_date=payload.end_date,
        folder_id=folder_id,
    )
    db.add(proj)
    db.flush()
    db.add(
        FileEntry(
            id=folder_id,
            org_id=ctx.org_id,
            parent_id=comp.folder_id or "root",
            type="folder",
            name=proj.name,
            vertical_id=comp.vertical_id,
            company_id=comp.id,
            project_id=proj_id,
            author_id=ctx.user_id,
            custodian_id=ctx.user_id,
        )
    )
    _seed_dataset_subfolders(
        db,
        org_id=ctx.org_id,
        parent_folder_id=folder_id,
        vertical_id=comp.vertical_id,
        company_id=comp.id,
        project_id=proj_id,
        department_kind=v.kind if v else "client_facing",
        actor_user_id=ctx.user_id,
    )
    write_audit_log(
        db,
        org_id=ctx.org_id,
        user_id=ctx.user_id,
        action="project_create",
        resource_type="project",
        resource_id=proj_id,
        resource_name=proj.name,
        metadata={"restricted": proj.restricted},
    )
    db.commit()
    return {
        "id": proj.id,
        "company_id": proj.company_id,
        "name": proj.name,
        "slug": proj.slug,
        "restricted": proj.restricted,
        "folder_id": proj.folder_id,
    }


@router.patch("/projects/{project_id}")
def update_project(
    project_id: str,
    payload: ProjectUpdate,
    ctx: AuthContext = Depends(require_role("admin")),
    db: Session = Depends(get_db),
):
    proj = db.scalar(select(Project).where(Project.id == project_id, Project.org_id == ctx.org_id))
    if not proj:
        raise HTTPException(status_code=404, detail="Project not found")
    comp = db.get(Company, proj.company_id)

    renamed = False
    if payload.name and payload.name.strip() != proj.name:
        proj.name = payload.name.strip()
        proj.slug = slugify_segment(proj.name, keep_case=False)
        if proj.folder_id:
            folder = db.get(FileEntry, proj.folder_id)
            if folder:
                folder.name = proj.name
        renamed = True

    if payload.restricted is not None:
        proj.restricted = payload.restricted
    if payload.status is not None:
        proj.status = payload.status
    if payload.start_date is not None:
        proj.start_date = payload.start_date
    if payload.end_date is not None:
        proj.end_date = payload.end_date

    files_renamed = (
        _refresh_generated_filenames(db, org_id=ctx.org_id, company=comp, project=proj)
        if (renamed and comp)
        else 0
    )
    write_audit_log(
        db,
        org_id=ctx.org_id,
        user_id=ctx.user_id,
        action="project_update",
        resource_type="project",
        resource_id=proj.id,
        resource_name=proj.name,
        metadata={"restricted": proj.restricted, "files_renamed": files_renamed},
    )
    db.commit()
    return {
        "id": proj.id,
        "name": proj.name,
        "restricted": proj.restricted,
        "status": proj.status,
        "files_renamed": files_renamed,
    }


# ── User Groups ────────────────────────────────────────────────────────────────
@router.get("/groups")
def list_groups(ctx: AuthContext = Depends(require_auth), db: Session = Depends(get_db)):
    groups = db.scalars(select(Group).where(Group.org_id == ctx.org_id).order_by(Group.name.asc())).all()
    result = []
    for g in groups:
        member_ids = db.scalars(select(GroupMember.user_id).where(GroupMember.group_id == g.id)).all()
        result.append(
            {
                "id": g.id,
                "name": g.name,
                "description": g.description,
                "member_ids": list(member_ids),
            }
        )
    return result


@router.post("/groups", status_code=status.HTTP_201_CREATED)
def create_group(
    payload: GroupCreate,
    ctx: AuthContext = Depends(require_role("dept_head")),
    db: Session = Depends(get_db),
):
    exists = db.scalar(select(Group).where(Group.org_id == ctx.org_id, Group.name == payload.name.strip()))
    if exists:
        raise HTTPException(status_code=409, detail="Group already exists")
    g = Group(
        id=generate_id(),
        org_id=ctx.org_id,
        name=payload.name.strip(),
        description=payload.description.strip(),
        created_by=ctx.user_id,
    )
    db.add(g)
    write_audit_log(
        db,
        org_id=ctx.org_id,
        user_id=ctx.user_id,
        action="group_create",
        resource_type="group",
        resource_id=g.id,
        resource_name=g.name,
    )
    db.commit()
    return {"id": g.id, "name": g.name, "description": g.description, "member_ids": []}


@router.post("/groups/{group_id}/members")
def add_group_member(
    group_id: str,
    payload: GroupMemberAdd,
    ctx: AuthContext = Depends(require_role("dept_head")),
    db: Session = Depends(get_db),
):
    g = db.scalar(select(Group).where(Group.id == group_id, Group.org_id == ctx.org_id))
    if not g:
        raise HTTPException(status_code=404, detail="Group not found")
    user = db.get(User, payload.user_id)
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    exists = db.scalar(
        select(GroupMember).where(GroupMember.group_id == group_id, GroupMember.user_id == payload.user_id)
    )
    if not exists:
        db.add(
            GroupMember(
                id=generate_id(),
                org_id=ctx.org_id,
                group_id=group_id,
                user_id=payload.user_id,
                added_by=ctx.user_id,
            )
        )
        write_audit_log(
            db,
            org_id=ctx.org_id,
            user_id=ctx.user_id,
            action="group_member_add",
            resource_type="group",
            resource_id=group_id,
            resource_name=g.name,
            metadata={"target_user_id": payload.user_id},
        )
        db.commit()
    return {"added": True}


@router.delete("/groups/{group_id}/members/{user_id}")
def remove_group_member(
    group_id: str,
    user_id: str,
    ctx: AuthContext = Depends(require_role("dept_head")),
    db: Session = Depends(get_db),
):
    gm = db.scalar(
        select(GroupMember).where(
            GroupMember.org_id == ctx.org_id,
            GroupMember.group_id == group_id,
            GroupMember.user_id == user_id,
        )
    )
    if not gm:
        raise HTTPException(status_code=404, detail="Group membership not found")
    db.delete(gm)
    write_audit_log(
        db,
        org_id=ctx.org_id,
        user_id=ctx.user_id,
        action="group_member_remove",
        resource_type="group",
        resource_id=group_id,
        metadata={"target_user_id": user_id},
    )
    db.commit()
    return {"removed": True}
