from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Iterable

from sqlalchemy import ColumnElement, and_, false, or_, select, true
from sqlalchemy.orm import Session

from backend.core.auth import AuthContext, get_role_level
from backend.models import (
    AccessGrant,
    Company,
    FileEntry,
    GroupMember,
    InternalShare,
    Project,
    Vertical,
)


ROLE_CAPABILITIES: dict[str, set[str]] = {
    "view": {"intern", "team_member", "team_lead", "dept_head", "admin"},
    "preview": {"intern", "team_member", "team_lead", "dept_head", "admin"},
    "download": {"intern", "team_member", "team_lead", "dept_head", "admin"},
    "favourite": {"intern", "team_member", "team_lead", "dept_head", "admin"},
    "collection": {"intern", "team_member", "team_lead", "dept_head", "admin"},
    "request_access": {"intern", "team_member", "team_lead", "dept_head", "admin"},
    "upload": {"team_member", "team_lead", "dept_head", "admin"},
    "comment": {"team_member", "team_lead", "dept_head", "admin"},
    "request_folder": {"team_member", "team_lead", "dept_head", "admin"},
    "share_internal": {"team_member", "team_lead", "dept_head", "admin"},
    "create_folder": {"team_lead", "dept_head", "admin"},
    "rename": {"team_lead", "dept_head", "admin"},
    "move": {"team_lead", "dept_head", "admin"},
    "copy": {"team_lead", "dept_head", "admin"},
    "delete": {"team_lead", "dept_head", "admin"},
    "restore": {"team_lead", "dept_head", "admin"},
    "edit_metadata": {"team_lead", "dept_head", "admin"},
    "grant_access": {"dept_head", "admin"},
    "approve_request": {"dept_head", "admin"},
    "handover": {"dept_head", "admin"},
    "manage_structure": {"admin"},
    "manage_users": {"admin"},
    "manage_nomenclature": {"admin"},
    "manage_vocabulary": {"admin"},
    "view_audit": {"admin"},
    "purge_trash": {"admin"},
}


@dataclass
class UserScope:
    org_id: str
    user_id: str
    role: str
    is_org_admin: bool = False
    group_ids: set[str] = field(default_factory=set)
    # Unconditional vertical/company/project access (None = all data_sets, set = restricted to those data_sets)
    vertical_grants: dict[str, set[str] | None] = field(default_factory=dict)
    company_grants: dict[str, set[str] | None] = field(default_factory=dict)
    project_grants: dict[str, set[str] | None] = field(default_factory=dict)
    # Materialized sets for fast scope checks and SQL compilation
    accessible_vertical_ids: set[str] = field(default_factory=set)
    accessible_company_ids: set[str] = field(default_factory=set)
    accessible_project_ids: set[str] = field(default_factory=set)
    restricted_project_ids: set[str] = field(default_factory=set)
    # Direct file/folder IDs shared internally
    shared_file_ids: set[str] = field(default_factory=set)
    shared_folder_ids: set[str] = field(default_factory=set)

    def _merge_dataset_rule(
        self, target: dict[str, set[str] | None], key: str, data_sets: Iterable[str] | None
    ) -> None:
        if key not in target:
            target[key] = None if data_sets is None else set(data_sets)
            return
        existing = target[key]
        if existing is None or data_sets is None:
            # Allow-only union: None means all data sets
            target[key] = None
        else:
            existing.update(data_sets)

    def allowed_datasets_for_project(
        self,
        vertical_id: str | None,
        company_id: str | None,
        project_id: str | None,
        is_restricted: bool,
    ) -> tuple[bool, set[str] | None]:
        """Returns (has_any_access, allowed_data_sets_or_None_for_all)."""
        if self.is_org_admin:
            return True, None

        candidates: list[set[str] | None] = []
        if project_id and project_id in self.project_grants:
            candidates.append(self.project_grants[project_id])

        if not is_restricted:
            if company_id and company_id in self.company_grants:
                candidates.append(self.company_grants[company_id])
            if vertical_id and vertical_id in self.vertical_grants:
                candidates.append(self.vertical_grants[vertical_id])

        if not candidates:
            return False, set()

        merged: set[str] | None = set()
        for c in candidates:
            if c is None:
                return True, None
            if merged is not None:
                merged.update(c)
        return True, merged


