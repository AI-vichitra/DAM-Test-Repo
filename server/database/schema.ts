import {
  pgTable,
  text,
  integer,
  bigint,
  bigserial,
  boolean,
  timestamp,
  jsonb,
  unique,
  index,
} from "drizzle-orm/pg-core";

const autoIncrement = bigserial("id", { mode: "number" }).primaryKey();
const createdAt = timestamp("created_at", { withTimezone: true, mode: "date" }).defaultNow().notNull();
const updatedAt = timestamp("updated_at", { withTimezone: true, mode: "date" }).defaultNow().notNull();
const deletedAt = timestamp("deleted_at", { withTimezone: true, mode: "date" });

export const organizations = pgTable("organizations", {
  id: text("id").primaryKey(),
  name: text("name").notNull().unique(),
  // 'active' | 'suspended'
  status: text("status").default("active").notNull(),
  // 's3' | 'gdrive' | 'byos'
  orgType: text("org_type").default("s3").notNull(),
  setupComplete: boolean("setup_complete").default(false).notNull(),
  // JSON: { nomenclature: bool, hierarchy: bool, userPermissions: bool, templateFolders: bool }
  features: jsonb("features").$type<{
    nomenclature: boolean;
    hierarchy: boolean;
    userPermissions: boolean;
    templateFolders: boolean;
  }>(),
  // Days a trashed item is kept before it is permanently deleted (0 = keep forever).
  trashRetentionDays: integer("trash_retention_days").default(30).notNull(),
  // Largest single upload in bytes (default 5 GB).
  maxUploadBytes: bigint("max_upload_bytes", { mode: "number" }).default(5 * 1024 * 1024 * 1024).notNull(),
  createdAt: createdAt,
  updatedAt: updatedAt,
});

export const orgDepartments = pgTable(
  "org_departments",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    name: text("name").notNull(),
    parentId: text("parent_id"), // hierarchy self-reference
    folderId: text("folder_id"), // physical folder id mapping
    gdriveFolderId: text("gdrive_folder_id"), // links each DB dept to its real GDrive folder ID
    createdAt: createdAt,
    updatedAt: updatedAt,
  },
  (t) => [
    index("idx_org_depts_org").on(t.organizationId),
  ]
);

// Typed organization hierarchy used by the admin DAM workspace.
// Keeps the existing orgDepartments model intact for current role/access flows
// while introducing the DAM_V2 organization > vertical > company > project > dataset shape.
export const orgHierarchyNodes = pgTable(
  "org_hierarchy_nodes",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    nodeType: text("node_type").notNull(), // vertical | company | project | dataset
    name: text("name").notNull(),
    parentId: text("parent_id"),
    folderId: text("folder_id"),
    gdriveFolderId: text("gdrive_folder_id"),
    clientGroupId: text("client_group_id"),
    status: text("status").default("active").notNull(),
    metadata: jsonb("metadata").$type<Record<string, unknown>>(),
    accountOwnerEmail: text("account_owner_email"),
    contractRef: text("contract_ref"),
    startDate: text("start_date"),
    endDate: text("end_date"),
    restricted: boolean("restricted").default(false).notNull(),
    createdBy: text("created_by").notNull(),
    createdAt: createdAt,
    updatedAt: updatedAt,
  },
  (t) => [
    index("idx_org_hierarchy_org_parent").on(t.organizationId, t.parentId),
    index("idx_org_hierarchy_org_type").on(t.organizationId, t.nodeType),
    index("idx_org_hierarchy_folder").on(t.folderId),
    index("idx_org_hierarchy_gdrive_folder").on(t.gdriveFolderId),
  ],
);

// File naming template per vertical (verticalId null = organization default),
// following DAM_V2's NomenclatureRule: {company}_{project}_{dataset}_{file_name}_v{version}.
export const hierarchyNamingRules = pgTable("hierarchy_naming_rules", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id").notNull(),
  verticalId: text("vertical_id"),
  template: text("template").notNull(),
  maxDescriptionLen: integer("max_description_len").default(60).notNull(),
  enforce: boolean("enforce").default(true).notNull(),
  updatedBy: text("updated_by"),
  updatedAt: updatedAt,
}, (t) => [index("idx_hierarchy_naming_org_vertical").on(t.organizationId, t.verticalId)]);

