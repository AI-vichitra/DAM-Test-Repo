from datetime import date, datetime
from typing import Any
from pydantic import BaseModel, ConfigDict, EmailStr, Field


class OrmBase(BaseModel):
    model_config = ConfigDict(from_attributes=True)


# ── Auth ───────────────────────────────────────────────────────────────────────
class RegisterRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)
    name: str = Field(min_length=1, max_length=200)
    function_name: str = Field(default="", max_length=100)


class VerifyEmailRequest(BaseModel):
    email: EmailStr
    code: str


class LoginRequest(BaseModel):
    email: EmailStr
    password: str
    org_id: str | None = None


class GoogleMockOrCodeRequest(BaseModel):
    email: EmailStr
    name: str = ""
    google_sub: str | None = None
    org_id: str | None = None


class CompleteProfileRequest(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    function_name: str = Field(min_length=1, max_length=100)
    org_id: str | None = None


class LinkMethodRequest(BaseModel):
    provider: str  # 'google' | 'password'
    password: str | None = None
    google_sub: str | None = None
    confirmation_code: str | None = None


# ── Superadmin & Orgs ──────────────────────────────────────────────────────────
class SuperadminLoginRequest(BaseModel):
    email: str
    password: str


class OrgCreateRequest(BaseModel):
    name: str = Field(min_length=2, max_length=200)
    admin_email: EmailStr | None = None
    admin_name: str = "Org Admin"


class OrgSettingsUpdate(BaseModel):
    external_links_enabled: bool | None = None
    external_link_min_role: str | None = None
    trash_retention_days: int | None = Field(default=None, ge=1, le=365)
    max_upload_bytes: int | None = Field(default=None, ge=1024)


# ── Structure ──────────────────────────────────────────────────────────────────
class VerticalCreate(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    kind: str = "client_facing"  # client_facing | hr | finance | bd | internal


class ClientGroupCreate(BaseModel):
    name: str = Field(min_length=1, max_length=200)


class CompanyCreate(BaseModel):
    vertical_id: str
    name: str = Field(min_length=1, max_length=200)
    client_group_id: str | None = None
    contract_ref: str | None = None
    start_date: date | None = None
    end_date: date | None = None


class CompanyUpdate(BaseModel):
    name: str | None = None
    status: str | None = None
    client_group_id: str | None = None
    account_owner_id: str | None = None
    contract_ref: str | None = None
    start_date: date | None = None
    end_date: date | None = None


class ProjectCreate(BaseModel):
    company_id: str
    name: str = Field(min_length=1, max_length=200)
    restricted: bool = False
    start_date: date | None = None
    end_date: date | None = None


class ProjectUpdate(BaseModel):
    name: str | None = None
    restricted: bool | None = None
    status: str | None = None
    start_date: date | None = None
    end_date: date | None = None


class VocabularyItemInput(BaseModel):
    department_kind: str
    value: str
    label: str
    sort_order: int = 0
    active: bool = True


class VocabularyUpdate(BaseModel):
    items: list[VocabularyItemInput]


# ── Groups & Users & Invites ───────────────────────────────────────────────────
class GroupCreate(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    description: str = ""


class GroupMemberAdd(BaseModel):
    user_id: str


class InviteScopeItem(BaseModel):
    scope_type: str  # vertical | company | project | data_set
    scope_id: str
    data_sets: list[str] | None = None


class InviteCreateRequest(BaseModel):
    email: EmailStr
    role: str = "team_member"
    function_name: str = ""
    grants: list[InviteScopeItem] = Field(default_factory=list)
    expires_days: int = Field(default=7, ge=1, le=90)


class InviteAcceptRequest(BaseModel):
    verification_code: str | None = None
    name: str | None = None
    password: str | None = None


class InviteOnboardRequest(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    password: str = Field(min_length=8, max_length=128)
    verification_code: str = Field(min_length=4, max_length=32)


class UserApproveRequest(BaseModel):
    role: str = "team_member"
    function_name: str | None = None
    grants: list[InviteScopeItem] = Field(default_factory=list)


class UserRoleUpdate(BaseModel):
    role: str


class DeactivateUserRequest(BaseModel):
    handover_to_user_ids: list[str] = Field(default_factory=list)
    handover_to_group_ids: list[str] = Field(default_factory=list)
    handover_expiry_days: int | None = 90
    moving_teams: bool = False
    custodian_user_id: str | None = None


# ── Access Grants & Requests ───────────────────────────────────────────────────
class GrantCreateRequest(BaseModel):
    principal_type: str = "user"  # user | group
    principal_ids: list[str]
    scope_type: str  # vertical | company | project | data_set
    scope_id: str
    data_sets: list[str] | None = None
    expires_at: datetime | None = None
    source: str = "explicit"


class AccessRequestCreate(BaseModel):
    scope_type: str
    scope_id: str
    data_sets: list[str] | None = None
    reason: str = Field(min_length=1, max_length=2000)


class AccessRequestDecision(BaseModel):
    note: str = ""
    expires_at: datetime | None = None


# ── Nomenclature ───────────────────────────────────────────────────────────────
class NomenclatureUpdate(BaseModel):
    template: str = Field(min_length=5, max_length=256)
    max_description_len: int = Field(default=40, ge=10, le=100)


class NomenclatureValidateRequest(BaseModel):
    filename: str
    company_id: str
    project_id: str | None = None
    data_set: str
    version: int = 1


# ── Files & Folders ────────────────────────────────────────────────────────────
class ChunkUploadInitRequest(BaseModel):
    parent_id: str
    data_set: str
    description: str
    original_filename: str
    mime_type: str = "application/octet-stream"
    total_size: int = Field(gt=0)
    chunk_size: int = Field(default=5 * 1024 * 1024, gt=0)


class FileRenameRequest(BaseModel):
    description: str | None = None
    new_name: str | None = None


class FileMoveRequest(BaseModel):
    destination_folder_id: str


class FileCopyRequest(BaseModel):
    destination_folder_id: str


class FileMetadataUpdate(BaseModel):
    description: str | None = None
    tags: list[str] | None = None
    data_set: str | None = None
    source_file_id: str | None = None


class BulkDeleteRequest(BaseModel):
    file_ids: list[str]


class FolderCreateRequest(BaseModel):
    parent_id: str
    name: str = Field(min_length=1, max_length=200)


class FolderRequestCreate(BaseModel):
    parent_folder_id: str
    requested_name: str = Field(min_length=1, max_length=200)
    reason: str = ""


class FolderRequestDecision(BaseModel):
    approved: bool


# ── Sharing & Collections ──────────────────────────────────────────────────────
class InternalShareCreate(BaseModel):
    resource_type: str = "file"  # file | folder | collection
    resource_id: str
    target_type: str = "user"  # user | group
    target_ids: list[str]
    role: str = "view"  # view | comment | download | edit
    expires_at: datetime | None = None


class InternalShareUpdate(BaseModel):
    role: str  # view | comment | download | edit


class ShareLinkCreate(BaseModel):
    resource_type: str = "file"
    resource_id: str
    expires_at: datetime  # REQUIRED per security rule!
    allow_download: bool = False
    password: str | None = None


class CollectionCreate(BaseModel):
    company_id: str
    name: str = Field(min_length=1, max_length=200)
    file_ids: list[str] = Field(default_factory=list)
    auto_add_matching: bool = False


class CollectionUpdate(BaseModel):
    name: str = Field(min_length=1, max_length=200)


class CollectionItemAdd(BaseModel):
    file_id: str