def _ensure_utc(dt: datetime | None) -> datetime | None:
    if dt is None:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt


def resolve_user_scope(db: Session, org_id: str, user_id: str, role: str) -> UserScope:
    """Resolve effective scope for a user in an org from active AccessGrants + GroupMembers + InternalShares."""
    now = datetime.now(timezone.utc)
    scope = UserScope(org_id=org_id, user_id=user_id, role=role, is_org_admin=(role == "admin"))

    # Restricted projects in this org (needed for both admin metadata and non-admin blocking)
    all_projects = db.scalars(select(Project).where(Project.org_id == org_id)).all()
    all_companies = db.scalars(select(Company).where(Company.org_id == org_id)).all()
    all_verticals = db.scalars(select(Vertical).where(Vertical.org_id == org_id)).all()

    company_by_id = {c.id: c for c in all_companies}
    project_by_id = {p.id: p for p in all_projects}
    scope.restricted_project_ids = {p.id for p in all_projects if p.restricted}

    if scope.is_org_admin:
        scope.accessible_vertical_ids = {v.id for v in all_verticals}
        scope.accessible_company_ids = {c.id for c in all_companies}
        scope.accessible_project_ids = {p.id for p in all_projects}
        return scope

    # Group memberships
    group_rows = db.scalars(
        select(GroupMember.group_id).where(
            GroupMember.org_id == org_id,
            GroupMember.user_id == user_id,
        )
    ).all()
    scope.group_ids = set(group_rows)

    principal_filters = [
        and_(AccessGrant.principal_type == "user", AccessGrant.principal_id == user_id),
    ]
    if scope.group_ids:
        principal_filters.append(
            and_(AccessGrant.principal_type == "group", AccessGrant.principal_id.in_(scope.group_ids))
        )

    grants = db.scalars(
        select(AccessGrant).where(
            AccessGrant.org_id == org_id,
            AccessGrant.revoked_at.is_(None),
            or_(*principal_filters),
        )
    ).all()

    for g in grants:
        exp = _ensure_utc(g.expires_at)
        if exp is not None and exp <= now:
            continue
        ds = g.data_sets  # None or list[str]
        if g.scope_type == "vertical":
            scope._merge_dataset_rule(scope.vertical_grants, g.scope_id, ds)
        elif g.scope_type == "company":
            scope._merge_dataset_rule(scope.company_grants, g.scope_id, ds)
        elif g.scope_type in ("project", "data_set"):
            scope._merge_dataset_rule(scope.project_grants, g.scope_id, ds)

    # Materialize downward inheritance (excluding restricted projects unless explicitly granted)
    scope.accessible_vertical_ids.update(scope.vertical_grants.keys())
    for c in all_companies:
        if c.id in scope.company_grants or c.vertical_id in scope.vertical_grants:
            scope.accessible_company_ids.add(c.id)
            scope.accessible_vertical_ids.add(c.vertical_id)

    for p in all_projects:
        comp = company_by_id.get(p.company_id)
        v_id = comp.vertical_id if comp else None
        has_access, _ = scope.allowed_datasets_for_project(v_id, p.company_id, p.id, p.restricted)
        if has_access:
            scope.accessible_project_ids.add(p.id)
            scope.accessible_company_ids.add(p.company_id)
            if v_id:
                scope.accessible_vertical_ids.add(v_id)

    # Also resolve direct InternalShares (files / folders)
    share_principal_filters = [
        and_(InternalShare.target_type == "user", InternalShare.target_id == user_id),
    ]
    if scope.group_ids:
        share_principal_filters.append(
            and_(InternalShare.target_type == "group", InternalShare.target_id.in_(scope.group_ids))
        )
    shares = db.scalars(
        select(InternalShare).where(
            InternalShare.org_id == org_id,
            InternalShare.revoked_at.is_(None),
            or_(*share_principal_filters),
        )
    ).all()
    for s in shares:
        exp = _ensure_utc(s.expires_at)
        if exp is not None and exp <= now:
            continue
        if s.resource_type == "file":
            scope.shared_file_ids.add(s.resource_id)
        elif s.resource_type == "folder":
            scope.shared_folder_ids.add(s.resource_id)

    if scope.shared_folder_ids:
        folder_rows = db.execute(
            select(FileEntry.id, FileEntry.parent_id).where(
                FileEntry.org_id == org_id, FileEntry.type == "folder", FileEntry.deleted_at.is_(None)
            )
        ).all()
        children: dict[str, list[str]] = {}
        for folder_id, parent_id in folder_rows:
            if parent_id:
                children.setdefault(parent_id, []).append(folder_id)
        pending = list(scope.shared_folder_ids)
        while pending:
            child_ids = children.get(pending.pop(), [])
            new_ids = set(child_ids) - scope.shared_folder_ids
            scope.shared_folder_ids.update(new_ids)
            pending.extend(new_ids)

    return scope


