import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import * as schema from "../database/schema";

let sqliteDatabase: Database.Database | undefined;
let sqliteDrizzle: ReturnType<typeof drizzle<typeof schema>> | undefined;
let activeDatabasePath: string | undefined;

const ensureTablesExist = (db: Database.Database) => {
  db.exec(`
    CREATE TABLE IF NOT EXISTS user_organizations (
      id TEXT PRIMARY KEY NOT NULL,
      user_id TEXT NOT NULL,
      organization_id TEXT NOT NULL,
      role TEXT DEFAULT 'team_member' NOT NULL,
      created_at TEXT DEFAULT (CURRENT_TIMESTAMP) NOT NULL,
      updated_at TEXT DEFAULT (CURRENT_TIMESTAMP) NOT NULL,
      UNIQUE(user_id, organization_id)
    );
    CREATE INDEX IF NOT EXISTS idx_user_orgs_user ON user_organizations(user_id);
    CREATE INDEX IF NOT EXISTS idx_user_orgs_org ON user_organizations(organization_id);

    CREATE TABLE IF NOT EXISTS pipeline_audit_logs (
      id TEXT PRIMARY KEY NOT NULL,
      organization_id TEXT NOT NULL,
      department_id TEXT,
      file_id TEXT NOT NULL,
      event_type TEXT NOT NULL,
      stage TEXT NOT NULL,
      status TEXT NOT NULL,
      details TEXT,
      created_at TEXT DEFAULT (CURRENT_TIMESTAMP) NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_pipeline_audit_org ON pipeline_audit_logs(organization_id);
    CREATE INDEX IF NOT EXISTS idx_pipeline_audit_file ON pipeline_audit_logs(file_id);
    CREATE INDEX IF NOT EXISTS idx_pipeline_audit_stage ON pipeline_audit_logs(stage);

    CREATE TABLE IF NOT EXISTS org_hierarchy_nodes (
      id TEXT PRIMARY KEY NOT NULL,
      organization_id TEXT NOT NULL,
      node_type TEXT NOT NULL CHECK (node_type IN ('vertical', 'company', 'project', 'dataset')),
      name TEXT NOT NULL,
      parent_id TEXT,
      folder_id TEXT,
      gdrive_folder_id TEXT,
      status TEXT DEFAULT 'active' NOT NULL,
      metadata TEXT,
      created_by TEXT NOT NULL,
      created_at TEXT DEFAULT (CURRENT_TIMESTAMP) NOT NULL,
      updated_at TEXT DEFAULT (CURRENT_TIMESTAMP) NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_org_hierarchy_org_parent ON org_hierarchy_nodes(organization_id, parent_id);
    CREATE INDEX IF NOT EXISTS idx_org_hierarchy_org_type ON org_hierarchy_nodes(organization_id, node_type);
    CREATE INDEX IF NOT EXISTS idx_org_hierarchy_folder ON org_hierarchy_nodes(folder_id);

    CREATE TABLE IF NOT EXISTS hierarchy_dataset_vocabulary (
      id TEXT PRIMARY KEY NOT NULL, organization_id TEXT NOT NULL, vertical_id TEXT NOT NULL,
      value TEXT NOT NULL, label TEXT NOT NULL, active INTEGER DEFAULT 1 NOT NULL,
      sort_order INTEGER DEFAULT 0 NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,
      UNIQUE(organization_id, vertical_id, value)
    );
    CREATE INDEX IF NOT EXISTS idx_hierarchy_vocab_vertical ON hierarchy_dataset_vocabulary(organization_id, vertical_id);

    CREATE TABLE IF NOT EXISTS organization_audit_logs (
      id TEXT PRIMARY KEY NOT NULL, organization_id TEXT NOT NULL, actor_user_id TEXT,
      action TEXT NOT NULL, resource_type TEXT NOT NULL, resource_id TEXT, resource_name TEXT,
      details TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_org_audit_org_created ON organization_audit_logs(organization_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_org_audit_actor ON organization_audit_logs(organization_id, actor_user_id);

    CREATE TABLE IF NOT EXISTS asset_collections (
      id TEXT PRIMARY KEY NOT NULL,
      organization_id TEXT DEFAULT 'org_default' NOT NULL,
      owner_id TEXT NOT NULL,
      company_id TEXT,
      name TEXT NOT NULL,
      created_at TEXT DEFAULT (CURRENT_TIMESTAMP) NOT NULL,
      updated_at TEXT DEFAULT (CURRENT_TIMESTAMP) NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_asset_collections_org_owner ON asset_collections(organization_id, owner_id);
    CREATE TABLE IF NOT EXISTS collection_items (
      id TEXT PRIMARY KEY NOT NULL,
      collection_id TEXT NOT NULL,
      file_id TEXT NOT NULL,
      created_at TEXT DEFAULT (CURRENT_TIMESTAMP) NOT NULL,
      UNIQUE(collection_id, file_id)
    );
    CREATE INDEX IF NOT EXISTS idx_collection_items_collection ON collection_items(collection_id);
    CREATE TABLE IF NOT EXISTS file_versions (
      id TEXT PRIMARY KEY NOT NULL, organization_id TEXT NOT NULL, file_id TEXT NOT NULL,
      version INTEGER NOT NULL, storage_path TEXT NOT NULL, size INTEGER NOT NULL,
      content_type TEXT NOT NULL, created_by TEXT NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL, UNIQUE(file_id, version)
    );
    CREATE TABLE IF NOT EXISTS gdrive_version_notes (
      id TEXT PRIMARY KEY NOT NULL, organization_id TEXT NOT NULL, file_id TEXT NOT NULL,
      revision_id TEXT NOT NULL, note TEXT NOT NULL, created_by TEXT NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL, UNIQUE(organization_id, file_id, revision_id)
    );
    CREATE INDEX IF NOT EXISTS idx_gdrive_version_notes_file ON gdrive_version_notes(organization_id, file_id);
    CREATE INDEX IF NOT EXISTS idx_file_versions_org_file ON file_versions(organization_id, file_id);
    CREATE TABLE IF NOT EXISTS asset_shares (
      id TEXT PRIMARY KEY NOT NULL, organization_id TEXT NOT NULL, resource_type TEXT NOT NULL,
      resource_id TEXT NOT NULL, target_user_id TEXT NOT NULL, role TEXT DEFAULT 'view' NOT NULL,
      created_by TEXT NOT NULL, expires_at TEXT, revoked_at TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_asset_shares_target ON asset_shares(organization_id, target_user_id);
    CREATE INDEX IF NOT EXISTS idx_asset_shares_resource ON asset_shares(organization_id, resource_type, resource_id);
    CREATE TABLE IF NOT EXISTS asset_share_links (
      id TEXT PRIMARY KEY NOT NULL, organization_id TEXT NOT NULL, resource_type TEXT NOT NULL,
      resource_id TEXT NOT NULL, token TEXT NOT NULL UNIQUE, password_hash TEXT,
      allow_download INTEGER DEFAULT 1 NOT NULL, expires_at TEXT NOT NULL, revoked_at TEXT,
      created_by TEXT NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_asset_share_links_org_resource ON asset_share_links(organization_id, resource_type, resource_id);
    CREATE TABLE IF NOT EXISTS client_groups (
      id TEXT PRIMARY KEY NOT NULL, organization_id TEXT NOT NULL, name TEXT NOT NULL,
      slug TEXT NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL, UNIQUE(organization_id, slug)
    );
    CREATE INDEX IF NOT EXISTS idx_client_groups_org ON client_groups(organization_id);
    CREATE TABLE IF NOT EXISTS asset_groups (
      id TEXT PRIMARY KEY NOT NULL, organization_id TEXT NOT NULL, name TEXT NOT NULL,
      description TEXT DEFAULT '' NOT NULL, created_by TEXT NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL, UNIQUE(organization_id, name)
    );
    CREATE INDEX IF NOT EXISTS idx_asset_groups_org ON asset_groups(organization_id);
    CREATE TABLE IF NOT EXISTS asset_group_members (
      id TEXT PRIMARY KEY NOT NULL, organization_id TEXT NOT NULL, group_id TEXT NOT NULL,
      user_id TEXT NOT NULL, added_by TEXT NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,
      UNIQUE(group_id, user_id)
    );
    CREATE INDEX IF NOT EXISTS idx_asset_group_members_user ON asset_group_members(organization_id, user_id);
    CREATE TABLE IF NOT EXISTS hierarchy_naming_rules (
      id TEXT PRIMARY KEY NOT NULL, organization_id TEXT NOT NULL, vertical_id TEXT,
      template TEXT NOT NULL, max_description_len INTEGER DEFAULT 60 NOT NULL,
      enforce INTEGER DEFAULT 1 NOT NULL, updated_by TEXT,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_hierarchy_naming_org_vertical ON hierarchy_naming_rules(organization_id, vertical_id);
    CREATE TABLE IF NOT EXISTS structure_delete_challenges (
      id TEXT PRIMARY KEY NOT NULL, organization_id TEXT NOT NULL, user_id TEXT NOT NULL, node_id TEXT NOT NULL,
      code_hash TEXT NOT NULL, attempts INTEGER DEFAULT 0 NOT NULL, expires_at TEXT NOT NULL, consumed_at TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_structure_delete_challenges_user ON structure_delete_challenges(organization_id, user_id, created_at);
    CREATE TABLE IF NOT EXISTS structure_deletions (
      id TEXT PRIMARY KEY NOT NULL, organization_id TEXT NOT NULL, root_node_id TEXT NOT NULL, node_type TEXT NOT NULL,
      name TEXT NOT NULL, path TEXT NOT NULL, parent_id TEXT, bucket_name TEXT DEFAULT 'org' NOT NULL, root_folder_id TEXT,
      nodes_json TEXT NOT NULL, file_ids_json TEXT NOT NULL, counts_json TEXT NOT NULL, status TEXT DEFAULT 'pending' NOT NULL,
      deleted_by TEXT NOT NULL, deleted_at TEXT NOT NULL, restored_by TEXT, restored_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_structure_deletions_org_status ON structure_deletions(organization_id, status);
    CREATE TABLE IF NOT EXISTS organization_migrations (
      id TEXT PRIMARY KEY NOT NULL, organization_id TEXT NOT NULL, name TEXT NOT NULL, ran_at TEXT NOT NULL, details TEXT,
      UNIQUE(organization_id, name)
    );
  `);
};

