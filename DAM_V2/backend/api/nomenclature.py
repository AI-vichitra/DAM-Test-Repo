from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.core.audit import write_audit_log
from backend.core.auth import AuthContext, require_auth, require_role
from backend.core.nomenclature import DEFAULT_TEMPLATE, build_file_name, validate_file_name
from backend.core.ulid import generate_id
from backend.database import get_db
from backend.models import Company, NomenclatureRule, Project
from backend.schemas.common import NomenclatureUpdate, NomenclatureValidateRequest

router = APIRouter(prefix="/api/nomenclature", tags=["nomenclature"])


def get_effective_rule(db: Session, org_id: str, vertical_id: str | None) -> tuple[str, int]:
    rule = None
    if vertical_id:
        rule = db.scalar(
            select(NomenclatureRule).where(
                NomenclatureRule.org_id == org_id,
                NomenclatureRule.vertical_id == vertical_id,
            )
        )
    if not rule:
        rule = db.scalar(
            select(NomenclatureRule).where(
                NomenclatureRule.org_id == org_id,
                NomenclatureRule.vertical_id.is_(None),
            )
        )
    return (
        rule.template if rule else DEFAULT_TEMPLATE,
        rule.max_description_len if rule else 40,
    )


@router.get("")
def list_nomenclature_rules(
    ctx: AuthContext = Depends(require_auth),
    db: Session = Depends(get_db),
):
    rows = db.scalars(select(NomenclatureRule).where(NomenclatureRule.org_id == ctx.org_id)).all()
    return [
        {
            "id": r.id,
            "vertical_id": r.vertical_id,
            "template": r.template,
            "max_description_len": r.max_description_len,
            "updated_at": r.updated_at,
        }
        for r in rows
    ]


@router.put("/{target}")
def update_nomenclature_rule(
    target: str,
    payload: NomenclatureUpdate,
    ctx: AuthContext = Depends(require_role("admin")),
    db: Session = Depends(get_db),
):
    vertical_id = None if target == "default" else target
    rule = db.scalar(
        select(NomenclatureRule).where(
            NomenclatureRule.org_id == ctx.org_id,
            NomenclatureRule.vertical_id == vertical_id
            if vertical_id
            else NomenclatureRule.vertical_id.is_(None),
        )
    )
    if not rule:
        rule = NomenclatureRule(
            id=generate_id(),
            org_id=ctx.org_id,
            vertical_id=vertical_id,
            template=payload.template,
            max_description_len=payload.max_description_len,
        )
        db.add(rule)
    else:
        rule.template = payload.template
        rule.max_description_len = payload.max_description_len

    write_audit_log(
        db,
        org_id=ctx.org_id,
        user_id=ctx.user_id,
        action="nomenclature_update",
        resource_type="nomenclature",
        resource_id=rule.id,
        metadata={"vertical_id": vertical_id, "template": payload.template},
    )
    db.commit()
    return {
        "id": rule.id,
        "vertical_id": rule.vertical_id,
        "template": rule.template,
        "max_description_len": rule.max_description_len,
    }


@router.post("/validate")
def validate_filename_endpoint(
    payload: NomenclatureValidateRequest,
    ctx: AuthContext = Depends(require_auth),
    db: Session = Depends(get_db),
):
    comp = db.scalar(select(Company).where(Company.id == payload.company_id, Company.org_id == ctx.org_id))
    if not comp:
        raise HTTPException(status_code=404, detail="Company not found")
    proj = (
        db.scalar(select(Project).where(Project.id == payload.project_id, Project.org_id == ctx.org_id))
        if payload.project_id
        else None
    )
    tpl, max_len = get_effective_rule(db, ctx.org_id, comp.vertical_id)
    valid, errors = validate_file_name(
        payload.filename,
        company_name=comp.name,
        project_name=proj.name if proj else None,
        data_set=payload.data_set,
        version=payload.version,
        template=tpl,
        max_description_len=max_len,
    )
    raw_stem = payload.filename.rsplit(".", 1)[0] if "." in payload.filename else payload.filename
    suggested = build_file_name(
        company_name=comp.name,
        project_name=proj.name if proj else None,
        data_set=payload.data_set,
        description=raw_stem,
        version=payload.version,
        original_filename=payload.filename,
        template=tpl,
        max_description_len=max_len,
    )
    return {"valid": valid, "errors": errors, "suggested_name": suggested}


@router.get("/preview")
def preview_filename(
    company_id: str,
    data_set: str,
    description: str,
    original_filename: str,
    project_id: str | None = None,
    version: int = 1,
    ctx: AuthContext = Depends(require_auth),
    db: Session = Depends(get_db),
):
    comp = db.scalar(select(Company).where(Company.id == company_id, Company.org_id == ctx.org_id))
    if not comp:
        raise HTTPException(status_code=404, detail="Company not found")
    proj = (
        db.scalar(select(Project).where(Project.id == project_id, Project.org_id == ctx.org_id))
        if project_id
        else None
    )
    tpl, max_len = get_effective_rule(db, ctx.org_id, comp.vertical_id)
    built = build_file_name(
        company_name=comp.name,
        project_name=proj.name if proj else None,
        data_set=data_set,
        description=description,
        version=version,
        original_filename=original_filename,
        template=tpl,
        max_description_len=max_len,
    )
    return {"filename": built}
