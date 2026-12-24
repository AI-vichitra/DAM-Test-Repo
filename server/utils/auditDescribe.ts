import { and, eq, inArray } from "drizzle-orm";
import { assetCollections, assetGroups, clientGroups, files, orgHierarchyNodes, users } from "~~/server/database/schema";
import { useDrizzle } from "~~/server/utils/drizzle";

/**
 * Turns raw audit events into plain language for management: a short title
 * and one sentence saying who did what, to what, and where. Names are looked
 * up in one batch; anything that no longer exists falls back to the name
 * saved with the event, or to a generic word ("a file").
 */

export type AuditCategory = "structure" | "files" | "sharing" | "collections" | "settings" | "views";

export const AUDIT_CATEGORIES: Array<{ value: AuditCategory; label: string }> = [
  { value: "structure", label: "Structure" },
  { value: "files", label: "Files and folders" },
  { value: "sharing", label: "Sharing" },
  { value: "collections", label: "Collections" },
  { value: "settings", label: "Settings" },
  { value: "views", label: "Views and downloads" },
];

type RawEvent = {
  id: string;
  action: string;
  resourceType: string;
  resourceId?: string | null;
  resourceName?: string | null;
  details?: Record<string, any> | null;
  actorName?: string | null;
  actorEmail?: string | null;
};

const STRUCTURE_TYPES = ["vertical", "company", "project", "dataset"] as const;
const TYPE_WORD: Record<string, string> = { vertical: "vertical", company: "company", project: "project", dataset: "data set" };
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

export function auditCategory(action: string): AuditCategory {
  if (action === "asset_preview" || action === "asset_download") return "views";
  if (action.startsWith("asset_share_") || action.startsWith("public_share_") || action.startsWith("external_")) return "sharing";
  if (action.startsWith("collection_")) return "collections";
  if (action.startsWith("naming_rule_") || action === "org_file_settings_update") return "settings";
  if (action.startsWith("dataset_vocabulary_") || STRUCTURE_TYPES.some((type) => action.startsWith(`${type}_`))) return "structure";
  return "files";
}

/** SQL-free category test, also used to filter the list. */
export const matchesCategory = (action: string, category?: string | null) => !category || auditCategory(action) === category;

const collectIds = (events: RawEvent[]) => {
  const ids = new Set<string>();
  const add = (value: unknown) => { if (typeof value === "string" && value && value.length <= 64) ids.add(value); };
  for (const event of events) {
    const d = event.details || {};
    add(event.resourceId);
    if (event.action.startsWith("naming_rule_")) add(event.resourceName);
    if (event.action === "external_download") add(event.resourceName);
    for (const key of ["parentId", "fromParentId", "toParentId", "destinationFolderId", "sourceId", "fileId", "companyId", "targetId", "fromGroupId", "toGroupId", "folderId"]) add(d[key]);
    if (Array.isArray(d.fileIds)) d.fileIds.slice(0, 3).forEach(add);
  }
  return [...ids];
};

type Lookup = {
  node: Map<string, { name: string; nodeType: string }>;
  file: Map<string, { name: string; path: string; type: string }>;
  collection: Map<string, string>;
  person: Map<string, string>;
  group: Map<string, string>;
  clientGroup: Map<string, string>;
};

async function loadNames(organizationId: string, events: RawEvent[]): Promise<Lookup> {
  const ids = collectIds(events);
  const lookup: Lookup = { node: new Map(), file: new Map(), collection: new Map(), person: new Map(), group: new Map(), clientGroup: new Map() };
  if (!ids.length) return lookup;
  const db = useDrizzle();
  for (let i = 0; i < ids.length; i += 400) {
    const part = ids.slice(i, i + 400);
    const [nodes, fileRows, collections, people, groups, cgroups] = await Promise.all([
      db.select({ id: orgHierarchyNodes.id, name: orgHierarchyNodes.name, nodeType: orgHierarchyNodes.nodeType }).from(orgHierarchyNodes).where(and(eq(orgHierarchyNodes.organizationId, organizationId), inArray(orgHierarchyNodes.id, part))),
      db.select({ id: files.id, name: files.name, path: files.path, type: files.type }).from(files).where(and(eq(files.organizationId, organizationId), inArray(files.id, part))),
      db.select({ id: assetCollections.id, name: assetCollections.name }).from(assetCollections).where(inArray(assetCollections.id, part)),
      db.select({ id: users.id, name: users.name, email: users.email }).from(users).where(inArray(users.id, part)),
      db.select({ id: assetGroups.id, name: assetGroups.name }).from(assetGroups).where(inArray(assetGroups.id, part)),
      db.select({ id: clientGroups.id, name: clientGroups.name }).from(clientGroups).where(inArray(clientGroups.id, part)),
    ]);
    nodes.forEach((row) => lookup.node.set(row.id, { name: row.name, nodeType: row.nodeType }));
    fileRows.forEach((row) => lookup.file.set(row.id, { name: row.name, path: row.path, type: row.type }));
    collections.forEach((row) => lookup.collection.set(row.id, row.name));
    people.forEach((row) => lookup.person.set(row.id, row.name || row.email));
    groups.forEach((row) => lookup.group.set(row.id, row.name));
    cgroups.forEach((row) => lookup.clientGroup.set(row.id, row.name));
  }
  return lookup;
}