// Deleting a structure level (vertical/company/project/dataset) that holds
// files needs a one-time code emailed to the admin (GitHub-style).
export const structureDeleteChallenges = pgTable("structure_delete_challenges", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id").notNull(),
  userId: text("user_id").notNull(),
  nodeId: text("node_id").notNull(),
  codeHash: text("code_hash").notNull(),
  attempts: integer("attempts").default(0).notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true, mode: "date" }).notNull(),
  consumedAt: timestamp("consumed_at", { withTimezone: true, mode: "date" }),
  createdAt: createdAt,
}, (t) => [index("idx_structure_delete_challenges_user").on(t.organizationId, t.userId, t.createdAt)]);

// A deleted structure level: the removed node rows (snapshot) and the files
// moved to Trash with it, so the whole level can be restored until the
// organization's Trash retention erases the files.
export const structureDeletions = pgTable("structure_deletions", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id").notNull(),
  rootNodeId: text("root_node_id").notNull(),
  nodeType: text("node_type").notNull(),
  name: text("name").notNull(),
  path: text("path").notNull(),
  parentId: text("parent_id"),
  bucketName: text("bucket_name").default("org").notNull(),
  rootFolderId: text("root_folder_id"),
  nodesJson: text("nodes_json").notNull(),
  fileIdsJson: text("file_ids_json").notNull(),
  countsJson: text("counts_json").notNull(),
  // pending | deleted | restored | purged
  status: text("status").default("pending").notNull(),
  deletedBy: text("deleted_by").notNull(),
  deletedAt: timestamp("deleted_at", { withTimezone: true, mode: "date" }).notNull(),
  restoredBy: text("restored_by"),
  restoredAt: timestamp("restored_at", { withTimezone: true, mode: "date" }),
}, (t) => [index("idx_structure_deletions_org_status").on(t.organizationId, t.status)]);

// One-time data changes per organization (e.g. the company data set cleanup).
export const organizationMigrations = pgTable("organization_migrations", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id").notNull(),
  name: text("name").notNull(),
  ranAt: timestamp("ran_at", { withTimezone: true, mode: "date" }).notNull(),
  details: text("details"),
}, (t) => [unique().on(t.organizationId, t.name)]);

export const hierarchyDatasetVocabulary = pgTable("hierarchy_dataset_vocabulary", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id").notNull(),
  verticalId: text("vertical_id").notNull(),
  value: text("value").notNull(),
  label: text("label").notNull(),
  active: boolean("active").default(true).notNull(),
  sortOrder: integer("sort_order").default(0).notNull(),
  createdAt: createdAt,
}, (t) => [unique().on(t.organizationId, t.verticalId, t.value), index("idx_hierarchy_vocab_vertical").on(t.organizationId, t.verticalId)]);

export const organizationAuditLogs = pgTable("organization_audit_logs", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id").notNull(),
  actorUserId: text("actor_user_id"),
  action: text("action").notNull(),
  resourceType: text("resource_type").notNull(),
  resourceId: text("resource_id"),
  resourceName: text("resource_name"),
  details: jsonb("details").$type<Record<string, unknown>>(),
  createdAt: createdAt,
}, (t) => [index("idx_org_audit_org_created").on(t.organizationId, t.createdAt), index("idx_org_audit_actor").on(t.organizationId, t.actorUserId)]);

export const deptInvites = pgTable("dept_invites", {
  id: text("id").primaryKey(),              // ULID
  organizationId: text("organization_id").notNull(),
  departmentId: text("department_id").notNull(),
  role: text("role").default("team_member").notNull(),
  email: text("email").notNull(),
  token: text("token").notNull().unique(),  // random UUID for the invite link
  status: text("status").default("pending").notNull(), // pending | accepted | expired
  expiresAt: timestamp("expires_at", { withTimezone: true, mode: "date" }).notNull(),
  createdAt: createdAt,
});

export const userPermissionOverrides = pgTable("user_permission_overrides", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().unique(),
  organizationId: text("organization_id").notNull(),
  departmentId: text("department_id").notNull(),
  canView: boolean("can_view"),
  canUpload: boolean("can_upload"),        // null = use role default
  canDownload: boolean("can_download"),
  canDelete: boolean("can_delete"),
  canCreateFolder: boolean("can_create_folder"),
  canShare: boolean("can_share"),
  canRename: boolean("can_rename"),
  canEditMetadata: boolean("can_edit_metadata"),
  canUseRag: boolean("can_use_rag"),
  allDepartmentAccess: boolean("all_department_access").default(false).notNull(),
  updatedAt: updatedAt,
});

