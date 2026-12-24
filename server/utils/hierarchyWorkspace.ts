import { and, eq, inArray, isNull } from "drizzle-orm";
import { files, orgHierarchyNodes } from "~~/server/database/schema";
import { useDrizzle } from "~~/server/utils/drizzle";
import { getOrgFeatures } from "~~/server/utils/db";
import { createHierarchyStorageFolder } from "~~/server/utils/hierarchyStorage";
import { refreshHierarchyDatasetAssignments } from "~~/server/utils/hierarchyDataset";
import { ensureDatasetFolderForContainer, missingVocabularyFor } from "~~/server/utils/hierarchyVocabulary";
import { hasMinRole } from "~~/shared/constants/roles";
import { runCompanyDatasetCleanupOnce } from "~~/server/utils/companyDatasetCleanup";

/**
 * DAM_V2 workflow: All assets mirrors the organization structure
 * (vertical > company > project > dataset). Structure folders are created and
 * managed from Governance & Admin > Structure; assets and sub-folders can only
 * be added inside a dataset folder.
 */

export type HierarchyNodeType = "vertical" | "company" | "project" | "dataset";
export type PlacementLevel = "root" | HierarchyNodeType | "inside_dataset" | "unstructured";

type NodeRow = typeof orgHierarchyNodes.$inferSelect;

const ORDER: HierarchyNodeType[] = ["vertical", "company", "project", "dataset"];

const isActive = (node: Pick<NodeRow, "status">) => !node.status || node.status === "active";

/** Structure rules apply to local-storage orgs that have the hierarchy feature on. */
export async function isStructureEnforced(user: any, organizationId: string) {
  if (user?.orgType === "gdrive") return false;
  const features: any = await getOrgFeatures(organizationId);
  return features?.hierarchy !== false;
}

/**
 * Create any missing storage folders for structure nodes and the vocabulary
 * datasets under each company and project. Returns counts of what it created.
 */
export async function syncHierarchyWorkspace(user: any, organizationId: string) {
  const db = useDrizzle();
  const shouldUseDrive = user?.orgType === "gdrive";
  // Companies no longer get standard data sets automatically: once per
  // organization, remove the empty ones that were created that way.
  if (!shouldUseDrive) await runCompanyDatasetCleanupOnce(organizationId);
  let nodes = await db.select().from(orgHierarchyNodes).where(eq(orgHierarchyNodes.organizationId, organizationId));
  const byId = new Map(nodes.map((node) => [node.id, node]));
  let linked = 0;

  const linkFolders = async () => {
    for (const nodeType of ORDER) {
      for (const node of [...byId.values()].filter((item) => item.nodeType === nodeType)) {
        const parent = node.parentId ? byId.get(node.parentId) : null;
        if (node.parentId && !parent) continue;
        const currentId = shouldUseDrive ? node.gdriveFolderId : node.folderId;
        if (currentId) {
          if (shouldUseDrive) continue;
          const [existingFolder] = await db.select({ id: files.id }).from(files).where(and(
            eq(files.id, currentId), eq(files.organizationId, organizationId),
            eq(files.type, "folder"), isNull(files.deletedAt),
          )).limit(1);
          if (existingFolder) continue;
        }
        const storageFolder = await createHierarchyStorageFolder(user, node.name, parent);
        const [updated] = await db.update(orgHierarchyNodes).set({ ...storageFolder, updatedAt: new Date() })
          .where(and(eq(orgHierarchyNodes.id, node.id), eq(orgHierarchyNodes.organizationId, organizationId))).returning();
        byId.set(node.id, updated);
        linked += 1;
      }
    }
  };

  await linkFolders();

  // Projects created before datasets were automatic have none. Only fill
  // those in: a project that has datasets keeps exactly what the admin left,
  // so a deliberately deleted dataset does not come back. Companies are never
  // filled: the panel offers the standard names as suggestions.
  let datasetsCreated = 0;
  const hasDatasetChild = new Set([...byId.values()].filter((node) => node.nodeType === "dataset" && node.parentId).map((node) => node.parentId!));
  // `datasetsSeeded` is set once an admin deletes a data set from the container.
  for (const container of [...byId.values()].filter((node) => node.nodeType === "project" && isActive(node) && !hasDatasetChild.has(node.id) && (node.metadata as any)?.datasetsSeeded !== true)) {
    const verticalId = container.nodeType === "company"
      ? container.parentId
      : (container.parentId ? byId.get(container.parentId)?.parentId : null);
    if (!verticalId || !byId.has(verticalId)) continue;
    datasetsCreated += await ensureDatasetFolderForContainer(user, organizationId, verticalId, container);
  }

  if (linked || datasetsCreated) {
    await refreshHierarchyDatasetAssignments(organizationId);
  }
  nodes = [...byId.values()];
  return { linked, datasetsCreated, total: nodes.length };
}