def is_file_in_scope(scope: UserScope, entry: FileEntry) -> bool:
    """Exact Python evaluation of whether a FileEntry is visible under UserScope."""
    if entry.org_id != scope.org_id:
        return False
    if scope.is_org_admin:
        return True

    # Direct internal share on file or ancestor folder
    if entry.id in scope.shared_file_ids or entry.id in scope.shared_folder_ids:
        return True
    if entry.parent_id in scope.shared_folder_ids:
        return True

    # Folder navigation visibility: a user can see ancestor folders leading to accessible nodes
    if entry.type == "folder":
        if entry.project_id:
            if entry.project_id not in scope.accessible_project_ids:
                return False
            if entry.data_set:
                is_res = entry.project_id in scope.restricted_project_ids
                ok, allowed_ds = scope.allowed_datasets_for_project(
                    entry.vertical_id, entry.company_id, entry.project_id, is_res
                )
                return ok and (allowed_ds is None or entry.data_set in allowed_ds)
            return True
        if entry.company_id:
            if entry.company_id not in scope.accessible_company_ids:
                return False
            if entry.data_set:
                ok, allowed_ds = scope.allowed_datasets_for_project(
                    entry.vertical_id, entry.company_id, None, False
                )
                return ok and (allowed_ds is None or entry.data_set in allowed_ds)
            return True
        if entry.vertical_id:
            return entry.vertical_id in scope.accessible_vertical_ids
        return False

    # Actual file entry
    is_restricted = bool(entry.project_id and entry.project_id in scope.restricted_project_ids)
    has_access, allowed_ds = scope.allowed_datasets_for_project(
        entry.vertical_id, entry.company_id, entry.project_id, is_restricted
    )
    if not has_access:
        return False
    if allowed_ds is not None and entry.data_set not in allowed_ds:
        return False
    return True


