import { and, eq } from "drizzle-orm";
import { orgHierarchyNodes } from "~~/server/database/schema";
import { requireMinRole } from "~~/server/utils/permission";
import { useDrizzle } from "~~/server/utils/drizzle";
import { createDatasetNode, getActiveVocabulary } from "~~/server/utils/hierarchyVocabulary";
import { isStructureEnforced } from "~~/server/utils/hierarchyWorkspace";
import { refreshHierarchyDatasetAssignments } from "~~/server/utils/hierarchyDataset";
import { logOrganizationEvent } from "~~/server/utils/organizationAudit";

/**
 * Adds a data set to a company from All assets: a suggested standard name
 * ({ companyId, vocabularyValue }) or the admin's own name ({ companyId, name }).
 * Companies get no data sets automatically; projects do.
 */
export default defineEventHandler(async (event) => {
  const user = await requireMinRole(event, "admin");
  const orgId = (user as any).organizationId || "org_default";
  if (!(await isStructureEnforced(user, orgId))) throw createError({ status: 400, message: "Data sets are added in Governance & Admin > Structure for this workspace." });
  const body = (await readBody<{ companyId?: string; vocabularyValue?: string; name?: string }>(event).catch(() => null)) || {};
  const db = useDrizzle();
  const [company] = await db.select().from(orgHierarchyNodes).where(and(
    eq(orgHierarchyNodes.id, String(body.companyId || "")), eq(orgHierarchyNodes.organizationId, orgId),
  )).limit(1);
  if (!company || company.nodeType !== "company") throw createError({ status: 404, message: "Company not found." });
  const [vertical] = company.parentId ? await db.select().from(orgHierarchyNodes).where(and(eq(orgHierarchyNodes.id, company.parentId), eq(orgHierarchyNodes.organizationId, orgId))).limit(1) : [];
  if (company.status !== "active" || (vertical && vertical.status !== "active")) throw createError({ status: 409, message: `${company.name} is turned off, so nothing can be added to it.` });
  if (!company.folderId) throw createError({ status: 409, message: `${company.name} has no storage folder yet. Use Sync folders to All assets first.` });

  const vocabulary = vertical ? await getActiveVocabulary(orgId, vertical.id) : [];
  let name = String(body.name ?? "").trim();
  let vocabularyValue: string | null = null;
  if (body.vocabularyValue) {
    const entry = vocabulary.find((item) => item.value === body.vocabularyValue);
    if (!entry) throw createError({ status: 404, message: "That standard data set is not available for this vertical." });
    name = entry.label.trim();
    vocabularyValue = entry.value;
  } else {
    if (!name || name.length > 100) throw createError({ status: 400, message: "Give the folder a name of up to 100 characters." });
    if (/[\\/]/.test(name) || name.startsWith(".")) throw createError({ status: 400, message: "The name cannot contain / or \\ or start with a dot." });
    // A typed name that matches a standard one is that standard data set.
    vocabularyValue = vocabulary.find((item) => item.label.trim().toLocaleLowerCase() === name.toLocaleLowerCase())?.value || null;
  }

  const siblings = await db.select({ name: orgHierarchyNodes.name, metadata: orgHierarchyNodes.metadata }).from(orgHierarchyNodes).where(and(
    eq(orgHierarchyNodes.organizationId, orgId), eq(orgHierarchyNodes.parentId, company.id), eq(orgHierarchyNodes.nodeType, "dataset"),
  ));
  if (siblings.some((item) => item.name.toLocaleLowerCase() === name.toLocaleLowerCase() || (vocabularyValue && (item.metadata as any)?.vocabularyValue === vocabularyValue))) {
    throw createError({ status: 409, message: `${company.name} already has a data set called “${name}”.` });
  }

  const node = await createDatasetNode(user, orgId, company, name, vocabularyValue);
  await refreshHierarchyDatasetAssignments(orgId);
  await logOrganizationEvent({
    organizationId: orgId, actorUserId: user.id, action: "dataset_create", resourceType: "dataset",
    resourceId: node.id, resourceName: name, details: { parentId: company.id, source: body.vocabularyValue ? "suggestion" : "custom" },
  });
  return { id: node.id, name: node.name, folderId: node.folderId, companyId: company.id };
});
