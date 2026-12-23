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
      processing_status: "TEXT DEFAULT 'pending_processing' NOT NULL",
      shared_count: "INTEGER DEFAULT 0 NOT NULL",
    },
    org_hierarchy_nodes: {
      gdrive_folder_id: "TEXT",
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
