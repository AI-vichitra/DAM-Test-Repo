export interface UserProfile {
  id: string;
  email: string;
  name: string;
  function_name: string;
  email_verified: boolean;
}

export interface AgencyMembershipInfo {
  org_id: string;
  role: "admin" | "dept_head" | "team_lead" | "team_member" | "intern" | string;
  approval_status: "pending" | "active" | "rejected" | "deactivated" | string;
  function_name: string;
}

export interface MeResponse {
  user: UserProfile;
  sign_in_methods: { provider: string; verified: boolean }[];
  memberships: AgencyMembershipInfo[];
  active_org_id: string | null;
  active_role: string | null;
  active_approval_status: string | null;
  scope: {
    is_org_admin: boolean;
    vertical_ids: string[];
    company_ids: string[];
    project_ids: string[];
  } | null;
}

export interface MyAgency {
  org_id: string;
  name: string;
  slug: string;
  org_status: string;
  role: string;
  approval_status: string;
}

export interface ProjectNode {
  id: string;
  name: string;
  slug: string;
  restricted: boolean;
  status: string;
  folder_id: string | null;
}

export interface CompanyNode {
  id: string;
  name: string;
  slug: string;
  status: string;
  client_group_id: string | null;
  folder_id: string | null;
  projects: ProjectNode[];
}

export interface VerticalNode {
  id: string;
  name: string;
  slug: string;
  kind: string;
  folder_id: string | null;
  companies: CompanyNode[];
}

export interface OrgStructure {
  org_id: string;
  verticals: VerticalNode[];
}

export interface FileItem {
  id: string;
  org_id: string;
  parent_id: string;
  type: "folder" | "file";
  name: string;
  description: string;
  tags: string[];
  vertical_id: string | null;
  company_id: string | null;
  project_id: string | null;
  data_set: string | null;
  author_id: string | null;
  custodian_id: string | null;
  content_hash: string | null;
  mime_type: string;
  size: number;
  version: number;
  source_file_id: string | null;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface FileVersionItem {
  id: string;
  file_id: string;
  version: number;
  file_name: string;
  size: number;
  content_hash: string | null;
  uploaded_by: string | null;
  note: string;
  created_at: string;
}

export interface AccessGrantItem {
  id: string;
  org_id: string;
  principal_type: "user" | "group";
  principal_id: string;
  principal_name: string;
  principal_email: string;
  principal_role: string;
  scope_type: "vertical" | "company" | "project" | "data_set";
  scope_id: string;
  scope_name: string;
  data_sets: string[] | null;
  source: string;
  granted_by: string | null;
  granted_at: string;
  expires_at: string | null;
  revoked_at: string | null;
  active: boolean;
}

export interface AccessRequestItem {
  id: string;
  requester_id: string;
  requester_name: string;
  requester_email: string;
  scope_type: string;
  scope_id: string;
  scope_name: string;
  data_sets: string[] | null;
  reason: string;
  status: "pending" | "approved" | "declined";
  note: string | null;
  created_at: string;
}

export interface AuditLogItem {
  id: string;
  org_id: string;
  user_id: string;
  actor_name: string;
  actor_email: string;
  action: string;
  resource_type: string;
  resource_id: string | null;
  resource_name: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface OrgUserItem {
  id: string;
  email: string;
  name: string;
  function_name: string;
  role: string;
  approval_status: string;
  created_at: string;
}

export interface VocabularyItem {
  id: string;
  department_kind: string;
  field: string;
  value: string;
  label: string;
  sort_order: number;
  active: boolean;
}