const q = (name: string) => `“${name}”`;

const formatBytes = (bytes: unknown) => {
  const value = Number(bytes);
  if (!Number.isFinite(value) || value <= 0) return "";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const index = Math.min(units.length - 1, Math.floor(Math.log(value) / Math.log(1024)));
  return `${(value / 1024 ** index).toFixed(index ? 1 : 0)} ${units[index]}`;
};

const formatDate = (value: unknown) => {
  if (!value) return "";
  const date = new Date(String(value));
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
};

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "org/Real Estate/Emaar/Brief/x.pdf" -> "Real Estate / Emaar / Brief" */
const locationOf = (path?: string | null, includeSelf = false) => {
  const parts = String(path || "").split("/").filter(Boolean);
  if (parts[0] === "org" || parts[0] === "personal") parts.shift();
  if (!includeSelf) parts.pop();
  return parts.join(" / ");
};

const ROLE_WORD: Record<string, string> = { view: "can view", viewer: "can view", download: "can download", edit: "can edit", editor: "can edit", manage: "can manage" };
const META_WORD: Record<string, string> = {
  restricted: "restricted access", accountOwnerEmail: "account owner", contractRef: "contract reference",
  startDate: "start date", endDate: "end date", kind: "vertical kind",
};
const FILE_FIELD_WORD: Record<string, string> = {
  tags: "tags", description: "description", customMetadata: "custom fields", authorId: "author",
  custodianId: "custodian", name: "name", assetMetadata: "details", sourceFileId: "source file link",
  hierarchyDatasetId: "data set", departmentId: "department",
};
const KIND_WORD: Record<string, string> = { client_facing: "Client facing", internal: "Internal" };

const friendlyTemplate = (template: unknown) => String(template || "")
  .replace(/\{company\}/g, "Company").replace(/\{project\}/g, "Project").replace(/\{dataset\}/g, "Dataset")
  .replace(/\{description\}/g, "Name").replace(/\{version\}/g, "1");

const metaValue = (key: string, value: unknown) => {
  if (key === "restricted") return value === true ? "on" : "off";
  if (key === "kind") return KIND_WORD[String(value)] || String(value || "none");
  if (key === "startDate" || key === "endDate") return formatDate(value) || "cleared";
  const text = String(value ?? "").trim();
  return text ? q(text) : "cleared";
};

