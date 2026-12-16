import React, { useEffect, useState } from "react";
import { ArrowRightLeft, Download, History, RotateCcw, Share2, Star, Trash2, X } from "lucide-react";
import { ApiError, apiFetch, formatBytes, formatDate, getStoredOrgId, getStoredToken } from "../lib/api";
import type { FileItem, FileVersionItem, OrgStructure } from "../lib/types";
import { ShareModal } from "./ShareModal";

interface FileDrawerProps {
  file: FileItem | null;
  onClose: () => void;
  onChanged: () => void;
}

export function FileDrawer({ file, onClose, onChanged }: FileDrawerProps) {
  const [versions, setVersions] = useState<FileVersionItem[]>([]);
  const [tagsInput, setTagsInput] = useState("");
  const [renameDesc, setRenameDesc] = useState("");
  const [previewBlobUrl, setPreviewBlobUrl] = useState<string | null>(null);
  const [previewText, setPreviewText] = useState<string | null>(null);
  const [shareOpen, setShareOpen] = useState(false);

  // Move preview state
  const [moveOpen, setMoveOpen] = useState(false);
  const [moveTargets, setMoveTargets] = useState<{ id: string; label: string }[]>([]);
  const [moveDestId, setMoveDestId] = useState("");
  const [moveImpact, setMoveImpact] = useState<{
    users_gaining_access: { user_id: string; email: string; name: string }[];
    users_losing_access: { user_id: string; email: string; name: string }[];
  } | null>(null);

  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  useEffect(() => {
    if (!file) return;
    setMsg("");
    setErr("");
    setMoveOpen(false);
    setMoveImpact(null);
    setTagsInput((file.tags || []).join(", "));
    setRenameDesc(file.description || "");
    apiFetch<FileVersionItem[]>(`/api/files/${file.id}/versions`)
      .then(setVersions)
      .catch(() => setVersions([]));

    let active = true;
    let objUrl: string | null = null;
    const isMediaOrPdf =
      file.mime_type.startsWith("image/") ||
      file.mime_type.startsWith("video/") ||
      file.mime_type.startsWith("audio/") ||
      file.mime_type === "application/pdf";
    const isText =
      file.mime_type.startsWith("text/") ||
      file.mime_type === "application/json" ||
      /\.(txt|md|csv|json)$/i.test(file.name);

    setPreviewBlobUrl(null);
    setPreviewText(null);

    if (isMediaOrPdf || isText) {
      const headers = new Headers();
      const token = getStoredToken();
      const orgId = getStoredOrgId();
      if (token) headers.set("Authorization", `Bearer ${token}`);
      if (orgId) headers.set("X-Org-Id", orgId);
      fetch(`/api/files/${file.id}/preview`, { headers })
        .then(async (r) => {
          if (!r.ok) return;
          if (isText) {
            const txt = await r.text();
            if (active) setPreviewText(txt.slice(0, 4000));
          } else {
            const blob = await r.blob();
            if (active) {
              objUrl = URL.createObjectURL(blob);
              setPreviewBlobUrl(objUrl);
            }
          }
        })
        .catch(() => {});
    }

    return () => {
      active = false;
      if (objUrl) URL.revokeObjectURL(objUrl);
    };
  }, [file]);

  const openMovePanel = async () => {
    setMoveOpen((v) => !v);
    setMoveImpact(null);
    if (moveTargets.length > 0) return;
    try {
      const struct = await apiFetch<OrgStructure>("/api/orgs/structure");
      const targets: { id: string; label: string }[] = [];
      for (const v of struct.verticals) {
        for (const c of v.companies) {
          if (c.folder_id) targets.push({ id: c.folder_id, label: `${v.name} ▸ ${c.name}` });
          for (const p of c.projects) {
            if (p.folder_id) targets.push({ id: p.folder_id, label: `${v.name} ▸ ${c.name} ▸ ${p.name}` });
          }
        }
      }
      setMoveTargets(targets);
      if (targets[0]) setMoveDestId(targets[0].id);
    } catch {
      // ignore
    }
  };

  if (!file) return null;

  const handleDownload = async () => {
    const headers = new Headers();
    const token = getStoredToken();
    const orgId = getStoredOrgId();
    if (token) headers.set("Authorization", `Bearer ${token}`);
    if (orgId) headers.set("X-Org-Id", orgId);
    const resp = await fetch(`/api/files/${file.id}/download`, { headers });
    if (!resp.ok) {
      setErr("Download failed or permission denied");
      return;
    }
    const blob = await resp.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = file.name;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleSaveTags = async () => {
    setErr("");
    setMsg("");
    try {
      await apiFetch(`/api/files/${file.id}/metadata`, {
        method: "PUT",
        body: JSON.stringify({
          tags: tagsInput
            .split(",")
            .map((t) => t.trim())
            .filter(Boolean),
        }),
      });
      setMsg("Metadata saved.");
      onChanged();
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : "Failed to save tags");
    }
  };

  const handleRename = async () => {
    setErr("");
    setMsg("");
    try {
      await apiFetch(`/api/files/${file.id}/rename`, {
        method: "POST",
        body: JSON.stringify({ description: renameDesc.trim() }),
      });
      setMsg("File renamed using naming rules.");
      onChanged();
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : "Rename failed");
    }
  };

  const handleMovePreview = async () => {
    setErr("");
    if (!moveDestId) return;
    try {
      const impact = await apiFetch<typeof moveImpact>(`/api/files/${file.id}/move-preview`, {
        method: "POST",
        body: JSON.stringify({ destination_folder_id: moveDestId }),
      });
      setMoveImpact(impact);
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : "Move preview failed");
    }
  };

  const handleConfirmMove = async () => {
    setErr("");
    if (!moveDestId) return;
    try {
      await apiFetch(`/api/files/${file.id}/move`, {
        method: "POST",
        body: JSON.stringify({ destination_folder_id: moveDestId }),
      });
      setMsg("File moved.");
      setMoveOpen(false);
      onChanged();
      onClose();
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : "Move failed");
    }
  };

  const handleRestoreVersion = async (verId: string) => {
    setErr("");
    setMsg("");
    try {
      const res = await apiFetch<{ new_version: number }>(`/api/files/${file.id}/versions/${verId}/restore`, {
        method: "POST",
      });
      setMsg(`Restored as new version v${res.new_version}.`);
      onChanged();
      const updated = await apiFetch<FileVersionItem[]>(`/api/files/${file.id}/versions`);
      setVersions(updated);
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : "Restore failed");
    }
  };

  return (
    <>
      <div className="fixed inset-0 z-40 flex justify-end bg-slate-900/30" onClick={onClose}>
        <div
          className="flex h-full w-full max-w-md flex-col border-l border-slate-200 bg-white shadow-2xl"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
            <div className="min-w-0">
              <h3 className="truncate text-sm font-bold text-slate-900">{file.name}</h3>
              <p className="text-xs text-slate-500">
                {file.data_set || "General"} · {formatBytes(file.size)} · v{file.version}
              </p>
            </div>
            <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100">
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="flex-1 space-y-5 overflow-y-auto p-5">
            {err && <div className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">{err}</div>}
            {msg && <div className="rounded-lg bg-emerald-50 px-3 py-2 text-xs text-emerald-700">{msg}</div>}

            {/* Preview box */}
            <div className="flex h-48 items-center justify-center overflow-hidden rounded-xl border border-slate-200 bg-slate-50">
              {previewBlobUrl && file.mime_type.startsWith("image/") ? (
                <img src={previewBlobUrl} alt={file.name} className="h-full w-full object-contain" />
              ) : previewBlobUrl && file.mime_type === "application/pdf" ? (
                <iframe src={previewBlobUrl} title={file.name} className="h-full w-full" />
              ) : previewBlobUrl && file.mime_type.startsWith("video/") ? (
                <video controls src={previewBlobUrl} className="h-full w-full" />
              ) : previewBlobUrl && file.mime_type.startsWith("audio/") ? (
                <audio controls src={previewBlobUrl} className="w-11/12" />
              ) : previewText !== null ? (
                <pre className="h-full w-full overflow-auto p-3 text-[11px] text-slate-700">{previewText}</pre>
              ) : (
                <div className="text-center text-xs text-slate-500">
                  <div className="font-semibold text-slate-700">{file.mime_type}</div>
                  <div className="mt-1">Created {formatDate(file.created_at)}</div>
                </div>
              )}
            </div>

            {/* Action bar */}
            <div className="grid grid-cols-5 gap-1.5 text-[11px] font-medium">
              <button
                type="button"
                onClick={() => void handleDownload()}
                className="flex flex-col items-center gap-1 rounded-lg border border-slate-200 py-2 text-slate-700 hover:bg-slate-50"
              >
                <Download className="h-4 w-4" />
                Download
              </button>
              <button
                type="button"
                onClick={() => setShareOpen(true)}
                className="flex flex-col items-center gap-1 rounded-lg border border-slate-200 py-2 text-slate-700 hover:bg-slate-50"
              >
                <Share2 className="h-4 w-4" />
                Share
              </button>
              <button
                type="button"
                onClick={() => void openMovePanel()}
                className="flex flex-col items-center gap-1 rounded-lg border border-slate-200 py-2 text-slate-700 hover:bg-slate-50"
              >
                <ArrowRightLeft className="h-4 w-4" />
                Move
              </button>
              <button
                type="button"
                onClick={async () => {
                  await apiFetch(`/api/favourites/${file.id}`, { method: "POST" });
                  setMsg("Added to Favourites.");
                }}
                className="flex flex-col items-center gap-1 rounded-lg border border-slate-200 py-2 text-slate-700 hover:bg-slate-50"
              >
                <Star className="h-4 w-4" />
                Favourite
              </button>
              <button
                type="button"
                onClick={async () => {
                  await apiFetch(`/api/files/${file.id}/delete`, { method: "POST" });
                  onChanged();
                  onClose();
                }}
                className="flex flex-col items-center gap-1 rounded-lg border border-red-200 py-2 text-red-600 hover:bg-red-50"
              >
                <Trash2 className="h-4 w-4" />
                Trash
              </button>
            </div>

            {moveOpen && (
              <div className="space-y-2.5 rounded-xl border border-blue-200 bg-blue-50/40 p-3.5 text-xs">
                <div className="font-semibold text-slate-900">Move file (check access impact first)</div>
                <select
                  value={moveDestId}
                  onChange={(e) => {
                    setMoveDestId(e.target.value);
                    setMoveImpact(null);
                  }}
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
                >
                  {moveTargets.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.label}
                    </option>
                  ))}
                </select>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => void handleMovePreview()}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-700"
                  >
                    Preview impact
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleConfirmMove()}
                    className="rounded-lg bg-[#3B66F5] px-3 py-1.5 font-semibold text-white"
                  >
                    Confirm move
                  </button>
                </div>
                {moveImpact && (
                  <div className="space-y-1 rounded-lg bg-white p-2.5 text-[11px] text-slate-700">
                    <div>
                      <strong>Gaining access:</strong>{" "}
                      {moveImpact.users_gaining_access.length
                        ? moveImpact.users_gaining_access.map((u) => u.name || u.email).join(", ")
                        : "None"}
                    </div>
                    <div>
                      <strong>Losing access:</strong>{" "}
                      {moveImpact.users_losing_access.length
                        ? moveImpact.users_losing_access.map((u) => u.name || u.email).join(", ")
                        : "None"}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Metadata & Tags */}
            <div className="space-y-2 rounded-xl border border-slate-200 p-3.5">
              <div className="text-xs font-semibold text-slate-800">Tags</div>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={tagsInput}
                  onChange={(e) => setTagsInput(e.target.value)}
                  className="flex-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs"
                  placeholder="tag1, tag2"
                />
                <button
                  type="button"
                  onClick={() => void handleSaveTags()}
                  className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white"
                >
                  Save
                </button>
              </div>

              <div className="pt-2 text-xs font-semibold text-slate-800">Rename description</div>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={renameDesc}
                  onChange={(e) => setRenameDesc(e.target.value)}
                  className="flex-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs"
                />
                <button
                  type="button"
                  onClick={() => void handleRename()}
                  className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Rename
                </button>
              </div>
            </div>

            {/* Version Timeline */}
            <div className="space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                <History className="h-3.5 w-3.5 text-slate-500" />
                Version history ({versions.length})
              </div>
              <div className="space-y-2">
                {versions.map((v) => (
                  <div
                    key={v.id}
                    className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-800">
                        v{v.version} {v.version === file.version && <span className="text-[#3B66F5]">(Current)</span>}
                      </div>
                      <div className="truncate text-[11px] text-slate-500">
                        {formatBytes(v.size)} · {formatDate(v.created_at)} {v.note ? `· ${v.note}` : ""}
                      </div>
                    </div>
                    {v.version !== file.version && (
                      <button
                        type="button"
                        onClick={() => void handleRestoreVersion(v.id)}
                        className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                      >
                        <RotateCcw className="h-3 w-3" />
                        Restore
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>

      <ShareModal
        open={shareOpen}
        onClose={() => setShareOpen(false)}
        resourceType="file"
        resourceId={file.id}
        resourceName={file.name}
        onShared={onChanged}
      />
    </>
  );
}
