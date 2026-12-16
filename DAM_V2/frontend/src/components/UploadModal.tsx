import React, { useEffect, useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, FileUp, Upload, X } from "lucide-react";
import { ApiError, apiFetch, formatBytes, getStoredOrgId, getStoredToken } from "../lib/api";
import type { FileItem, OrgStructure, VocabularyItem } from "../lib/types";

interface UploadModalProps {
  open: boolean;
  onClose: () => void;
  structure: OrgStructure | null;
  vocabulary: VocabularyItem[];
  defaultFolder?: FileItem | null;
  onUploaded: () => void;
  onOpenExisting?: (existingFile: FileItem) => void;
}

interface DestOption {
  folderId: string;
  label: string;
  companyId: string;
  projectId: string | null;
  deptKind: string;
}

const CHUNK_THRESHOLD = 5 * 1024 * 1024; // 5 MB

export function UploadModal({
  open,
  onClose,
  structure,
  vocabulary,
  defaultFolder,
  onUploaded,
  onOpenExisting,
}: UploadModalProps) {
  const destinations = useMemo<DestOption[]>(() => {
    if (!structure) return [];
    const list: DestOption[] = [];
    for (const v of structure.verticals) {
      for (const c of v.companies) {
        if (c.folder_id) {
          list.push({
            folderId: c.folder_id,
            label: `${v.name} ▸ ${c.name}`,
            companyId: c.id,
            projectId: null,
            deptKind: v.kind,
          });
        }
        for (const p of c.projects) {
          if (p.folder_id) {
            list.push({
              folderId: p.folder_id,
              label: `${v.name} ▸ ${c.name} ▸ ${p.name}${p.restricted ? " (Restricted)" : ""}`,
              companyId: c.id,
              projectId: p.id,
              deptKind: v.kind,
            });
          }
        }
      }
    }
    if (
      defaultFolder &&
      defaultFolder.company_id &&
      !list.some((d) => d.folderId === defaultFolder.id)
    ) {
      const parentComp = structure.verticals
        .flatMap((v) => v.companies.map((c) => ({ ...c, vName: v.name, vKind: v.kind })))
        .find((c) => c.id === defaultFolder.company_id);
      const parentProj = parentComp?.projects.find((p) => p.id === defaultFolder.project_id);
      const prefix = parentProj
        ? `${parentComp?.vName} ▸ ${parentComp?.name} ▸ ${parentProj.name}`
        : `${parentComp?.vName || ""} ▸ ${parentComp?.name || ""}`;
      list.unshift({
        folderId: defaultFolder.id,
        label: `${prefix} ▸ ${defaultFolder.name} (Current folder)`,
        companyId: defaultFolder.company_id,
        projectId: defaultFolder.project_id,
        deptKind: parentComp?.vKind || "client_facing",
      });
    }
    return list;
  }, [structure, defaultFolder]);

  const [selectedFolderId, setSelectedFolderId] = useState("");
  const [dataSet, setDataSet] = useState("Creative");
  const [description, setDescription] = useState("");
  const [tags, setTags] = useState("");
  const [sourceFileId, setSourceFileId] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [previewName, setPreviewName] = useState("");
  const [progress, setProgress] = useState<number>(0);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  const [duplicateWarn, setDuplicateWarn] = useState<{ file: FileItem; folderPath?: string } | null>(null);
  const [namingConflict, setNamingConflict] = useState<FileItem | null>(null);
  const [namingWarn, setNamingWarn] = useState<{
    originalName: string;
    suggestedName: string;
    errors: string[];
  } | null>(null);
  const [customFilename, setCustomFilename] = useState("");
  const [nameConfirmed, setNameConfirmed] = useState(false);
  const [showNameEditor, setShowNameEditor] = useState(false);

  useEffect(() => {
    if (!open) return;
    setError("");
    setDuplicateWarn(null);
    setNamingConflict(null);
    setNamingWarn(null);
    setCustomFilename("");
    setNameConfirmed(false);
    setShowNameEditor(false);
    setProgress(0);
    setFile(null);
    setDescription("");
    setTags("");
    setSourceFileId("");
    setPreviewName("");
    const match = defaultFolder ? destinations.find((d) => d.folderId === defaultFolder.id) : undefined;
    setSelectedFolderId(match?.folderId || destinations[0]?.folderId || "");
    if (defaultFolder?.data_set) {
      setDataSet(defaultFolder.data_set);
    }
  }, [open, defaultFolder, destinations]);

  const currentDest = destinations.find((d) => d.folderId === selectedFolderId) || null;

  const availableDatasets = useMemo(() => {
    const kind = currentDest?.deptKind || "client_facing";
    const matched = vocabulary.filter((v) => v.active && v.department_kind === kind);
    const fallback = vocabulary.filter((v) => v.active && v.department_kind === "client_facing");
    const list = matched.length ? matched : fallback;
    return list.length ? list.map((v) => v.value) : ["Creative", "Brief", "Strategy", "Work", "Reports", "Reference"];
  }, [vocabulary, currentDest]);

  useEffect(() => {
    if (!availableDatasets.includes(dataSet) && availableDatasets.length > 0) {
      setDataSet(availableDatasets[0]);
    }
  }, [availableDatasets, dataSet]);

  useEffect(() => {
    if (!currentDest || !file) {
      setPreviewName("");
      return;
    }
    const effectiveDesc = description.trim() || file.name.replace(/\.[^.]+$/, "");
    if (!effectiveDesc) {
      setPreviewName("");
      return;
    }
    const params = new URLSearchParams({
      company_id: currentDest.companyId,
      data_set: dataSet,
      description: effectiveDesc,
      original_filename: file.name,
    });
    if (currentDest.projectId) params.set("project_id", currentDest.projectId);

    let cancelled = false;
    apiFetch<{ filename: string }>(`/api/nomenclature/preview?${params.toString()}`)
      .then((res) => {
        if (!cancelled) setPreviewName(res.filename);
      })
      .catch(() => {
        if (!cancelled) setPreviewName("");
      });
    return () => {
      cancelled = true;
    };
  }, [currentDest, dataSet, description, file]);

  useEffect(() => {
    if (!open || !currentDest || !file) {
      setNamingWarn(null);
      setNameConfirmed(false);
      return;
    }
    const candidate = (customFilename || file.name).trim();
    if (!candidate) {
      setNameConfirmed(false);
      return;
    }
    let cancelled = false;
    apiFetch<{ valid: boolean; errors: string[]; suggested_name: string }>("/api/nomenclature/validate", {
      method: "POST",
      body: JSON.stringify({
        filename: candidate,
        company_id: currentDest.companyId,
        project_id: currentDest.projectId || null,
        data_set: dataSet,
        version: 1,
      }),
    })
      .then((res) => {
        if (cancelled) return;
        if (res.valid) {
          setNameConfirmed(true);
          setNamingWarn(null);
        } else {
          setNameConfirmed(false);
          setShowNameEditor(true);
          setNamingWarn({
            originalName: file.name,
            suggestedName: res.suggested_name,
            errors: res.errors,
          });
        }
      })
      .catch(() => {
        // Ignore transient validation errors; server enforces on submit
      });
    return () => {
      cancelled = true;
    };
  }, [open, currentDest, dataSet, file, customFilename]);

  if (!open) return null;

  const performUpload = async (opts?: { confirmDuplicate?: boolean; conflictResolution?: "new_version" | "keep_both" }) => {
    if (!file || !currentDest) return;
    setError("");
    setUploading(true);
    setProgress(10);

    const effectiveDesc = description.trim() || file.name.replace(/\.[^.]+$/, "") || "asset";
    const trimmedCustom = customFilename.trim();
    const shouldSendCustom = Boolean(trimmedCustom && (nameConfirmed || trimmedCustom !== file.name));

    try {
      let res: {
        status: string;
        existing_file?: FileItem;
        existing_folder_path?: string;
        file?: FileItem;
        original_filename?: string;
        suggested_name?: string;
        errors?: string[];
      };

      if (file.size > CHUNK_THRESHOLD) {
        // Resumable chunked upload path
        const chunkSize = 2 * 1024 * 1024;
        const init = await apiFetch<{ upload_id: string }>("/api/files/upload-init", {
          method: "POST",
          body: JSON.stringify({
            parent_id: currentDest.folderId,
            data_set: dataSet,
            description: effectiveDesc,
            original_filename: file.name,
            mime_type: file.type || "application/octet-stream",
            total_size: file.size,
            chunk_size: chunkSize,
          }),
        });

        const totalChunks = Math.ceil(file.size / chunkSize);
        const token = getStoredToken();
        const orgId = getStoredOrgId();
        for (let idx = 0; idx < totalChunks; idx++) {
          const slice = file.slice(idx * chunkSize, (idx + 1) * chunkSize);
          const fd = new FormData();
          fd.append("chunk", slice, `chunk-${idx}`);
          const headers = new Headers();
          if (token) headers.set("Authorization", `Bearer ${token}`);
          if (orgId) headers.set("X-Org-Id", orgId);
          const resp = await fetch(`/api/files/upload-chunk/${init.upload_id}?chunk_index=${idx}`, {
            method: "POST",
            headers,
            body: fd,
          });
          if (!resp.ok) throw new Error(`Chunk ${idx} upload failed`);
          setProgress(Math.round(((idx + 1) / totalChunks) * 85));
        }

        const q = new URLSearchParams();
        if (opts?.confirmDuplicate) q.set("confirm_duplicate", "true");
        if (opts?.conflictResolution) q.set("conflict_resolution", opts.conflictResolution);
        if (tags.trim()) q.set("tags", tags.trim());
        if (shouldSendCustom) {
          q.set("custom_filename", trimmedCustom);
        } else {
          q.set("enforce_original_name", "true");
        }

        res = await apiFetch(`/api/files/upload-complete/${init.upload_id}?${q.toString()}`, { method: "POST" });
      } else {
        const fd = new FormData();
        fd.append("parent_id", currentDest.folderId);
        fd.append("data_set", dataSet);
        fd.append("description", effectiveDesc);
        fd.append("tags", tags.trim());
        if (sourceFileId.trim()) fd.append("source_file_id", sourceFileId.trim());
        if (opts?.confirmDuplicate) fd.append("confirm_duplicate", "true");
        if (opts?.conflictResolution) fd.append("conflict_resolution", opts.conflictResolution);
        if (shouldSendCustom) {
          fd.append("custom_filename", trimmedCustom);
        } else {
          fd.append("enforce_original_name", "true");
        }
        fd.append("file", file);

        setProgress(65);
        res = await apiFetch("/api/files/upload", { method: "POST", body: fd });
      }

      setProgress(100);
      if (res.status === "nomenclature_warning") {
        setShowNameEditor(true);
        setNameConfirmed(false);
        setNamingWarn({
          originalName: res.original_filename || file.name,
          suggestedName: res.suggested_name || previewName || "",
          errors: res.errors || ["Filename does not match naming rules"],
        });
        setDuplicateWarn(null);
        setNamingConflict(null);
        return;
      }
      if (res.status === "duplicate_warning" && res.existing_file) {
        setDuplicateWarn({ file: res.existing_file, folderPath: res.existing_folder_path });
        setNamingConflict(null);
        return;
      }
      if (res.status === "naming_conflict" && res.existing_file) {
        setNamingConflict(res.existing_file);
        setDuplicateWarn(null);
        return;
      }

      onUploaded();
      onClose();
    } catch (err) {
      if (err instanceof ApiError) {
        const detail = (err.data as { detail?: { errors?: string[] } } | null)?.detail;
        if (detail && Array.isArray(detail.errors) && detail.errors.length > 0) {
          setError(`${err.message}: ${detail.errors.join("; ")}`);
        } else {
          setError(err.message);
        }
      } else {
        setError("Upload failed");
      }
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
      <div className="flex max-h-[90vh] w-full max-w-xl flex-col rounded-2xl border border-slate-200 bg-white shadow-xl">
        <div className="flex shrink-0 items-center justify-between border-b border-slate-200 px-6 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-50 text-[#3B66F5]">
              <FileUp className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-slate-900">Upload file</h2>
              <p className="text-xs text-slate-500">Destination, data set & automatic naming rules</p>
            </div>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-6">
          {error && <div className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">{error}</div>}

          {destinations.length === 0 ? (
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-xs text-amber-800">
              No Company or Project destinations are available in your access scope.
            </div>
          ) : (
            <>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">Destination</label>
                  <select
                    value={selectedFolderId}
                    onChange={(e) => setSelectedFolderId(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-[#3B66F5] focus:outline-none"
                  >
                    {destinations.map((d) => (
                      <option key={d.folderId} value={d.folderId}>
                        {d.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">Data set</label>
                  <select
                    value={dataSet}
                    onChange={(e) => {
                      const nextDs = e.target.value;
                      setDataSet(nextDs);
                      if (
                        defaultFolder?.data_set &&
                        selectedFolderId === defaultFolder.id &&
                        nextDs !== defaultFolder.data_set
                      ) {
                        const parentDest = destinations.find(
                          (d) =>
                            d.folderId !== defaultFolder.id &&
                            d.companyId === defaultFolder.company_id &&
                            d.projectId === defaultFolder.project_id,
                        );
                        if (parentDest) setSelectedFolderId(parentDest.folderId);
                      }
                    }}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-[#3B66F5] focus:outline-none"
                  >
                    {availableDatasets.map((ds) => (
                      <option key={ds} value={ds}>
                        {ds}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">Short description</label>
                  <input
                    type="text"
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="e.g. launch banner"
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-[#3B66F5] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">Tags (comma-separated)</label>
                  <input
                    type="text"
                    value={tags}
                    onChange={(e) => setTags(e.target.value)}
                    placeholder="q1, hero, social"
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-[#3B66F5] focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  Exported from source file ID (optional — links export instead of versioning)
                </label>
                <input
                  type="text"
                  value={sourceFileId}
                  onChange={(e) => setSourceFileId(e.target.value)}
                  placeholder="Optional parent PSD/AI file ID"
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs focus:border-[#3B66F5] focus:outline-none"
                />
              </div>

              <label className="flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-slate-200 bg-slate-50/70 p-6 text-center hover:border-[#3B66F5] hover:bg-blue-50/30">
                <Upload className="mb-2 h-6 w-6 text-slate-400" />
                <span className="text-sm font-medium text-slate-700">
                  {file ? `${file.name} (${formatBytes(file.size)})` : "Choose a file to upload"}
                </span>
                <span className="mt-0.5 text-xs text-slate-400">
                  Files &gt; 5 MB use resumable chunked upload
                </span>
                <input
                  type="file"
                  className="hidden"
                  onChange={(e) => {
                    const chosen = e.target.files?.[0] || null;
                    setFile(chosen);
                    setError("");
                    setDuplicateWarn(null);
                    setNamingConflict(null);
                    setNamingWarn(null);
                    setNameConfirmed(false);
                    setShowNameEditor(false);
                    setCustomFilename(chosen ? chosen.name : "");
                  }}
                />
              </label>

              {file && namingWarn && (
                <div className="space-y-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-950">
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                    <div className="space-y-1">
                      <div className="font-semibold">
                        Filename does not match naming rules
                      </div>
                      <ul className="list-disc pl-4 text-amber-900">
                        {namingWarn.errors.map((errMsg, idx) => (
                          <li key={idx}>{errMsg}</li>
                        ))}
                      </ul>
                    </div>
                  </div>

                  {(previewName || namingWarn.suggestedName) && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-white px-3 py-2">
                      <div className="min-w-0 flex-1">
                        <span className="text-[11px] font-medium text-slate-500">Suggested possible name: </span>
                        <code className="break-all font-semibold text-slate-900">
                          {previewName || namingWarn.suggestedName}
                        </code>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          const next = previewName || namingWarn.suggestedName;
                          if (next) setCustomFilename(next);
                        }}
                        className="shrink-0 rounded-lg bg-amber-600 px-3 py-1.5 font-medium text-white hover:bg-amber-700"
                      >
                        Use suggested name
                      </button>
                    </div>
                  )}

                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-amber-900">
                      Rename or edit filename before saving
                    </label>
                    <input
                      type="text"
                      value={customFilename}
                      onChange={(e) => setCustomFilename(e.target.value)}
                      className="w-full rounded-lg border border-amber-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-[#3B66F5] focus:outline-none"
                    />
                  </div>
                </div>
              )}

              {file && !namingWarn && nameConfirmed && (
                <div className="space-y-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-950">
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                    <span className="min-w-0 flex-1">
                      Compliant filename:{" "}
                      <code className="break-all font-semibold">{customFilename || file.name}</code>
                    </span>
                  </div>
                  {showNameEditor && (
                    <input
                      type="text"
                      value={customFilename}
                      onChange={(e) => setCustomFilename(e.target.value)}
                      className="w-full rounded-lg border border-emerald-200 bg-white px-3 py-1.5 font-mono text-xs text-slate-900 focus:border-[#3B66F5] focus:outline-none"
                    />
                  )}
                </div>
              )}

              {uploading && (
                <div className="space-y-1">
                  <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                    <div className="h-full bg-[#3B66F5] transition-all" style={{ width: `${progress}%` }} />
                  </div>
                  <div className="text-right text-[11px] text-slate-500">{progress}%</div>
                </div>
              )}

              {duplicateWarn && (
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900">
                  <div className="flex items-center gap-2 font-semibold">
                    <AlertTriangle className="h-4 w-4 text-amber-600" />
                    Identical file already exists in this workspace
                  </div>
                  <p className="mt-1 text-amber-800">
                    Existing file: <strong>{duplicateWarn.file.name}</strong> ({formatBytes(duplicateWarn.file.size)}).
                  </p>
                  {duplicateWarn.folderPath && (
                    <p className="mt-0.5 text-amber-800">
                      Location: <strong className="font-medium">{duplicateWarn.folderPath}</strong>
                    </p>
                  )}
                  <div className="mt-3 flex flex-wrap gap-2">
                    {onOpenExisting && (
                      <button
                        type="button"
                        onClick={() => {
                          const target = duplicateWarn.file;
                          onClose();
                          onOpenExisting(target);
                        }}
                        className="rounded-lg border border-amber-400 bg-white px-3 py-1.5 font-medium text-amber-900 hover:bg-amber-100/60"
                      >
                        Open existing
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void performUpload({ confirmDuplicate: true })}
                      className="rounded-lg bg-amber-600 px-3 py-1.5 font-medium text-white hover:bg-amber-700"
                    >
                      Upload anyway
                    </button>
                    <button
                      type="button"
                      onClick={onClose}
                      className="rounded-lg border border-amber-300 bg-white px-3 py-1.5 font-medium text-amber-900"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              {namingConflict && (
                <div className="rounded-xl border border-blue-200 bg-blue-50 p-4 text-xs text-slate-800">
                  <div className="font-semibold text-slate-900">
                    A file named <code>{namingConflict.name}</code> already exists in this folder
                  </div>
                  <p className="mt-1 text-slate-600">
                    Versions are never assumed silently. Choose how to save this upload:
                  </p>
                  <div className="mt-3 flex gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        void performUpload({ confirmDuplicate: true, conflictResolution: "new_version" })
                      }
                      className="rounded-lg bg-[#3B66F5] px-3 py-1.5 font-medium text-white hover:bg-blue-700"
                    >
                      Save as new version (v{namingConflict.version + 1})
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void performUpload({ confirmDuplicate: true, conflictResolution: "keep_both" })
                      }
                      className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-700"
                    >
                      Keep both (distinct name)
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        <div className="flex shrink-0 justify-end gap-2 border-t border-slate-200 px-6 py-4">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!file || !currentDest || uploading}
            onClick={() => void performUpload({ confirmDuplicate: Boolean(duplicateWarn) })}
            className="rounded-lg bg-[#3B66F5] px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
          >
            {uploading ? "Uploading..." : duplicateWarn ? "Upload anyway" : "Upload"}
          </button>
        </div>
      </div>
    </div>
  );
}
