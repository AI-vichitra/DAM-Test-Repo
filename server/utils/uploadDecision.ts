/**
 * How an upload resolves a same-name file and duplicate content.
 *
 * - `conflict=keep_both` (default): legacy behaviour, auto-renames to "name (1).ext".
 * - `conflict=ask`: returns 409 `naming_conflict` so the user can choose.
 * - `conflict=new_version`: the upload becomes the next version of the same-name file.
 * - `interactive=1`: the caller (the upload screen) can show warnings, so duplicate
 *   content returns 409 `duplicate_warning` unless `confirmDuplicate=1`.
 *
 * Non-UI callers (folder-tree upload, imports) send none of these and keep the
 * old behaviour.
 */
export type UploadConflictMode = "ask" | "new_version" | "keep_both";

export interface UploadDecision {
  conflict: UploadConflictMode;
  interactive: boolean;
  confirmDuplicate: boolean;
}

export function readUploadDecision(query: Record<string, any>, headers: Record<string, any> = {}): UploadDecision {
  const raw = String(query.conflict || headers["x-upload-conflict"] || "keep_both");
  const conflict: UploadConflictMode = raw === "ask" || raw === "new_version" ? raw : "keep_both";
  const flag = (value: unknown) => value === "1" || value === "true";
  return {
    conflict,
    interactive: conflict === "ask" || flag(query.interactive ?? headers["x-upload-interactive"]),
    confirmDuplicate: flag(query.confirmDuplicate ?? headers["x-upload-confirm-duplicate"]),
  };
}

type ConflictFile = { id: string; name: string; path: string; version?: number | null };

export function namingConflictError(existing: ConflictFile, extra: Record<string, unknown> = {}) {
  return createError({
    status: 409,
    message: `A file named '${existing.name}' already exists in this folder.`,
    data: { status: "naming_conflict", existing: { id: existing.id, name: existing.name, path: existing.path, version: existing.version ?? 1 }, ...extra },
  });
}

export function duplicateWarningError(existing: ConflictFile, extra: Record<string, unknown> = {}) {
  return createError({
    status: 409,
    message: `The same content already exists as '${existing.name}'.`,
    data: { status: "duplicate_warning", existing: { id: existing.id, name: existing.name, path: existing.path }, ...extra },
  });
}