const lastSync = new Map<string, number>();

/** Throttled, best-effort sync used when All assets is opened. */
export async function ensureHierarchyWorkspace(user: any, organizationId: string, options: { force?: boolean } = {}) {
  const now = Date.now();
  if (!options.force && now - (lastSync.get(organizationId) || 0) < 30_000) return null;
  lastSync.set(organizationId, now);
  try {
    return await syncHierarchyWorkspace(user, organizationId);
  } catch (error) {
    console.error("[hierarchy] could not sync structure folders", error);
    return null;
  }
}

/** Map of storage folder id -> structure node, for the organization. */
export async function getHierarchyFolderMap(organizationId: string) {
  const nodes = await useDrizzle().select().from(orgHierarchyNodes).where(eq(orgHierarchyNodes.organizationId, organizationId));
  const map = new Map<string, NodeRow>();
  for (const node of nodes) if (node.folderId) map.set(node.folderId, node);
  return { nodes, byFolderId: map };
}

export type FolderPlacement = {
  enforced: boolean;
  hasStructure: boolean;
  level: PlacementLevel;
  node: { id: string; name: string; nodeType: string; status: string | null } | null;
  dataset: { id: string; name: string; folderId: string | null; active: boolean } | null;
  trail: Array<{ id: string; name: string; nodeType: string; folderId: string | null }>;
  datasets: Array<{ id: string; name: string; folderId: string | null }>;
  canUpload: boolean;
  canCreateFolder: boolean;
  /** Company level: admins create the company's own data sets (suggestions or New folder). */
  canCreateDataset: boolean;
  /** Company level: standard data set names the company does not have yet. */
  suggestions: Array<{ value: string; label: string }>;
  message: string | null;
};

const LEVEL_HINT: Record<string, string> = {
  root: "Use Upload files to choose a company or project and a data set, or open a vertical to browse.",
  vertical: "Upload files and New folder ask which company or project and data set to use.",
  company: "Open a data set below, add a suggested one, or use New folder to create your own. Upload files can also go to one of its projects.",
  project: "Upload files and New folder ask which data set to use, or open one of the datasets below.",
  unstructured: "This folder is outside the DAM structure. Move its contents into a dataset to keep them organized.",
};