def compile_access_filter(scope: UserScope) -> ColumnElement[bool]:
    """Return a SQLAlchemy WHERE clause restricting FileEntry queries to the user's scope.
    Enforces org isolation AND scope isolation at the DB layer.
    """
    if scope.is_org_admin:
        return FileEntry.org_id == scope.org_id

    clauses: list[ColumnElement[bool]] = []

    # 1. Explicit project grants (works for both restricted and unrestricted projects)
    for pid, ds_set in scope.project_grants.items():
        if ds_set is None:
            clauses.append(FileEntry.project_id == pid)
        else:
            clauses.append(
                and_(
                    FileEntry.project_id == pid,
                    or_(
                        and_(FileEntry.type == "folder", FileEntry.data_set.is_(None)),
                        FileEntry.data_set.in_(ds_set),
                    ),
                )
            )

    # 2. Company grants (block restricted projects unless explicitly granted above)
    for cid, ds_set in scope.company_grants.items():
        not_restricted = (
            or_(FileEntry.project_id.is_(None), ~FileEntry.project_id.in_(scope.restricted_project_ids))
            if scope.restricted_project_ids
            else true()
        )
        if ds_set is None:
            clauses.append(and_(FileEntry.company_id == cid, not_restricted))
        else:
            clauses.append(
                and_(
                    FileEntry.company_id == cid,
                    not_restricted,
                    or_(
                        and_(FileEntry.type == "folder", FileEntry.data_set.is_(None)),
                        FileEntry.data_set.in_(ds_set),
                    ),
                )
            )

    # 3. Vertical grants (block restricted projects unless explicitly granted above)
    for vid, ds_set in scope.vertical_grants.items():
        not_restricted = (
            or_(FileEntry.project_id.is_(None), ~FileEntry.project_id.in_(scope.restricted_project_ids))
            if scope.restricted_project_ids
            else true()
        )
        if ds_set is None:
            clauses.append(and_(FileEntry.vertical_id == vid, not_restricted))
        else:
            clauses.append(
                and_(
                    FileEntry.vertical_id == vid,
                    not_restricted,
                    or_(
                        and_(FileEntry.type == "folder", FileEntry.data_set.is_(None)),
                        FileEntry.data_set.in_(ds_set),
                    ),
                )
            )

    # 4. Ancestor folder visibility (vertical & company folders leading to lower grants)
    if scope.accessible_vertical_ids:
        clauses.append(
            and_(
                FileEntry.type == "folder",
                FileEntry.vertical_id.in_(scope.accessible_vertical_ids),
                FileEntry.company_id.is_(None),
                FileEntry.project_id.is_(None),
            )
        )
    if scope.accessible_company_ids:
        clauses.append(
            and_(
                FileEntry.type == "folder",
                FileEntry.company_id.in_(scope.accessible_company_ids),
                FileEntry.project_id.is_(None),
                FileEntry.data_set.is_(None),
            )
        )

    # 5. Direct internal shares
    if scope.shared_file_ids:
        clauses.append(FileEntry.id.in_(scope.shared_file_ids))
    if scope.shared_folder_ids:
        clauses.append(or_(FileEntry.id.in_(scope.shared_folder_ids), FileEntry.parent_id.in_(scope.shared_folder_ids)))

    if not clauses:
        return false()

    return and_(FileEntry.org_id == scope.org_id, or_(*clauses))


def can_user_do(ctx: AuthContext, action: str, scope: UserScope, resource: FileEntry | None = None) -> bool:
    """Check both role capability AND resource scope."""
    if action == "share_external":
        if not ctx.org.external_links_enabled:
            return False
        if get_role_level(ctx.role) < get_role_level(ctx.org.external_link_min_role):
            return False
    else:
        allowed_roles = ROLE_CAPABILITIES.get(action, set())
        if ctx.role not in allowed_roles:
            return False

    if resource is None:
        return True

    return is_file_in_scope(scope, resource)


def can_grantor_grant_scope(
    db: Session,
    ctx: AuthContext,
    granter_scope: UserScope,
    scope_type: str,
    scope_id: str,
    data_sets: list[str] | None,
) -> bool:
    """Rule: Grantors can only give what they hold.
    - admin: anything in their org
    - dept_head: only scopes inside what they hold (cannot grant unrestricted vertical if they only hold one company, etc.)
    - team_lead and below: cannot grant
    """
    if ctx.role == "admin":
        return True
    if ctx.role != "dept_head":
        return False

    if scope_type == "vertical":
        if scope_id not in granter_scope.vertical_grants:
            return False
        held_ds = granter_scope.vertical_grants[scope_id]
        return held_ds is None or (data_sets is not None and set(data_sets).issubset(held_ds))

    if scope_type == "company":
        comp = db.scalar(select(Company).where(Company.id == scope_id, Company.org_id == ctx.org_id))
        if not comp:
            return False
        ok, held_ds = granter_scope.allowed_datasets_for_project(comp.vertical_id, comp.id, None, False)
        return ok and (held_ds is None or (data_sets is not None and set(data_sets).issubset(held_ds)))

    if scope_type in ("project", "data_set"):
        proj = db.scalar(select(Project).where(Project.id == scope_id, Project.org_id == ctx.org_id))
        if not proj:
            return False
        comp = db.scalar(select(Company).where(Company.id == proj.company_id, Company.org_id == ctx.org_id))
        vid = comp.vertical_id if comp else None
        ok, held_ds = granter_scope.allowed_datasets_for_project(vid, proj.company_id, proj.id, proj.restricted)
        return ok and (held_ds is None or (data_sets is not None and set(data_sets).issubset(held_ds)))

    return False