export async function describeAuditEvents<T extends RawEvent>(organizationId: string, events: T[]) {
  const names = await loadNames(organizationId, events);
  const nodeName = (id: unknown) => (typeof id === "string" && names.node.get(id)?.name) || "";
  const fileName = (id: unknown) => (typeof id === "string" && names.file.get(id)?.name) || "";
  const itemName = (event: RawEvent) => {
    const id = event.resourceId || "";
    return names.file.get(id)?.name || names.collection.get(id) || names.node.get(id)?.name
      || (event.resourceName && event.resourceName !== id ? event.resourceName : "");
  };
  const listNames = (ids: unknown, saved: unknown) => {
    const list = Array.isArray(ids) ? ids : [];
    const known = Array.isArray(saved) && saved.length ? saved.map(String) : list.map(fileName).filter(Boolean);
    const total = list.length || known.length;
    const shown = known.slice(0, 2).map(q).join(", ");
    if (!shown) return count(total, "item");
    return total > 2 ? `${shown} and ${count(total - 2, "more item")}` : shown;
  };

  return events.map((event) => {
    const d = (event.details || {}) as Record<string, any>;
    const who = event.actorName || event.actorEmail || (event.action.startsWith("external_") ? "Someone with the public link" : "The system");
    const name = itemName(event);
    const category = auditCategory(event.action);
    let title = "";
    let summary = "";

    // Structure: <type>_<verb>
    const structureType = STRUCTURE_TYPES.find((type) => event.action.startsWith(`${type}_`) && !event.action.startsWith("dataset_vocabulary_"));
    if (structureType) {
      const word = TYPE_WORD[structureType];
      const verb = event.action.slice(structureType.length + 1);
      const label = q(event.resourceName || name || word);
      switch (verb) {
        case "create": {
          const parent = nodeName(d.parentId);
          title = `${capital(word)} added`;
          summary = `${who} added the ${word} ${label}${parent ? ` under ${q(parent)}` : ""}.`;
          break;
        }
        case "rename":
          title = `${capital(word)} renamed`;
          summary = `${who} renamed the ${word} ${q(String(d.oldName || "?"))} to ${label}${Number(d.generatedFileNamesRenamed) > 0 ? `, and ${count(Number(d.generatedFileNamesRenamed), "file name")} were updated to match` : ""}.`;
          break;
        case "move": {
          const from = nodeName(d.fromParentId);
          const to = nodeName(d.toParentId);
          title = `${capital(word)} moved`;
          summary = `${who} moved the ${word} ${label}${from ? ` from ${q(from)}` : ""}${to ? ` to ${q(to)}` : ""}, with its folders and files.`;
          break;
        }
        case "metadata_update": {
          title = `${capital(word)} details changed`;
          const changes = d.changes && typeof d.changes === "object" ? d.changes as Record<string, { to: unknown }> : null;
          const parts = changes
            ? Object.entries(changes).map(([key, change]) => `${META_WORD[key] || key} set to ${metaValue(key, change?.to)}`)
            : Object.keys(d).filter((key) => META_WORD[key]).map((key) => `${META_WORD[key]} set to ${metaValue(key, d[key])}`);
          summary = parts.length ? `${who} updated the ${word} ${label}: ${parts.join(", ")}.` : `${who} updated the details of the ${word} ${label}.`;
          break;
        }
        case "activate":
          title = `${capital(word)} turned on`;
          summary = `${who} turned the ${word} ${label} back on, so files can be added to it again.`;
          break;
        case "deactivate":
          title = `${capital(word)} turned off`;
          summary = `${who} turned off the ${word} ${label}. Existing files stay, but nothing new can be added.`;
          break;
        case "client_group_update": {
          const to = names.clientGroup.get(String(d.toGroupId || "")) || "";
          const from = names.clientGroup.get(String(d.fromGroupId || "")) || "";
          title = "Client group changed";
          summary = to ? `${who} put the ${word} ${label} in the client group ${q(to)}.` : `${who} removed the ${word} ${label} from the client group${from ? ` ${q(from)}` : ""}.`;
          break;
        }
        case "folder_link":
          title = "Storage folder changed";
          summary = d.folderId
            ? `${who} linked the ${word} ${label} to the folder ${q(locationOf(names.file.get(String(d.folderId))?.path, true) || "chosen folder")}.`
            : `${who} unlinked the storage folder of the ${word} ${label}.`;
          break;
        case "delete": {
          const files = Number(d.files) || 0;
          title = `${capital(word)} deleted`;
          if (d.reason === "company_dataset_cleanup") {
            summary = `The system removed the empty standard data set ${label}${d.path ? ` (${d.path})` : ""}. Companies now get data sets only when someone adds them; it can be restored from Recently deleted.`;
            break;
          }
          summary = `${who} deleted the ${word} ${label}${d.path ? ` (${d.path})` : ""}${files ? ` with ${count(files, "file")}` : ""}.${files ? " The files went to Trash and it can be restored." : " It held no files."}${d.verified ? " Confirmed with an email code." : ""}`;
          break;
        }
        case "restore":
          title = `${capital(word)} restored`;
          summary = `${who} restored the ${word} ${label} with its folders and files. Everything is back where it was.`;
          break;
        default:
          title = `${capital(word)} ${verb.replace(/_/g, " ")}`;
          summary = `${who} changed the ${word} ${label}.`;
      }
      return { ...event, category, title, summary };
    }

    const file = event.resourceId ? names.file.get(event.resourceId) : undefined;
    const thing = file?.type === "folder" || event.resourceType === "folder" ? "folder" : "file";
    const label = q(name || `a ${thing}`);
    const where = locationOf(file?.path);
    switch (event.action) {
      // Files and folders
      case "asset_upload":
        title = "File uploaded";
        summary = `${who} uploaded ${label}${formatBytes(d.size) ? ` (${formatBytes(d.size)})` : ""}${where ? ` to ${where}` : ""}.${d.renamed ? " The name was taken, so it was saved as a numbered copy." : ""}${d.duplicateOfId ? " The same content already existed elsewhere." : ""}`;
        break;
      case "asset_version_upload":
        title = "New version uploaded";
        summary = `${who} uploaded version ${d.version || "?"} of ${label}.${d.note ? ` Note: ${q(String(d.note))}.` : ""}`;
        break;
      case "asset_version_restore":
        title = "Older version brought back";
        summary = `${who} brought back ${d.restoredVersion ? `version ${d.restoredVersion}` : "an older version"} of ${label}${d.resultingVersion ? `, saved as version ${d.resultingVersion}` : ""}.`;
        break;
      case "asset_rename":
        title = `${capital(thing)} renamed`;
        summary = `${who} renamed ${q(String(d.oldName || "?"))} to ${label}.`;
        break;
      case "asset_move": {
        const dest = names.file.get(String(d.destinationFolderId || ""));
        const renamed = Number(d.renamedCount || 0);
        const own = Array.isArray(d.renames) && thing === "file" ? d.renames[0] : null;
        title = d.undo ? `${capital(thing)} move undone` : `${capital(thing)} moved`;
        summary = d.undo
          ? `${who} undid a move and put ${label} back${dest ? ` in ${locationOf(dest.path, true)}` : ""}${renamed ? " with its old name" : ""}.`
          : `${who} moved ${own ? q(String(own.oldName)) : label}${dest ? ` to ${locationOf(dest.path, true)}` : ""}.${own ? ` It was renamed to ${q(String(own.newName))} to match the data set.` : renamed ? ` ${renamed} file(s) inside were renamed to match the data set.` : ""}`;
        break;
      }
      case "asset_copy":
        title = "File copied";
        summary = `${who} made a copy of ${q(fileName(d.sourceId) || "a file")}${name ? ` named ${q(name)}` : ""}.`;
        break;
      case "asset_trash":
        title = "Moved to Trash";
        summary = `${who} moved ${listNames(d.fileIds, d.names)} to Trash.`;
        break;
      case "asset_purge":
        title = "Permanently deleted";
        summary = `${who} permanently deleted ${listNames(d.fileIds, d.names)} from Trash. This cannot be undone.`;
        break;
      case "asset_restore":
        title = "Restored from Trash";
        summary = `${who} restored ${listNames(d.fileIds, d.names)} from Trash.`;
        break;
      case "asset_metadata_update": {
        const fields = (Array.isArray(d.fields) ? d.fields : []).map((key: string) => FILE_FIELD_WORD[key] || key.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase());
        title = "File details changed";
        summary = `${who} changed the ${fields.length ? fields.join(", ") : "details"} of ${label}.`;
        break;
      }
      case "folder_create":
        title = "Folder created";
        summary = `${who} created the folder ${label}${locationOf(d.path || file?.path) ? ` in ${locationOf(d.path || file?.path)}` : ""}.`;
        break;
      case "trash_retention_purge":
        title = "Trash emptied automatically";
        summary = `${count(Array.isArray(d.fileIds) ? d.fileIds.length : 0, "item")} older than ${d.retentionDays || "the set number of"} days ${Array.isArray(d.fileIds) && d.fileIds.length === 1 ? "was" : "were"} removed from Trash for good.`;
        break;
      // Views
      case "asset_preview":
        title = "File viewed";
        summary = `${who} opened ${label}.`;
        break;
      case "asset_download":
        title = "File downloaded";
        summary = `${who} downloaded ${label}.`;
        break;
      // Sharing
      case "asset_share_create": {
        const people = Number(d.users) || 0;
        const groups = Number(d.groups) || 0;
        const withWhom = [people ? count(people, "person", "people") : "", groups ? count(groups, "group") : ""].filter(Boolean).join(" and ") || "others";
        title = "Shared with people";
        summary = `${who} shared ${label} with ${withWhom} (${ROLE_WORD[String(d.role)] || String(d.role || "view")})${formatDate(d.expiresAt) ? ` until ${formatDate(d.expiresAt)}` : ""}.`;
        break;
      }
      case "asset_share_update":
        title = "Sharing changed";
        summary = `${who} changed access to ${label}: ${ROLE_WORD[String(d.role)] || String(d.role || "view")}${formatDate(d.expiresAt) ? ` until ${formatDate(d.expiresAt)}` : ", no end date"}.`;
        break;
      case "asset_share_revoke": {
        const target = d.targetType === "group" ? names.group.get(String(d.targetId || "")) : names.person.get(String(d.targetId || ""));
        title = "Access removed";
        summary = `${who} removed ${target ? `${q(target)}’s` : "someone’s"} access to ${label}.`;
        break;
      }
      case "public_share_create": {
        const extras = [formatDate(d.expiresAt) ? `expires ${formatDate(d.expiresAt)}` : "", d.passwordProtected ? "password protected" : "no password", d.allowDownload === false ? "view only" : "downloads allowed"].filter(Boolean).join(", ");
        title = "Public link created";
        summary = `${who} created a public link to ${label} (${extras}).`;
        break;
      }
      case "public_share_update":
        title = "Public link changed";
        summary = `${who} changed the public link to ${label}${formatDate(d.expiresAt) ? `; it now expires ${formatDate(d.expiresAt)}` : ""}.`;
        break;
      case "public_share_revoke":
        title = "Public link turned off";
        summary = `${who} turned off the public link to ${label}. It no longer works.`;
        break;
      case "external_preview":
        title = "Public link opened";
        summary = `Someone outside the organization opened the public link to ${label}.`;
        break;
      case "external_download":
        title = "Downloaded via public link";
        summary = `Someone outside the organization downloaded ${q(fileName(d.fileId) || fileName(event.resourceName) || name || "a file")} using a public link.`;
        break;
      // Collections
      case "collection_create": {
        const company = nodeName(d.companyId);
        title = "Collection created";
        summary = `${who} created the collection ${label}${company ? ` for ${q(company)}` : ""}.`;
        break;
      }
      case "collection_rename":
        title = "Collection renamed";
        summary = `${who} renamed a collection to ${label}.`;
        break;
      case "collection_items_add":
        title = "Added to a collection";
        summary = `${who} added ${listNames(d.fileIds, d.names)} to the collection ${label}.`;
        break;
      case "collection_delete":
        title = "Collection deleted";
        summary = `${who} deleted the collection ${q(name || "a collection")}.`;
        break;
      // Settings
      case "naming_rule_update": {
        const scope = event.resourceName && event.resourceName !== "default" ? `the vertical ${q(nodeName(event.resourceName) || "a vertical")}` : "the whole organization";
        title = "File naming rule changed";
        summary = `${who} set the file naming rule for ${scope} to ${friendlyTemplate(d.template)}${d.enforce === false ? " (suggested only)" : " (required)"}.`;
        break;
      }
      case "naming_rule_delete": {
        const vertical = event.resourceName && event.resourceName !== "default" ? nodeName(event.resourceName) : "";
        title = "File naming rule removed";
        summary = vertical ? `${who} removed the naming rule for ${q(vertical)}; it now follows the organization rule.` : `${who} removed the organization’s file naming rule.`;
        break;
      }
      case "org_file_settings_update": {
        const parts = [
          d.trashRetentionDays !== undefined ? (Number(d.trashRetentionDays) > 0 ? `Trash keeps items for ${d.trashRetentionDays} days` : "Trash keeps items until emptied by hand") : "",
          d.maxUploadBytes !== undefined ? `the largest allowed upload is ${formatBytes(d.maxUploadBytes)}` : "",
        ].filter(Boolean);
        title = "File settings changed";
        summary = `${who} changed the file settings: ${parts.join(", ") || "updated"}.`;
        break;
      }
      case "dataset_vocabulary_add":
      case "dataset_vocabulary_activate":
      case "dataset_vocabulary_deactivate": {
        const vertical = nodeName(event.resourceId);
        const created = Number(d.foldersCreated) || 0;
        const off = event.action.endsWith("deactivate");
        title = event.action.endsWith("add") ? "Standard data set added" : off ? "Standard data set turned off" : "Standard data set turned on";
        summary = off
          ? `${who} stopped adding ${q(event.resourceName || "a data set")} to new projects${vertical ? ` in ${q(vertical)}` : ""}. Existing data sets were kept.`
          : `${who} ${event.action.endsWith("add") ? "added" : "turned on"} ${q(event.resourceName || "a data set")} as a standard data set${vertical ? ` for ${q(vertical)}` : ""}${created ? `; it was created in ${count(created, "project")}` : ""}.`;
        break;
      }
      default:
        title = capital(event.action.replace(/_/g, " "));
        summary = `${who} ${event.action.replace(/_/g, " ")}${name ? ` ${q(name)}` : ""}.`;
    }
    return { ...event, category, title, summary };
  });
}