const ensureColumnsExist = (db: Database.Database) => {
  const schemaDefinitions: Record<string, Record<string, string>> = {
    files: {
      duplicate_of_id: "TEXT",
      storage_path: "TEXT",
      md5: "TEXT",
      asset_metadata: "TEXT",
      tags: "TEXT",
      custom_metadata: "TEXT",
      preview: "TEXT",
      dimensions: "TEXT",
      count: "INTEGER DEFAULT 0 NOT NULL",
      parent_id: "TEXT DEFAULT 'root' NOT NULL",
      organization_id: "TEXT DEFAULT 'org_default' NOT NULL",
      department_id: "TEXT",
      hierarchy_dataset_id: "TEXT",
      source_file_id: "TEXT",
      description: "TEXT DEFAULT '' NOT NULL",
      author_id: "TEXT",
      custodian_id: "TEXT",
      processing_status: "TEXT DEFAULT 'pending_processing' NOT NULL",
      shared_count: "INTEGER DEFAULT 0 NOT NULL",
      version: "INTEGER DEFAULT 1 NOT NULL",
    },
    org_hierarchy_nodes: {
      gdrive_folder_id: "TEXT",
      client_group_id: "TEXT",
      account_owner_email: "TEXT",
      contract_ref: "TEXT",
      start_date: "TEXT",
      end_date: "TEXT",
      restricted: "INTEGER DEFAULT 0 NOT NULL",
    },
    asset_shares: { target_type: "TEXT DEFAULT 'user' NOT NULL" },
    asset_share_links: { view_count: "INTEGER DEFAULT 0 NOT NULL", download_count: "INTEGER DEFAULT 0 NOT NULL" },
    file_versions: { file_name: "TEXT", md5: "TEXT", note: "TEXT" },
    asset_collections: {
      company_id: "TEXT",
    },
    users: {
      organization_id: "TEXT DEFAULT 'org_default' NOT NULL",
      department_id: "TEXT",
      approval_status: "TEXT DEFAULT 'active' NOT NULL",
      role: "TEXT DEFAULT 'team_member' NOT NULL",
    },
    organizations: {
      status: "TEXT DEFAULT 'active' NOT NULL",
      org_type: "TEXT DEFAULT 's3' NOT NULL",
      setup_complete: "INTEGER DEFAULT 0 NOT NULL",
      features: "TEXT",
      trash_retention_days: "INTEGER DEFAULT 30 NOT NULL",
      max_upload_bytes: "INTEGER DEFAULT 5368709120 NOT NULL",
    },
    org_departments: {
      parent_id: "TEXT",
      folder_id: "TEXT",
      gdrive_folder_id: "TEXT",
    },
    nomenclatures: {
      allowed_extensions: "TEXT",
      folder_template: "TEXT",
      folder_segments: "TEXT",
    },
    user_permission_overrides: {
      all_department_access: "INTEGER DEFAULT 0 NOT NULL",
    },
    dept_invites: {
      role: "TEXT DEFAULT 'team_member' NOT NULL",
    },
    org_permissions: {
      max_count: "INTEGER",
      can_view: "INTEGER DEFAULT 1 NOT NULL",
      can_upload: "INTEGER DEFAULT 1 NOT NULL",
      can_download: "INTEGER DEFAULT 1 NOT NULL",
      can_delete: "INTEGER DEFAULT 0 NOT NULL",
      can_create_folder: "INTEGER DEFAULT 0 NOT NULL",
      can_approve_users: "INTEGER DEFAULT 0 NOT NULL",
      can_edit_nomenclature: "INTEGER DEFAULT 0 NOT NULL",
      can_share: "INTEGER DEFAULT 0 NOT NULL",
      can_rename: "INTEGER DEFAULT 0 NOT NULL",
      can_edit_metadata: "INTEGER DEFAULT 0 NOT NULL",
      can_use_rag: "INTEGER DEFAULT 0 NOT NULL",
    },
  };

  for (const [tableName, columns] of Object.entries(schemaDefinitions)) {
    try {
      const tableInfo = db.prepare(`PRAGMA table_info(${tableName})`).all() as Array<{ name: string }>;
      if (!tableInfo || tableInfo.length === 0) continue;
      const existingColumnNames = new Set(tableInfo.map((col) => col.name));
      for (const [colName, colType] of Object.entries(columns)) {
        if (!existingColumnNames.has(colName)) {
          console.log(`[SQLite AutoMigration] Adding column '${colName}' to table '${tableName}'`);
          try {
            db.prepare(`ALTER TABLE ${tableName} ADD COLUMN ${colName} ${colType}`).run();
          } catch (err: any) {
            console.error(`[SQLite AutoMigration] Failed to add column '${colName}' to '${tableName}':`, err?.message);
          }
        }
      }
    } catch (err) {
      // Ignore if table does not exist
    }
  }
};