export const userDepartmentAccess = pgTable(
  "user_department_access",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    organizationId: text("organization_id").notNull(),
    departmentId: text("department_id").notNull(),
    createdAt: createdAt,
  },
  (t) => [
    unique().on(t.userId, t.departmentId),
    index("idx_user_department_access_user").on(t.userId),
    index("idx_user_department_access_org").on(t.organizationId),
  ],
);

export const userOrganizations = pgTable(
  "user_organizations",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    organizationId: text("organization_id").notNull(),
    role: text("role").default("team_member").notNull(),
    createdAt: createdAt,
    updatedAt: updatedAt,
  },
  (t) => [
    unique().on(t.userId, t.organizationId),
    index("idx_user_orgs_user").on(t.userId),
    index("idx_user_orgs_org").on(t.organizationId),
  ]
);

export const permissionAuditLogs = pgTable(
  "permission_audit_logs",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    actorUserId: text("actor_user_id").notNull(),
    targetUserId: text("target_user_id"),
    targetRole: text("target_role"),
    departmentId: text("department_id"),
    changes: jsonb("changes").$type<Record<string, unknown>>().notNull(),
    createdAt: createdAt,
  },
  (t) => [
    index("idx_permission_audit_org").on(t.organizationId),
    index("idx_permission_audit_target").on(t.targetUserId),
  ],
);

export const pipelineAuditLogs = pgTable(
  "pipeline_audit_logs",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    departmentId: text("department_id"),
    fileId: text("file_id").notNull(),
    eventType: text("event_type").notNull(),
    stage: text("stage").notNull(),
    status: text("status").notNull(),
    details: jsonb("details").$type<Record<string, unknown>>(),
    createdAt: createdAt,
  },
  (t) => [
    index("idx_pipeline_audit_org").on(t.organizationId),
    index("idx_pipeline_audit_file").on(t.fileId),
    index("idx_pipeline_audit_stage").on(t.stage),
  ],
);

export const orgPermissions = pgTable(
  "org_permissions",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    departmentId: text("department_id").default("global").notNull(), // 'global' or orgDepartments.id
    role: text("role").notNull(),
    maxCount: integer("max_count"), // nullable limit of users for this position in department
    canView: boolean("can_view").default(true).notNull(),
    canUpload: boolean("can_upload").default(true).notNull(),
    canDownload: boolean("can_download").default(true).notNull(),
    canDelete: boolean("can_delete").default(false).notNull(),
    canCreateFolder: boolean("can_create_folder").default(false).notNull(),
    canApproveUsers: boolean("can_approve_users").default(false).notNull(),
    canEditNomenclature: boolean("can_edit_nomenclature").default(false).notNull(),
    canShare: boolean("can_share").default(false).notNull(),
    canRename: boolean("can_rename").default(false).notNull(),
    canEditMetadata: boolean("can_edit_metadata").default(false).notNull(),
    canUseRag: boolean("can_use_rag").default(false).notNull(),
    createdAt: createdAt,
    updatedAt: updatedAt,
  },
  (t) => [
    unique().on(t.organizationId, t.departmentId, t.role),
  ]
);

export const users = pgTable("users", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").unique().notNull(),
  avatar: text("avatar"),
  country: text("country"),
  // 'active' | 'pending' | 'suspended'
  status: text("status").default("active").notNull(),
  provider: text("provider"),
  // RBAC fields
  role: text("role").default("team_member").notNull(), // founder | dept_head | team_lead | team_member | intern
  departmentId: text("department_id"), // matches id in org_departments table
  organizationId: text("organization_id"),
  approvalStatus: text("approval_status").default("pending").notNull(), // pending | active | rejected
  createdAt: createdAt,
});

export const buckets = pgTable("buckets", {
  id: text("id").primaryKey(),
  name: text("name").notNull().unique(),
  userId: text("user_id").notNull(),
  organizationId: text("organization_id").default("org_default").notNull(),
  size: bigint("size", { mode: "number" }).default(0).notNull(),
  count: bigint("count", { mode: "number" }).default(0).notNull(), // file /folder count in this folder
  createdAt: createdAt,
  updatedAt: updatedAt,
});