/** Where a folder sits in the structure and what may be added there. */
export async function getFolderPlacement(user: any, organizationId: string, folderId: string | null | undefined): Promise<FolderPlacement> {
  const enforced = await isStructureEnforced(user, organizationId);
  const db = useDrizzle();
  const { nodes, byFolderId } = await getHierarchyFolderMap(organizationId);
  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const hasStructure = nodes.some((node) => node.nodeType === "dataset" && isActive(node));

  const trailFor = (node: NodeRow | undefined) => {
    const out: FolderPlacement["trail"] = [];
    const seen = new Set<string>();
    let current = node;
    while (current && !seen.has(current.id)) {
      seen.add(current.id);
      out.unshift({ id: current.id, name: current.name, nodeType: current.nodeType, folderId: current.folderId });
      current = current.parentId ? nodeById.get(current.parentId) : undefined;
    }
    return out;
  };
  const childDatasets = (node: NodeRow) => nodes
    .filter((child) => child.parentId === node.id && child.nodeType === "dataset" && isActive(child))
    .map((child) => ({ id: child.id, name: child.name, folderId: child.folderId }));

  const result = (level: PlacementLevel, node: NodeRow | undefined, dataset: NodeRow | undefined): FolderPlacement => {
    // A dataset is usable only if it and every level above it are active.
    const datasetActive = !!dataset && trailFor(dataset).every((item) => {
      const trailNode = nodeById.get(item.id);
      return !trailNode || isActive(trailNode);
    });
    const inDataset = level === "dataset" || level === "inside_dataset";
    const allowed = !enforced || (inDataset && datasetActive);
    let message: string | null = null;
    if (enforced && !allowed) {
      if (!hasStructure) message = "Set up your DAM structure first: create a vertical, company and project in Governance & Admin > Structure. Files are added inside their datasets.";
      else if (inDataset && !datasetActive) message = "This dataset (or the company, project or vertical above it) is inactive, so nothing can be added to it.";
      else message = LEVEL_HINT[level] || null;
    }
    return {
      enforced,
      hasStructure,
      level,
      node: node ? { id: node.id, name: node.name, nodeType: node.nodeType, status: node.status } : null,
      dataset: dataset ? { id: dataset.id, name: dataset.name, folderId: dataset.folderId, active: datasetActive } : null,
      trail: trailFor(dataset || node),
      datasets: node && (node.nodeType === "company" || node.nodeType === "project") ? childDatasets(node) : [],
      canUpload: allowed,
      canCreateFolder: allowed,
      canCreateDataset: false,
      suggestions: [],
      message,
    };
  };

  if (!folderId || folderId === "root") return result("root", undefined, undefined);

  const direct = byFolderId.get(folderId);
  if (direct) {
    const placement = result(direct.nodeType as PlacementLevel, direct, direct.nodeType === "dataset" ? direct : undefined);
    if (direct.nodeType === "company" && enforced) {
      const verticalId = direct.parentId;
      const vertical = verticalId ? nodeById.get(verticalId) : undefined;
      placement.canCreateDataset = hasMinRole(user?.role, "admin") && isActive(direct) && (!vertical || isActive(vertical));
      placement.suggestions = verticalId ? await missingVocabularyFor(organizationId, verticalId, direct.id) : [];
    }
    return placement;
  }

  // Walk up the storage folders to the nearest structure folder.
  let currentId: string | null = folderId;
  const visited = new Set<string>();
  while (currentId && currentId !== "root" && !visited.has(currentId)) {
    visited.add(currentId);
    const node = byFolderId.get(currentId);
    if (node) {
      if (node.nodeType === "dataset") return result("inside_dataset", node, node);
      // A plain folder directly under a vertical/company/project.
      return result("unstructured", node, undefined);
    }
    const [current] = await db.select({ parentId: files.parentId }).from(files).where(and(
      eq(files.id, currentId), eq(files.organizationId, organizationId),
      eq(files.type, "folder"), isNull(files.deletedAt),
    )).limit(1);
    currentId = current?.parentId || null;
  }
  return result("unstructured", undefined, undefined);
}

/**
 * Server guard: throws 409 unless new assets or folders may go into `parentId`.
 * Returns the dataset id the destination belongs to (or null when not enforced).
 */
export async function requireStructuredDestination(user: any, organizationId: string, parentId: string | null | undefined, action: "upload" | "folder" | "move" | "copy") {
  const placement = await getFolderPlacement(user, organizationId, parentId);
  if (placement.canUpload) return placement.dataset?.id || null;
  const verb = action === "folder" ? "create folders" : action === "move" ? "move items" : action === "copy" ? "copy items" : "upload files";
  throw createError({
    status: 409,
    message: placement.message ? `You can only ${verb} inside a dataset. ${placement.message}` : `You can only ${verb} inside a dataset.`,
    data: { status: "structure_required", level: placement.level, hasStructure: placement.hasStructure },
  });
}

/** Server guard: structure folders are renamed, moved and deleted from Structure, not the file browser. */
export async function assertNotStructureFolders(user: any, organizationId: string, ids: string[], action: "rename" | "move" | "delete") {
  if (!ids.length || !(await isStructureEnforced(user, organizationId))) return;
  const rows = await useDrizzle().select({ id: orgHierarchyNodes.id, name: orgHierarchyNodes.name, nodeType: orgHierarchyNodes.nodeType })
    .from(orgHierarchyNodes).where(and(
      eq(orgHierarchyNodes.organizationId, organizationId),
      inArray(orgHierarchyNodes.folderId, ids.map(String)),
    ));
  if (!rows.length) return;
  const first = rows[0];
  throw createError({
    status: 409,
    message: `'${first.name}' is a ${first.nodeType} folder from the DAM structure. ${action === "delete" ? "Delete" : action === "move" ? "Move" : "Rename"} it in Governance & Admin > Structure.`,
    data: { status: "structure_folder", nodeType: first.nodeType, nodeId: first.id },
  });
}

export type DestinationDataset = { id: string; name: string; folderId: string };
export type DestinationContainer = {
  id: string;
  nodeType: "company" | "project";
  name: string;
  label: string;
  verticalId: string;
  verticalName: string;
  companyId: string;
  projectId: string | null;
  restricted: boolean;
  datasets: DestinationDataset[];
};
export type UploadDestinations = {
  enforced: boolean;
  hasStructure: boolean;
  containers: DestinationContainer[];
  /** Company level: admins can add the company's own data sets. */
  canCreateDataset: boolean;
  /** Pre-selection from the folder that is open. */
  current: {
    level: PlacementLevel;
    verticalId: string | null;
    containerId: string | null;
    datasetId: string | null;
    /** A sub-folder inside a dataset ("Current folder"), when that is where the user is. */
    folder: { id: string; name: string; datasetId: string } | null;
    /** The open company has no data sets of its own (only its projects do). */
    companyWithoutDatasets: { id: string; name: string } | null;
  };
};