const normalizeSqliteParam = (value: unknown): unknown => {
  if (value === undefined) return null;
  if (typeof value === "boolean") return value ? 1 : 0;
  if (value instanceof Date) return value.toISOString();
  if (
    typeof value === "object" &&
    value !== null &&
    !Buffer.isBuffer(value) &&
    !(value instanceof Uint8Array)
  ) {
    return JSON.stringify(value);
  }
  return value;
};

const wrapSqliteStatement = (stmt: Database.Statement): Database.Statement => {
  const origRun = stmt.run.bind(stmt);
  const origAll = stmt.all.bind(stmt);
  const origGet = stmt.get.bind(stmt);
  const origRaw = stmt.raw.bind(stmt);

  stmt.run = (...args: unknown[]) => origRun(...args.map(normalizeSqliteParam));
  stmt.all = (...args: unknown[]) => origAll(...args.map(normalizeSqliteParam));
  stmt.get = (...args: unknown[]) => origGet(...args.map(normalizeSqliteParam));
  stmt.raw = (...args: unknown[]) => {
    origRaw(...(args as [boolean?]));
    return stmt;
  };
  return stmt;
};

export const useSqliteDrizzle = (databasePath: string) => {
  const resolvedPath = resolve(databasePath);
  if (sqliteDrizzle && activeDatabasePath === resolvedPath) return sqliteDrizzle;
  if (sqliteDatabase && activeDatabasePath !== resolvedPath) sqliteDatabase.close();

  mkdirSync(dirname(resolvedPath), { recursive: true });
  sqliteDatabase = new Database(resolvedPath);
  sqliteDatabase.pragma("journal_mode = WAL");
  sqliteDatabase.pragma("foreign_keys = ON");
  ensureTablesExist(sqliteDatabase);
  ensureColumnsExist(sqliteDatabase);
  sqliteDatabase.exec("CREATE INDEX IF NOT EXISTS idx_org_hierarchy_gdrive_folder ON org_hierarchy_nodes(gdrive_folder_id)");

  const origPrepare = sqliteDatabase.prepare.bind(sqliteDatabase);
  sqliteDatabase.prepare = ((source: string) =>
    wrapSqliteStatement(origPrepare(source))) as Database.Database["prepare"];

  activeDatabasePath = resolvedPath;
  sqliteDrizzle = drizzle(sqliteDatabase, { schema });
  return sqliteDrizzle;
};