export const files = pgTable(
  "files",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    contentType: text("content_type").notNull(),
    type: text("type").notNull(),
    size: bigint("size", { mode: "number" }).notNull(),
    version: integer("version").default(1).notNull(),
    path: text("path").notNull(),
    storagePath: text("storage_path"),
    duplicateOfId: text("duplicate_of_id"),
    visibility: text("visibility").default("inherit").notNull(), // public, private, inherit
    metadata: jsonb("metadata"),
    md5: text("md5"),
    assetMetadata: jsonb("asset_metadata"),
    tags: jsonb("tags").$type<string[]>(),
    customMetadata: jsonb("custom_metadata").$type<Record<string, any>>(),
    preview: text("preview"),
    dimensions: text("dimensions"),
    count: bigint("count", { mode: "number" }).default(0).notNull(), // file/folder count in this folder
    parentId: text("parent_id").default("root").notNull(),
    bucketName: text("bucket_name").notNull(),
    userId: text("user_id").notNull(),
    organizationId: text("organization_id").default("org_default").notNull(),
    departmentId: text("department_id"),
    hierarchyDatasetId: text("hierarchy_dataset_id"),
    sourceFileId: text("source_file_id"),
    description: text("description").default("").notNull(),
    authorId: text("author_id"),
    custodianId: text("custodian_id"),
    processingStatus: text("processing_status").default("pending_processing").notNull(),
    sharedCount: integer("shared_count").default(0).notNull(),
    createdAt: createdAt,
    updatedAt: updatedAt,
    deletedAt: deletedAt,
  },
  (t) => [
    unique().on(t.path, t.deletedAt),
    index("idx_files_parent_id").on(t.parentId),
    index("idx_files_bucket_user").on(t.bucketName, t.userId),
    index("idx_files_deleted_at").on(t.deletedAt),
    index("idx_files_name").on(t.name),
    index("idx_files_type_parent").on(t.type, t.parentId),
    index("idx_files_org").on(t.organizationId),
    index("idx_files_department_id").on(t.departmentId),
    index("idx_files_hierarchy_dataset").on(t.hierarchyDatasetId),
    index("idx_files_source_file").on(t.organizationId, t.sourceFileId),
    index("idx_files_processing_status").on(t.processingStatus),
  ]
);

export const favorites = pgTable(
  "favorites",
  {
    id: autoIncrement,
    fileId: text("file_id").notNull(),
    userId: text("user_id").notNull(),
    organizationId: text("organization_id").default("org_default").notNull(),
    createdAt: createdAt,
  },
  (t) => [
    unique().on(t.fileId, t.userId),
    index("idx_favorites_user_id").on(t.userId),
  ]
);

export const shared = pgTable(
  "shared",
  {
    id: autoIncrement,
    fileId: text("file_id").notNull(),
    userId: text("user_id").notNull(),
    role: text("role").default("viewer").notNull(),
    organizationId: text("organization_id").default("org_default").notNull(),
    createdAt: createdAt,
  },
  (t) => [
    unique().on(t.fileId, t.userId),
    index("idx_shared_user_id").on(t.userId),
    index("idx_shared_file_id").on(t.fileId),
  ]
);

export const assetCollections = pgTable("asset_collections", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id").default("org_default").notNull(),
  ownerId: text("owner_id").notNull(),
  companyId: text("company_id"),
  name: text("name").notNull(),
  createdAt: createdAt,
  updatedAt: updatedAt,
}, (t) => [index("idx_asset_collections_org_owner").on(t.organizationId, t.ownerId)]);

export const collectionItems = pgTable("collection_items", {
  id: text("id").primaryKey(),
  collectionId: text("collection_id").notNull(),
  fileId: text("file_id").notNull(),
  createdAt: createdAt,
}, (t) => [
  unique().on(t.collectionId, t.fileId),
  index("idx_collection_items_collection").on(t.collectionId),
]);

export const fileVersions = pgTable("file_versions", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id").notNull(),
  fileId: text("file_id").notNull(),
  version: integer("version").notNull(),
  storagePath: text("storage_path").notNull(),
  size: bigint("size", { mode: "number" }).notNull(),
  contentType: text("content_type").notNull(),
  fileName: text("file_name"),
  md5: text("md5"),
  note: text("note"),
  createdBy: text("created_by").notNull(),
  createdAt: createdAt,
}, (t) => [unique().on(t.fileId, t.version), index("idx_file_versions_org_file").on(t.organizationId, t.fileId)]);

