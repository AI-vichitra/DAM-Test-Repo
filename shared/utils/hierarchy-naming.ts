// File naming built from the DAM hierarchy, ported from DAM_V2
// (backend/core/nomenclature.py). Pure functions: shared by server and tests.

export const DEFAULT_NAMING_TEMPLATE = "{company}_{project}_{dataset}_{file_name}_v{version}";
export const NAMING_TOKENS = ["company", "project", "dataset", "file_name", "version"] as const;

export type NamingContext = {
  company: string;
  project?: string | null;
  dataset: string;
};

export type NamingRule = {
  template: string;
  maxDescriptionLen: number;
};

/** Transliterates accents, keeps letters, digits and hyphens. Never returns empty. */
export function slugifySegment(text: string, maxLen = 40, keepCase = false): string {
  let value = String(text || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^\x00-\x7F]/g, "");
  if (!keepCase) value = value.toLowerCase();
  value = value.replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  if (maxLen > 0) value = value.slice(0, maxLen).replace(/^-+|-+$/g, "");
  return value || "asset";
}

const splitName = (fileName: string) => {
  const index = fileName.lastIndexOf(".");
  return index > 0 ? { stem: fileName.slice(0, index), ext: fileName.slice(index).toLowerCase() } : { stem: fileName, ext: "" };
};

/** Removes the {project} token (and one adjacent separator) when there is no project level. */
export function templateFor(context: NamingContext, template = DEFAULT_NAMING_TEMPLATE) {
  if (context.project) return template;
  return template.replace("{project}_", "").replace("_{project}", "").replace("{project}", "");
}

/** Problems with a template an admin wants to save; empty means valid. */
export function validateNamingTemplate(template: string): string[] {
  const errors: string[] = [];
  const value = String(template || "").trim();
  if (!value) return ["Template is required."];
  if (!value.includes("{file_name}")) errors.push("Template must include {file_name}.");
  if (!value.includes("{version}")) errors.push("Template must include {version}.");
  const unknown = [...value.matchAll(/\{([^}]*)\}/g)].map((m) => m[1]).filter((token) => !(NAMING_TOKENS as readonly string[]).includes(token));
  if (unknown.length) errors.push(`Unknown token(s): ${unknown.map((t) => `{${t}}`).join(", ")}.`);
  if (/[\\/:*?"<>|]/.test(value.replace(/\{[^}]*\}/g, ""))) errors.push("Template contains characters that are not allowed in file names.");
  return errors;
}

/** Builds the compliant name for an upload, e.g. DLF-Residential_Aurora_Creative_launch-film_v1.mp4 */
export function buildHierarchyFileName(input: {
  context: NamingContext;
  rule: NamingRule;
  originalFileName: string;
  description?: string;
  version?: number;
}): string {
  const { stem, ext } = splitName(input.originalFileName);
  const values: Record<string, string> = {
    ...fixedValues(input.context),
    file_name: slugifySegment(input.description ?? stem, input.rule.maxDescriptionLen, false),
    version: String(input.version ?? 1),
  };
  const filled = templateFor(input.context, input.rule.template).replace(/\{(\w+)\}/g, (_, token) => values[token] ?? "");
  return `${filled.replace(/__+/g, "_").replace(/^_+|_+$/g, "")}${ext}`;
}

const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function fixedValues(context: NamingContext): Record<string, string> {
  return {
    company: slugifySegment(context.company, 40, true),
    project: context.project ? slugifySegment(context.project, 40, true) : "",
    dataset: slugifySegment(context.dataset, 30, true),
  };
}

function namePattern(context: NamingContext, rule: NamingRule) {
  const fixed = fixedValues(context);
  const template = templateFor(context, rule.template);
  const order: string[] = [];
  const source = template.split(/(\{\w+\})/).map((part) => {
    const token = part.match(/^\{(\w+)\}$/)?.[1];
    if (!token) return escapeRegex(part);
    if (token === "file_name") { order.push(token); return `([a-z0-9-]{1,${Math.max(1, rule.maxDescriptionLen)}})`; }
    if (token === "version") { order.push(token); return "(\\d+)"; }
    return escapeRegex(fixed[token] ?? "");
  }).join("");
  return { regex: new RegExp(`^${source}$`), order, template, fixed };
}

/**
 * Checks a file name against the template. Any version number is accepted,
 * because a file keeps its original name when new versions are uploaded.
 */
export function validateHierarchyFileName(fileName: string, context: NamingContext, rule: NamingRule): { valid: boolean; errors: string[] } {
  const { stem, ext } = splitName(fileName);
  if (!ext) return { valid: false, errors: ["File name must include a file extension."] };
  const { regex } = namePattern(context, rule);
  if (regex.test(stem)) return { valid: true, errors: [] };
  const example = namingExample(context, rule);
  return {
    valid: false,
    errors: [`File name must follow '${example}' (<name>: lowercase letters, digits or hyphens, at most ${rule.maxDescriptionLen} characters, taken from the file name).`],
  };
}

/** The rule written out for one location, e.g. Emaar_Aurora_Brief_<name>_v<n>. */
export function namingExample(context: NamingContext, rule: NamingRule) {
  const { template, fixed } = namePattern(context, rule);
  return template.replace(/\{(\w+)\}/g, (_, token) => token === "file_name" ? "<name>" : token === "version" ? "<n>" : fixed[token] ?? "");
}

/** Reads the {file_name} part and version back out of a name that follows the rule; null when it does not. */
export function parseHierarchyFileName(fileName: string, context: NamingContext, rule: NamingRule): { fileName: string; version: number | null; ext: string } | null {
  const { stem, ext } = splitName(fileName);
  if (!ext) return null;
  const { regex, order } = namePattern(context, rule);
  const match = stem.match(regex);
  if (!match) return null;
  const at = (token: string) => match[order.indexOf(token) + 1];
  const version = order.includes("version") ? Number(at("version")) : null;
  return { fileName: at("file_name") || "asset", version: Number.isFinite(version) ? version : null, ext };
}

/**
 * Name for a file arriving in a new location. A name that followed the old
 * location's rule keeps its {file_name} part and version; any other name is
 * used whole as the name part, as for an upload. `suffix` (e.g. "-2", "-copy")
 * is added to the name part, kept within the length limit.
 */
export function renameForLocation(input: {
  fileName: string;
  from?: { context: NamingContext; rule: NamingRule } | null;
  to: { context: NamingContext; rule: NamingRule };
  suffix?: string;
}): string {
  const parsed = input.from ? parseHierarchyFileName(input.fileName, input.from.context, input.from.rule) : null;
  const { stem, ext } = splitName(input.fileName);
  const suffix = input.suffix || "";
  const max = Math.max(1, input.to.rule.maxDescriptionLen - suffix.length);
  const base = slugifySegment(parsed ? parsed.fileName : stem, max, false);
  return buildHierarchyFileName({
    context: input.to.context,
    rule: input.to.rule,
    originalFileName: `x${parsed ? parsed.ext : ext}`,
    description: `${base}${suffix}`,
    version: parsed?.version ?? 1,
  });
}
