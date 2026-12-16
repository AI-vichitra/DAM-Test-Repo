import React, { useEffect, useState } from "react";
import { Copy, Globe, Link2, Users, X } from "lucide-react";
import { ApiError, apiFetch } from "../lib/api";
import type { OrgUserItem } from "../lib/types";

interface ShareModalProps {
  open: boolean;
  onClose: () => void;
  resourceType: "file" | "folder" | "collection";
  resourceId: string;
  resourceName: string;
  onShared?: () => void;
}

export function ShareModal({ open, onClose, resourceType, resourceId, resourceName, onShared }: ShareModalProps) {
  const [tab, setTab] = useState<"internal" | "external">("internal");
  const [users, setUsers] = useState<OrgUserItem[]>([]);
  const [selectedUserIds, setSelectedUserIds] = useState<string[]>([]);
  const [shareRole, setShareRole] = useState("view");
  const [validityHours, setValidityHours] = useState(168); // 7 days default
  const [allowDownload, setAllowDownload] = useState(false); // view-only by default
  const [linkPassword, setLinkPassword] = useState("");
  const [createdLink, setCreatedLink] = useState<string | null>(null);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  useEffect(() => {
    if (!open) return;
    setCreatedLink(null);
    setMsg("");
    setErr("");
    apiFetch<OrgUserItem[]>("/api/users/list")
      .then((list) => setUsers(list.filter((u) => u.approval_status === "active")))
      .catch(() => setUsers([]));
  }, [open]);

  if (!open) return null;

  const handleInternalShare = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr("");
    setMsg("");
    if (selectedUserIds.length === 0) {
      setErr("Select at least one person.");
      return;
    }
    try {
      await apiFetch("/api/shares/internal", {
        method: "POST",
        body: JSON.stringify({
          resource_type: resourceType,
          resource_id: resourceId,
          target_type: "user",
          target_ids: selectedUserIds,
          role: shareRole,
        }),
      });
      setMsg("Shared internally and logged.");
      onShared?.();
    } catch (error) {
      setErr(error instanceof ApiError ? error.message : "Share failed");
    }
  };

  const handleCreateLink = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr("");
    setMsg("");
    try {
      const expiresAt = new Date(Date.now() + validityHours * 3600 * 1000).toISOString();
      const res = await apiFetch<{ token: string; url: string }>("/api/shares/link", {
        method: "POST",
        body: JSON.stringify({
          resource_type: resourceType,
          resource_id: resourceId,
          expires_at: expiresAt,
          allow_download: allowDownload,
          password: linkPassword.trim() || null,
        }),
      });
      const spaUrl = `${window.location.origin}/share/${res.token}`;
      setCreatedLink(spaUrl);
      onShared?.();
    } catch (error) {
      setErr(error instanceof ApiError ? error.message : "Could not generate link");
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
      <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Share “{resourceName}”</h2>
            <p className="text-xs text-slate-500">Every share is logged and withdrawable anytime</p>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="px-6 pt-4">
          <div className="flex rounded-lg bg-slate-100 p-1 text-xs font-semibold">
            <button
              type="button"
              onClick={() => setTab("internal")}
              className={`flex flex-1 items-center justify-center gap-1.5 rounded-md py-1.5 ${
                tab === "internal" ? "bg-white text-slate-900 shadow-2xs" : "text-slate-600"
              }`}
            >
              <Users className="h-3.5 w-3.5" />
              People in agency
            </button>
            <button
              type="button"
              onClick={() => setTab("external")}
              className={`flex flex-1 items-center justify-center gap-1.5 rounded-md py-1.5 ${
                tab === "external" ? "bg-white text-slate-900 shadow-2xs" : "text-slate-600"
              }`}
            >
              <Globe className="h-3.5 w-3.5" />
              External link
            </button>
          </div>
        </div>

        <div className="p-6">
          {err && <div className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">{err}</div>}
          {msg && <div className="mb-3 rounded-lg bg-emerald-50 px-3 py-2 text-xs text-emerald-700">{msg}</div>}

          {tab === "internal" ? (
            <form onSubmit={handleInternalShare} className="space-y-4">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Choose people</label>
                {users.length === 0 ? (
                  <p className="text-xs text-slate-500">User directory requires Dept Head/Admin or enter user IDs.</p>
                ) : (
                  <div className="max-h-40 space-y-1 overflow-y-auto rounded-lg border border-slate-200 p-2">
                    {users.map((u) => (
                      <label key={u.id} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1 text-xs hover:bg-slate-50">
                        <input
                          type="checkbox"
                          checked={selectedUserIds.includes(u.id)}
                          onChange={(e) => {
                            setSelectedUserIds((prev) =>
                              e.target.checked ? [...prev, u.id] : prev.filter((id) => id !== u.id),
                            );
                          }}
                        />
                        <span className="font-medium text-slate-800">{u.name || u.email}</span>
                        <span className="text-slate-400">({u.email})</span>
                      </label>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Role</label>
                <select
                  value={shareRole}
                  onChange={(e) => setShareRole(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                >
                  <option value="view">View</option>
                  <option value="comment">Comment</option>
                  <option value="download">Download</option>
                  <option value="edit">Edit</option>
                </select>
              </div>

              <button type="submit" className="w-full rounded-lg bg-[#3B66F5] py-2 text-sm font-semibold text-white">
                Share with selected
              </button>
            </form>
          ) : (
            <form onSubmit={handleCreateLink} className="space-y-4">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Validity (required)</label>
                <select
                  value={validityHours}
                  onChange={(e) => setValidityHours(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                >
                  <option value={24}>24 hours</option>
                  <option value={168}>7 days</option>
                  <option value={720}>30 days</option>
                </select>
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={allowDownload}
                  onChange={(e) => setAllowDownload(e.target.checked)}
                />
                <span>Allow download (view-only by default)</span>
              </label>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Optional password</label>
                <input
                  type="password"
                  value={linkPassword}
                  onChange={(e) => setLinkPassword(e.target.value)}
                  placeholder="Leave blank for link-only"
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                />
              </div>

              <button
                type="submit"
                className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#3B66F5] py-2 text-sm font-semibold text-white"
              >
                <Link2 className="h-4 w-4" />
                Generate External Link
              </button>

              {createdLink && (
                <div className="flex items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900">
                  <span className="truncate font-mono">{createdLink}</span>
                  <button
                    type="button"
                    onClick={() => void navigator.clipboard?.writeText(createdLink)}
                    className="inline-flex shrink-0 items-center gap-1 rounded bg-white px-2 py-1 font-medium text-emerald-800 shadow-2xs"
                  >
                    <Copy className="h-3 w-3" />
                    Copy
                  </button>
                </div>
              )}
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