export const gdriveVersionNotes = pgTable("gdrive_version_notes", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id").notNull(),
  fileId: text("file_id").notNull(),
  revisionId: text("revision_id").notNull(),
  note: text("note").notNull(),
  createdBy: text("created_by").notNull(),
  createdAt: createdAt,
}, (t) => [unique().on(t.organizationId, t.fileId, t.revisionId), index("idx_gdrive_version_notes_file").on(t.organizationId, t.fileId)]);

export const assetShares = pgTable("asset_shares", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id").notNull(),
  resourceType: text("resource_type").notNull(), // file | folder | collection
  resourceId: text("resource_id").notNull(),
  targetType: text("target_type").default("user").notNull(), // user | group
  targetUserId: text("target_user_id").notNull(),
  role: text("role").default("view").notNull(),
  createdBy: text("created_by").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true, mode: "date" }),
  revokedAt: timestamp("revoked_at", { withTimezone: true, mode: "date" }),
  createdAt: createdAt,
}, (t) => [index("idx_asset_shares_target").on(t.organizationId, t.targetUserId), index("idx_asset_shares_resource").on(t.organizationId, t.resourceType, t.resourceId)]);

export const assetShareLinks = pgTable("asset_share_links", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id").notNull(),
  resourceType: text("resource_type").notNull(), // file | folder | collection
  resourceId: text("resource_id").notNull(),
  token: text("token").notNull().unique(),
  passwordHash: text("password_hash"),
  allowDownload: boolean("allow_download").default(true).notNull(),
  viewCount: integer("view_count").default(0).notNull(),
  downloadCount: integer("download_count").default(0).notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true, mode: "date" }).notNull(),
  revokedAt: timestamp("revoked_at", { withTimezone: true, mode: "date" }),
  createdBy: text("created_by").notNull(),
  createdAt: createdAt,
}, (t) => [index("idx_asset_share_links_org_resource").on(t.organizationId, t.resourceType, t.resourceId)]);

export const clientGroups = pgTable("client_groups", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id").notNull(),
  name: text("name").notNull(),
  slug: text("slug").notNull(),
  createdAt: createdAt,
}, (t) => [unique().on(t.organizationId, t.slug), index("idx_client_groups_org").on(t.organizationId)]);

export const website = pgTable("website", {
  id: autoIncrement,
  fileId: text("file_id").notNull().unique(),
  domain: text("domain").notNull().unique(),
  bucketName: text("bucket_name").notNull(),
  createdAt: createdAt,
});

// Asset sharing groups are separate from client groups: these contain users and
// can be used as targets for internal file/folder/collection shares.
export const assetGroups = pgTable("asset_groups", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id").notNull(),
  name: text("name").notNull(),
  description: text("description").default("").notNull(),
  createdBy: text("created_by").notNull(),
  createdAt: createdAt,
}, (t) => [unique().on(t.organizationId, t.name), index("idx_asset_groups_org").on(t.organizationId)]);

export const assetGroupMembers = pgTable("asset_group_members", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id").notNull(),
  groupId: text("group_id").notNull(),
  userId: text("user_id").notNull(),
  addedBy: text("added_by").notNull(),
  createdAt: createdAt,
}, (t) => [unique().on(t.groupId, t.userId), index("idx_asset_group_members_user").on(t.organizationId, t.userId)]);

// Per-department upload nomenclature templates
export const nomenclatures = pgTable("nomenclatures", {
  id: autoIncrement,
  departmentId: text("department_id").notNull().unique(), // matches id in org_departments table
  organizationId: text("organization_id").default("org_default").notNull(),
  template: text("template").notNull().default("Brand_Campaign_Channel_Asset_Format_Version_Date"),
  // JSON: Array of { key: string, label: string, allowedValues: string[] }
  segments: jsonb("segments"),
  allowedExtensions: jsonb("allowed_extensions").$type<string[] | null>(),
  folderTemplate: text("folder_template"),
  folderSegments: jsonb("folder_segments").$type<Array<{
    key: string;
    label: string;
    allowedValues?: string[] | null;
  }> | null>(),
  updatedBy: text("updated_by").notNull(), // userId of the dept_head who last updated
  updatedAt: updatedAt,
});

