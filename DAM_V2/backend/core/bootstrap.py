from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.core.nomenclature import DEFAULT_TEMPLATE, slugify_segment
from backend.core.ulid import generate_id
from backend.models import FileEntry, NomenclatureRule, Vertical, Vocabulary


DEFAULT_VOCABULARY: dict[str, list[tuple[str, str]]] = {
    "client_facing": [
        ("Brief", "Brief"),
        ("Strategy", "Strategy"),
        ("Creative", "Creative"),
        ("Work", "Work"),
        ("Reports", "Reports"),
        ("Reference", "Reference"),
    ],
    "hr": [
        ("Hiring", "Hiring"),
        ("Policies", "Policies"),
        ("Performance", "Performance"),
        ("Onboarding", "Onboarding"),
    ],
    "finance": [
        ("Invoices", "Invoices"),
        ("Reports", "Reports"),
        ("Budgets", "Budgets"),
    ],
    "bd": [
        ("Proposals", "Proposals"),
        ("Pitches", "Pitches"),
        ("Contracts", "Contracts"),
    ],
}

DEFAULT_VERTICALS: list[tuple[str, str]] = [
    ("Real Estate", "client_facing"),
    ("B2B", "client_facing"),
    ("B2C", "client_facing"),
]


def seed_org_defaults(db: Session, org_id: str, actor_user_id: str | None = None) -> None:
    """Seed default verticals, vocabulary data sets, and default nomenclature rule on org activation."""
    # 1. Seed vocabulary
    for dept_kind, items in DEFAULT_VOCABULARY.items():
        for idx, (val, label) in enumerate(items):
            exists = db.scalar(
                select(Vocabulary).where(
                    Vocabulary.org_id == org_id,
                    Vocabulary.department_kind == dept_kind,
                    Vocabulary.field == "data_set",
                    Vocabulary.value == val,
                )
            )
            if not exists:
                db.add(
                    Vocabulary(
                        id=generate_id(),
                        org_id=org_id,
                        department_kind=dept_kind,
                        field="data_set",
                        value=val,
                        label=label,
                        sort_order=idx,
                        active=True,
                    )
                )

    # 2. Seed default nomenclature rule (org-wide fallback)
    rule_exists = db.scalar(
        select(NomenclatureRule).where(
            NomenclatureRule.org_id == org_id,
            NomenclatureRule.vertical_id.is_(None),
        )
    )
    if not rule_exists:
        db.add(
            NomenclatureRule(
                id=generate_id(),
                org_id=org_id,
                vertical_id=None,
                template=DEFAULT_TEMPLATE,
                max_description_len=40,
            )
        )

    # 3. Seed default verticals + matching top-level folder entries
    for v_name, v_kind in DEFAULT_VERTICALS:
        v_slug = slugify_segment(v_name, keep_case=False)
        existing_v = db.scalar(
            select(Vertical).where(Vertical.org_id == org_id, Vertical.slug == v_slug)
        )
        if not existing_v:
            v_id = generate_id()
            folder_id = generate_id()
            db.add(
                Vertical(
                    id=v_id,
                    org_id=org_id,
                    name=v_name,
                    slug=v_slug,
                    kind=v_kind,
                    folder_id=folder_id,
                )
            )
            db.flush()
            db.add(
                FileEntry(
                    id=folder_id,
                    org_id=org_id,
                    parent_id="root",
                    type="folder",
                    name=v_name,
                    vertical_id=v_id,
                    author_id=actor_user_id,
                    custodian_id=actor_user_id,
                )
            )