/**
 * Every company and project (DAM_V2 "Destination") with its active datasets.
 * Uploads and new folders pick a container and a dataset; the result is always
 * that dataset's folder (or a folder inside it). Access filtering belongs here.
 */
export async function getUploadDestinations(user: any, organizationId: string, folderId: string | null | undefined): Promise<UploadDestinations> {
  const placement = await getFolderPlacement(user, organizationId, folderId);
  const nodes = await useDrizzle().select().from(orgHierarchyNodes).where(eq(orgHierarchyNodes.organizationId, organizationId));
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const active = nodes.filter((node) => isActive(node) && node.folderId);
  const datasetsOf = (parentId: string) => active
    .filter((node) => node.nodeType === "dataset" && node.parentId === parentId)
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((node) => ({ id: node.id, name: node.name, folderId: node.folderId! }));

  const containers: DestinationContainer[] = [];
  const verticals = active.filter((node) => node.nodeType === "vertical").sort((a, b) => a.name.localeCompare(b.name));
  for (const vertical of verticals) {
    const companies = active.filter((node) => node.nodeType === "company" && node.parentId === vertical.id).sort((a, b) => a.name.localeCompare(b.name));
    for (const company of companies) {
      containers.push({
        id: company.id, nodeType: "company", name: company.name, label: `${vertical.name} ▸ ${company.name}`,
        verticalId: vertical.id, verticalName: vertical.name, companyId: company.id, projectId: null,
        restricted: false, datasets: datasetsOf(company.id),
      });
      const projects = active.filter((node) => node.nodeType === "project" && node.parentId === company.id).sort((a, b) => a.name.localeCompare(b.name));
      for (const project of projects) {
        containers.push({
          id: project.id, nodeType: "project", name: project.name,
          label: `${vertical.name} ▸ ${company.name} ▸ ${project.name}${project.restricted ? " (Restricted)" : ""}`,
          verticalId: vertical.id, verticalName: vertical.name, companyId: company.id, projectId: project.id,
          restricted: !!project.restricted, datasets: datasetsOf(project.id),
        });
      }
    }
  }
  const usable = containers.filter((container) => container.datasets.length > 0);

  // Work out what to pre-select.
  const trail = placement.trail;
  const findTrail = (type: string) => trail.find((item) => item.nodeType === type) || null;
  const datasetNode = placement.dataset ? byId.get(placement.dataset.id) : undefined;
  const containerNode = datasetNode?.parentId ? byId.get(datasetNode.parentId)
    : (placement.node && (placement.node.nodeType === "company" || placement.node.nodeType === "project") ? byId.get(placement.node.id) : undefined);
  const verticalId = findTrail("vertical")?.id || null;
  let containerId = containerNode && usable.some((item) => item.id === containerNode.id) ? containerNode.id : null;
  const companyWithoutDatasets = containerNode && containerNode.nodeType === "company" && !containerId ? { id: containerNode.id, name: containerNode.name } : null;
  // A company without data sets of its own: pre-select one of its projects.
  if (!containerId && companyWithoutDatasets) containerId = usable.find((item) => item.companyId === companyWithoutDatasets.id)?.id || null;
  if (!containerId && verticalId) containerId = usable.find((item) => item.verticalId === verticalId)?.id || null;

  let folder: UploadDestinations["current"]["folder"] = null;
  if (placement.level === "inside_dataset" && placement.dataset && folderId) {
    const [row] = await useDrizzle().select({ id: files.id, name: files.name }).from(files).where(and(
      eq(files.id, folderId), eq(files.organizationId, organizationId), isNull(files.deletedAt),
    )).limit(1);
    if (row) folder = { id: row.id, name: row.name, datasetId: placement.dataset.id };
  }

  return {
    enforced: placement.enforced,
    hasStructure: placement.hasStructure,
    containers: usable,
    canCreateDataset: placement.canCreateDataset,
    current: {
      level: placement.level,
      verticalId,
      containerId,
      datasetId: placement.dataset?.active ? placement.dataset.id : null,
      folder,
      companyWithoutDatasets,
    },
  };
}