// Folder creation requests from team leads pending dept head approval
export const folderRequests = pgTable(
  "folder_requests",
  {
    id: text("id").primaryKey(),
    requestedBy: text("requested_by").notNull(), // userId
    departmentId: text("department_id").notNull(),
    organizationId: text("organization_id").default("org_default").notNull(),
    folderName: text("folder_name").notNull(),
    parentId: text("parent_id").default("root").notNull(), // parent folder id or 'root'
    bucketName: text("bucket_name").notNull(),
    status: text("status").default("pending").notNull(), // pending | approved | rejected
    reviewedBy: text("reviewed_by"), // userId of dept_head who reviewed
    reviewedAt: timestamp("reviewed_at", { withTimezone: true, mode: "date" }),
    finalFolderName: text("final_folder_name"),
    reviewNote: text("review_note"),
    createdAt: createdAt,
    updatedAt: updatedAt,
  },
  (t) => [
    index("idx_folder_requests_dept").on(t.departmentId),
    index("idx_folder_requests_status").on(t.status),
    index("idx_folder_requests_user").on(t.requestedBy),
  ]
);

// Google Drive folder hosting integrations and requests
export const gdriveFolders = pgTable("gdrive_folders", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull(),
  organizationId: text("organization_id").default("org_default").notNull(),
  folderId: text("folder_id"),
  folderName: text("folder_name"),
  accessToken: text("access_token").notNull(),
  refreshToken: text("refresh_token"),
  expiresAt: bigint("expires_at", { mode: "number" }).notNull(),
  status: text("status").default("pending").notNull(), // pending | approved | rejected
  createdAt: createdAt,
  updatedAt: updatedAt,
});

// BYOS (Bring Your Own Storage) credentials provided by the org creator during signup
export const byosStorageConfigs = pgTable("byos_storage_configs", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull(),
  // Organization id — set after Super Admin approves the org request
  organizationId: text("organization_id"),
  // 'aws' | 'r2' | 'gcs'
  provider: text("provider").notNull(),
  // AWS S3 / Cloudflare R2 fields
  accessKeyId: text("access_key_id"),
  secretAccessKey: text("secret_access_key"),
  bucketName: text("bucket_name").notNull(),
  region: text("region"),
  // Cloudflare R2 only: https://<accountId>.r2.cloudflarestorage.com
  endpoint: text("endpoint"),
  // Google Cloud Storage — service account fields (Option B)
  projectId: text("project_id"),
  clientEmail: text("client_email"),
  privateKey: text("private_key"),
  // Google Cloud Storage — OAuth token fields (Options A & C)
  // 'service_account' | 'oauth_manual' | 'oauth_auto'
  gcsConnectionMode: text("gcs_connection_mode"),
  gcsAccessToken: text("gcs_access_token"),
  gcsRefreshToken: text("gcs_refresh_token"),
  gcsTokenExpiresAt: bigint("gcs_token_expires_at", { mode: "number" }),
  // 'pending' | 'verified'
  status: text("status").default("pending").notNull(),
  createdAt: createdAt,
  updatedAt: updatedAt,
});

// Pending organization creation requests (Super Admin must approve before org is created)
export const organizationRequests = pgTable(
  "organization_requests",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    orgName: text("org_name").notNull(),
    // 's3' | 'gdrive' | 'byos'
    orgType: text("org_type").default("s3").notNull(),
    // Links to byosStorageConfigs when orgType === 'byos'
    byosConfigId: text("byos_config_id"),
    status: text("status").default("pending").notNull(), // pending | approved | rejected
    reviewNote: text("review_note"),
    createdAt: createdAt,
    updatedAt: updatedAt,
  },
  (t) => [
    index("idx_org_requests_user").on(t.userId),
    index("idx_org_requests_status").on(t.status),
  ]
);

// Google Drive governance rules set by organization admin
export const orgGDriveRules = pgTable("org_gdrive_rules", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id").notNull().unique(),
  // Enforce nomenclature: uploaded files must match the org nomenclature template
  enforceNomenclature: boolean("enforce_nomenclature").default(false).notNull(),
  // Enforce hierarchy: folders can only be created under approved department parent folders
  enforceHierarchy: boolean("enforce_hierarchy").default(false).notNull(),
  // Inter-dept visibility: if false, users only see their own dept's files; if true, all depts are visible to each other
  allowInterDeptVisibility: boolean("allow_inter_dept_visibility").default(true).notNull(),
  createdAt: createdAt,
  updatedAt: updatedAt,
});
