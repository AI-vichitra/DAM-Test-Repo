import { and, eq, isNull } from "drizzle-orm";
import { hierarchyNamingRules, orgHierarchyNodes } from "~~/server/database/schema";
import { useDrizzle } from "~~/server/utils/drizzle";
import { resolveDatasetIdForFolder } from "~~/server/utils/hierarchyDataset";
import {
  buildHierarchyFileName,
  DEFAULT_NAMING_TEMPLATE,
  namingExample,
  templateFor,
  type NamingContext,
  type NamingRule,
  validateHierarchyFileName,
} from "~~/shared/utils/hierarchy-naming";

type Node = typeof orgHierarchyNodes.$inferSelect;
type RuleRow = typeof hierarchyNamingRules.$inferSelect;

export type HierarchyNamingTarget = {
  context: NamingContext;
  verticalId: string;
  datasetId: string;
  rule: (NamingRule & { id: string; verticalId: string | null; enforce: boolean }) | null;
};

/** Rule for a vertical, falling back to the organization default (verticalId null). */
export async function getNamingRule(organizationId: string, verticalId: string | null): Promise<RuleRow | null> {
  const db = useDrizzle();
  if (verticalId) {
    const [own] = await db.select().from(hierarchyNamingRules).where(and(
      eq(hierarchyNamingRules.organizationId, organizationId), eq(hierarchyNamingRules.verticalId, verticalId),
    )).limit(1);
    if (own) return own;
  }
  const [fallback] = await db.select().from(hierarchyNamingRules).where(and(
    eq(hierarchyNamingRules.organizationId, organizationId), isNull(hierarchyNamingRules.verticalId),
  )).limit(1);
  return fallback || null;
}

/**
 * Works out the company / project / dataset an upload folder belongs to.
 * Returns null when the folder is not inside a hierarchy dataset.
 */
export async function resolveHierarchyNamingTarget(organizationId: string, parentId: string | null | undefined, datasetIdHint?: string | null): Promise<HierarchyNamingTarget | null> {
  const datasetId = datasetIdHint || await resolveDatasetIdForFolder(organizationId, parentId);
  if (!datasetId) return null;
  const nodes: Node[] = await useDrizzle().select().from(orgHierarchyNodes).where(eq(orgHierarchyNodes.organizationId, organizationId));
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const dataset = byId.get(datasetId);
  if (!dataset || dataset.nodeType !== "dataset") return null;
  let project: Node | undefined;
  let company: Node | undefined;
  let vertical: Node | undefined;
  for (let current = dataset.parentId ? byId.get(dataset.parentId) : undefined, depth = 0; current && depth < 8; current = current.parentId ? byId.get(current.parentId) : undefined, depth++) {
    if (current.nodeType === "project") project ||= current;
    else if (current.nodeType === "company") company ||= current;
    else if (current.nodeType === "vertical") vertical ||= current;
  }
  if (!company || !vertical) return null;
  const row = await getNamingRule(organizationId, vertical.id);
  return {
    context: { company: company.name, project: project?.name || null, dataset: dataset.name },
    verticalId: vertical.id,
    datasetId,
    rule: row ? { id: row.id, verticalId: row.verticalId, template: row.template, maxDescriptionLen: row.maxDescriptionLen, enforce: !!row.enforce } : null,
  };
}

export type HierarchyNamingCheck = {
  /** True when an enforced rule applies to this destination. */
  applies: boolean;
  valid: boolean;
  /** Whether the name matches the rule (or the default template), enforced or not. */
  compliant: boolean;
  errors: string[];
  suggestedName: string | null;
  template: string | null;
  /** The rule written out for this location, e.g. Emaar_Aurora_Brief_<name>_v<n>. */
  example: string | null;
  context: NamingContext | null;
};

/**
 * Checks an upload name against the hierarchy naming rule for its destination.
 * `applies` is false when the folder is outside a dataset or no enforced rule
 * exists; callers then fall back to the department rules. A suggested name is
 * always offered inside a dataset (from the rule, or the default template).
 * Its {file_name} part comes from the uploaded file's own name; the file's
 * free-text description never changes the name.
 */
export async function checkHierarchyFileName(organizationId: string, parentId: string | null | undefined, fileName: string, datasetIdHint?: string | null): Promise<HierarchyNamingCheck> {
  const target = await resolveHierarchyNamingTarget(organizationId, parentId, datasetIdHint);
  if (!target) {
    return { applies: false, valid: true, compliant: true, errors: [], suggestedName: null, template: null, example: null, context: null };
  }
  const rule = target.rule || { id: null, verticalId: null, template: DEFAULT_NAMING_TEMPLATE, maxDescriptionLen: 60, enforce: false };
  const enforced = !!target.rule?.enforce;
  const result = validateHierarchyFileName(fileName, target.context, rule);
  const suggestedName = result.valid
    ? fileName
    : buildHierarchyFileName({ context: target.context, rule, originalFileName: fileName });
  return {
    applies: enforced,
    valid: enforced ? result.valid : true,
    compliant: result.valid,
    errors: result.errors,
    suggestedName,
    template: templateFor(target.context, rule.template),
    example: namingExample(target.context, rule),
    context: target.context,
  };
}

export function nomenclatureWarningError(fileName: string, check: HierarchyNamingCheck) {
  return createError({
    status: 422,
    message: `${fileName}: ${check.errors[0] || "File name does not follow the naming rule."}`,
    data: { status: "nomenclature_warning", originalName: fileName, suggestedName: check.suggestedName, errors: check.errors },
  });
}
