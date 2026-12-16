import React, { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import {
  Clock,
  Download,
  ExternalLink,
  FolderKanban,
  Layers,
  Lock,
  Pencil,
  Plus,
  RotateCcw,
  Share2,
  Star,
  Trash2,
  X,
} from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { ApiError, apiFetch, formatBytes, formatDate, formatRelativeTime } from "../lib/api";
import type { AccessRequestItem, FileItem, OrgStructure } from "../lib/types";
import { FileDrawer } from "../components/FileDrawer";
import { ShareModal } from "../components/ShareModal";

export function HomePage() {
  const { me } = useAuth();
  const [recent, setRecent] = useState<FileItem[]>([]);
  const [structure, setStructure] = useState<OrgStructure | null>(null);

  useEffect(() => {
    apiFetch<FileItem[]>("/api/audit/recent?limit=8").then(setRecent).catch(() => {});
    apiFetch<OrgStructure>("/api/orgs/structure").then(setStructure).catch(() => {});
  }, []);

  const verticalCount = structure?.verticals.length || 0;
  const companyCount = structure?.verticals.reduce((acc, v) => acc + v.companies.length, 0) || 0;
  const projectCount =
    structure?.verticals.reduce((acc, v) => acc + v.companies.reduce((a, c) => a + c.projects.length, 0), 0) || 0;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Welcome back, {me?.user.name || me?.user.email}</h1>
        <p className="mt-1 text-sm text-slate-500">
          Your workspace shows only the verticals, companies, projects, and files you have been granted.
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="text-xs font-medium text-slate-500">Accessible Verticals</div>
          <div className="mt-2 text-3xl font-bold text-slate-900">{verticalCount}</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="text-xs font-medium text-slate-500">Accessible Companies</div>
          <div className="mt-2 text-3xl font-bold text-slate-900">{companyCount}</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="text-xs font-medium text-slate-500">Accessible Projects</div>
          <div className="mt-2 text-3xl font-bold text-slate-900">{projectCount}</div>
        </div>
      </div>

      <div className="flex flex-wrap gap-3">
        <Link
          to="/browse"
          className="inline-flex items-center gap-2 rounded-xl bg-[#3B66F5] px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-700"
        >
          <FolderKanban className="h-4 w-4" />
          Open Library
        </Link>
        <Link
          to="/access-request"
          className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
        >
          Request Extra Access
        </Link>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-5">
        <h2 className="text-sm font-semibold text-slate-900">Recently opened files</h2>
        {recent.length === 0 ? (
          <p className="mt-3 text-xs text-slate-400">No files previewed or downloaded yet.</p>
        ) : (
          <div className="mt-3 divide-y divide-slate-100">
            {recent.map((f) => (
              <div key={f.id} className="flex items-center justify-between py-2.5 text-xs">
                <span className="font-medium text-slate-800">{f.name}</span>
                <span className="text-slate-400">{formatRelativeTime(f.updated_at)}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function RecentPage() {
  const [items, setItems] = useState<FileItem[]>([]);
  const [selected, setSelected] = useState<FileItem | null>(null);

  const load = useCallback(() => {
    apiFetch<FileItem[]>("/api/audit/recent").then(setItems).catch(() => {});
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  return (
    <div className="space-y-4">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-bold text-slate-900">
          <Clock className="h-6 w-6 text-[#3B66F5]" />
          Recent files
        </h1>
        <p className="text-sm text-slate-500">Last 50 files you previewed or downloaded</p>
      </div>
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-500 uppercase">
            <tr>
              <th className="px-4 py-3">File</th>
              <th className="px-4 py-3">Data Set</th>
              <th className="px-4 py-3">Size</th>
              <th className="px-4 py-3">Updated</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {items.map((f) => (
              <tr key={f.id} onClick={() => setSelected(f)} className="cursor-pointer hover:bg-slate-50">
                <td className="px-4 py-3 font-medium text-slate-900">{f.name}</td>
                <td className="px-4 py-3 text-xs text-slate-600">{f.data_set || "—"}</td>
                <td className="px-4 py-3 text-xs text-slate-600">{formatBytes(f.size)}</td>
                <td className="px-4 py-3 text-xs text-slate-500">{formatRelativeTime(f.updated_at)}</td>
              </tr>
            ))}
            {items.length === 0 && (
              <tr>
                <td colSpan={4} className="px-4 py-8 text-center text-sm text-slate-400">
                  No recent activity yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <FileDrawer file={selected} onClose={() => setSelected(null)} onChanged={load} />
    </div>
  );
}

export function FavouritesPage() {
  const [items, setItems] = useState<FileItem[]>([]);
  const [selected, setSelected] = useState<FileItem | null>(null);

  const load = useCallback(() => {
    apiFetch<FileItem[]>("/api/favourites").then(setItems).catch(() => {});
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  return (
    <div className="space-y-4">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-bold text-slate-900">
          <Star className="h-6 w-6 text-amber-500" />
          Favourites
        </h1>
        <p className="text-sm text-slate-500">Quick access to your starred files</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {items.map((f) => (
          <div key={f.id} className="flex items-center justify-between rounded-xl border border-slate-200 bg-white p-4">
            <button type="button" onClick={() => setSelected(f)} className="min-w-0 text-left">
              <div className="truncate text-sm font-semibold text-slate-900 hover:text-[#3B66F5]">{f.name}</div>
              <div className="mt-0.5 text-xs text-slate-500">
                {f.data_set || "General"} · {formatBytes(f.size)}
              </div>
            </button>
            <button
              type="button"
              onClick={async () => {
                await apiFetch(`/api/favourites/${f.id}`, { method: "DELETE" });
                load();
              }}
              className="rounded-lg p-1.5 text-amber-500 hover:bg-amber-50"
              title="Remove from favourites"
            >
              <Star className="h-4 w-4 fill-amber-400" />
            </button>
          </div>
        ))}
        {items.length === 0 && (
          <div className="col-span-full rounded-xl border border-dashed border-slate-200 bg-white p-8 text-center text-sm text-slate-400">
            No favourite files yet.
          </div>
        )}
      </div>
      <FileDrawer file={selected} onClose={() => setSelected(null)} onChanged={load} />
    </div>
  );
}

interface CollectionRow {
  id: string;
  name: string;
  company_id: string;
  item_count: number;
  created_at: string;
}

export function CollectionsPage() {
  const [searchParams] = useSearchParams();
  const requestedColId = searchParams.get("collection");
  const [collections, setCollections] = useState<CollectionRow[]>([]);
  const [companies, setCompanies] = useState<{ id: string; name: string }[]>([]);
  const [companyId, setCompanyId] = useState("");
  const [name, setName] = useState("");
  const [autoAddMatching, setAutoAddMatching] = useState(true);
  const [activeCol, setActiveCol] = useState<{
    id: string;
    name: string;
    company_id: string;
    can_edit?: boolean;
    items: FileItem[];
  } | null>(null);
  const [colRenameDraft, setColRenameDraft] = useState("");
  const [companyFiles, setCompanyFiles] = useState<FileItem[]>([]);
  const [addFileId, setAddFileId] = useState("");
  const [selectedFile, setSelectedFile] = useState<FileItem | null>(null);
  const [shareCol, setShareCol] = useState<CollectionRow | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const autoOpenedRef = useRef(false);

  const openCollection = useCallback(async (colId: string) => {
    autoOpenedRef.current = true;
    const data = await apiFetch<{
      id: string;
      name: string;
      company_id: string;
      can_edit?: boolean;
      items: FileItem[];
    }>(`/api/collections/${colId}`);
    setActiveCol(data);
    setColRenameDraft(data.name);
    try {
      const searchRes = await apiFetch<{ results: FileItem[] }>(
        `/api/search?company_id=${encodeURIComponent(data.company_id)}`,
      );
      setCompanyFiles(searchRes.results);
      const firstNotIn = searchRes.results.find((rf) => !data.items.some((it) => it.id === rf.id));
      setAddFileId((firstNotIn || searchRes.results[0])?.id || "");
    } catch {
      setCompanyFiles([]);
      setAddFileId("");
    }
  }, []);

  const load = useCallback(async () => {
    const [cols, comps] = await Promise.all([
      apiFetch<CollectionRow[]>("/api/collections"),
      apiFetch<{ id: string; name: string }[]>("/api/companies"),
    ]);
    setCollections(cols);
    setCompanies(comps);
    if (!companyId && comps[0]) setCompanyId(comps[0].id);
    if (requestedColId) {
      autoOpenedRef.current = true;
      void openCollection(requestedColId);
    } else if (cols.length > 0 && !autoOpenedRef.current) {
      void openCollection(cols[0].id);
    }
  }, [companyId, openCollection, requestedColId]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr("");
    setBusy(true);
    try {
      const created = await apiFetch<{ id: string }>("/api/collections", {
        method: "POST",
        body: JSON.stringify({
          company_id: companyId,
          name,
          auto_add_matching: autoAddMatching,
        }),
      });
      setName("");
      await openCollection(created.id);
      await load();
    } catch (error) {
      setErr(error instanceof ApiError ? error.message : "Could not create collection");
    } finally {
      setBusy(false);
    }
  };

  const handleRename = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeCol || !colRenameDraft.trim()) return;
    setErr("");
    setBusy(true);
    try {
      await apiFetch(`/api/collections/${activeCol.id}`, {
        method: "PATCH",
        body: JSON.stringify({ name: colRenameDraft.trim() }),
      });
      await openCollection(activeCol.id);
      await load();
    } catch (error) {
      setErr(error instanceof ApiError ? error.message : "Failed to rename collection");
    } finally {
      setBusy(false);
    }
  };

  const addFileIdsToActive = async (fileIds: string[]) => {
    if (!activeCol || fileIds.length === 0) return;
    setErr("");
    setBusy(true);
    try {
      for (const fid of fileIds) {
        await apiFetch(`/api/collections/${activeCol.id}/items`, {
          method: "POST",
          body: JSON.stringify({ file_id: fid }),
        });
      }
      await openCollection(activeCol.id);
      await load();
    } catch (error) {
      setErr(error instanceof ApiError ? error.message : "Failed to add file");
    } finally {
      setBusy(false);
    }
  };

  const removeFileFromActive = async (fileId: string) => {
    if (!activeCol) return;
    setErr("");
    setBusy(true);
    try {
      await apiFetch(`/api/collections/${activeCol.id}/items/${fileId}`, { method: "DELETE" });
      await openCollection(activeCol.id);
      await load();
    } catch (error) {
      setErr(error instanceof ApiError ? error.message : "Failed to remove file");
    } finally {
      setBusy(false);
    }
  };

  const activeItemIds = new Set(activeCol?.items.map((i) => i.id) || []);
  const availableCompanyFiles = companyFiles.filter((cf) => !activeItemIds.has(cf.id));
  const matchingAvailableFiles = activeCol
    ? availableCompanyFiles.filter((cf) => {
        const colLow = activeCol.name.toLowerCase();
        const tokens = colLow.split(/[^a-z0-9]+/).filter((t) => t.length >= 2);
        const hay = `${cf.name} ${cf.description || ""} ${(cf.tags || []).join(" ")}`.toLowerCase();
        return hay.includes(colLow) || tokens.some((tok) => hay.includes(tok));
      })
    : [];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-bold text-slate-900">
          <Layers className="h-6 w-6 text-[#3B66F5]" />
          Collections
        </h1>
        <p className="text-sm text-slate-500">Group files from one company to share and withdraw as a single set</p>
      </div>

      {err && <div className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">{err}</div>}

      <form onSubmit={handleCreate} className="space-y-2 rounded-xl border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap gap-3">
          <select
            value={companyId}
            onChange={(e) => setCompanyId(e.target.value)}
            className="rounded-lg border border-slate-200 px-3 py-2 text-sm"
          >
            {companies.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <input
            type="text"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="New collection name..."
            className="flex-1 rounded-lg border border-slate-200 px-3 py-2 text-sm"
          />
          <button
            type="submit"
            disabled={!companyId || busy}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#3B66F5] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
          >
            <Plus className="h-4 w-4" />
            Create collection
          </button>
        </div>
        <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-600">
          <input
            type="checkbox"
            checked={autoAddMatching}
            onChange={(e) => setAutoAddMatching(e.target.checked)}
            className="rounded border-slate-300 text-[#3B66F5]"
          />
          Auto-include existing company files matching the collection name
        </label>
      </form>

      <div className="grid gap-4 md:grid-cols-2">
        <div className="space-y-2.5">
          {collections.map((c) => {
            const isSelected = activeCol?.id === c.id;
            return (
              <div
                key={c.id}
                className={`flex items-center justify-between rounded-xl border p-4 transition-colors ${
                  isSelected ? "border-[#3B66F5] bg-blue-50/30" : "border-slate-200 bg-white"
                }`}
              >
                <button type="button" onClick={() => void openCollection(c.id)} className="min-w-0 flex-1 text-left">
                  <div className="text-sm font-semibold text-slate-900 hover:text-[#3B66F5]">{c.name}</div>
                  <div className="text-xs text-slate-500">{c.item_count} item(s)</div>
                </button>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void openCollection(c.id)}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:border-[#3B66F5] hover:text-[#3B66F5]"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                    Manage
                  </button>
                  <button
                    type="button"
                    onClick={() => setShareCol(c)}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <Share2 className="h-3.5 w-3.5" />
                    Share
                  </button>
                </div>
              </div>
            );
          })}
          {collections.length === 0 && (
            <div className="rounded-xl border border-dashed border-slate-200 bg-white p-8 text-center text-sm text-slate-400">
              No collections created yet.
            </div>
          )}
        </div>

        {activeCol && (
          <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-slate-900">
                {activeCol.name} <span className="text-xs font-normal text-slate-500">({activeCol.items.length} file(s))</span>
              </h2>
              <form onSubmit={handleRename} className="flex gap-1.5">
                <input
                  type="text"
                  value={colRenameDraft}
                  onChange={(e) => setColRenameDraft(e.target.value)}
                  className="w-36 rounded-lg border border-slate-200 px-2.5 py-1 text-xs focus:border-[#3B66F5] focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={busy || !colRenameDraft.trim() || colRenameDraft.trim() === activeCol.name}
                  className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  Rename
                </button>
              </form>
            </div>

            {matchingAvailableFiles.length > 0 && (
              <div className="space-y-2 rounded-lg border border-blue-100 bg-blue-50/60 p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-800">
                    Matching company files ({matchingAvailableFiles.length})
                  </span>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void addFileIdsToActive(matchingAvailableFiles.map((m) => m.id))}
                    className="rounded-lg bg-[#3B66F5] px-2.5 py-1 text-[11px] font-medium text-white hover:bg-blue-700 disabled:opacity-50"
                  >
                    Add all matching
                  </button>
                </div>
                <div className="space-y-1">
                  {matchingAvailableFiles.map((mf) => (
                    <div key={mf.id} className="flex items-center justify-between gap-2 text-xs">
                      <span className="truncate text-slate-700">{mf.name}</span>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void addFileIdsToActive([mf.id])}
                        className="shrink-0 rounded border border-blue-200 bg-white px-2 py-0.5 text-[11px] font-medium text-[#3B66F5] hover:bg-blue-50"
                      >
                        + Add
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="flex gap-2">
              {companyFiles.length > 0 ? (
                <select
                  value={addFileId}
                  onChange={(e) => setAddFileId(e.target.value)}
                  className="flex-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs"
                >
                  {(availableCompanyFiles.length > 0 ? availableCompanyFiles : companyFiles).map((cf) => (
                    <option key={cf.id} value={cf.id}>
                      {cf.name}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  value={addFileId}
                  onChange={(e) => setAddFileId(e.target.value)}
                  placeholder="Paste File ID (must belong to same company)"
                  className="flex-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs"
                />
              )}
              <button
                type="button"
                disabled={busy || !addFileId.trim()}
                onClick={() => void addFileIdsToActive([addFileId.trim()])}
                className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50"
              >
                Add file
              </button>
            </div>

            <div className="divide-y divide-slate-100">
              {activeCol.items.map((f) => (
                <div key={f.id} className="flex items-center justify-between gap-2 py-2 text-xs">
                  <button
                    type="button"
                    onClick={() => setSelectedFile(f)}
                    className="min-w-0 flex-1 truncate text-left font-medium text-slate-800 hover:text-[#3B66F5] hover:underline"
                  >
                    {f.name} <span className="font-normal text-slate-400">({formatBytes(f.size)})</span>
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void removeFileFromActive(f.id)}
                    className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-red-200 px-2 py-0.5 text-[11px] font-medium text-red-600 hover:bg-red-50"
                  >
                    <Trash2 className="h-3 w-3" />
                    Remove
                  </button>
                </div>
              ))}
              {activeCol.items.length === 0 && <p className="py-4 text-xs text-slate-400">No items in collection.</p>}
            </div>
          </div>
        )}
      </div>

      <FileDrawer
        file={selectedFile}
        onClose={() => setSelectedFile(null)}
        onChanged={() => {
          void load();
          if (activeCol) void openCollection(activeCol.id);
        }}
      />

      {shareCol && (
        <ShareModal
          open={Boolean(shareCol)}
          onClose={() => setShareCol(null)}
          resourceType="collection"
          resourceId={shareCol.id}
          resourceName={shareCol.name}
        />
      )}
    </div>
  );
}

export function SharedPage() {
  const navigate = useNavigate();
  const [sharedWithMe, setSharedWithMe] = useState<
    {
      share_id: string;
      resource_type: string;
      resource_id: string;
      role: string;
      shared_by_name?: string;
      can_manage_access?: boolean;
      resource: (Partial<FileItem> & { name: string }) | null;
    }[]
  >([]);
  const [outgoing, setOutgoing] = useState<{
    internal: {
      id: string;
      resource_type: string;
      resource_id: string;
      resource_name?: string;
      target_type: string;
      target_id: string;
      target_name?: string;
      target_email?: string | null;
      role: string;
      revoked_at: string | null;
    }[];
    links: {
      id: string;
      resource_type: string;
      resource_id: string;
      resource_name?: string;
      token: string;
      expires_at: string;
      allow_download: boolean;
      view_count: number;
      download_count: number;
      revoked_at: string | null;
    }[];
  }>({ internal: [], links: [] });
  const [selectedFile, setSelectedFile] = useState<FileItem | null>(null);
  const [activeCollection, setActiveCollection] = useState<{
    id: string;
    name: string;
    company_id: string;
    can_manage_access: boolean;
    items: FileItem[];
  } | null>(null);
  const [shareModalTarget, setShareModalTarget] = useState<{
    resourceType: "file" | "folder" | "collection";
    resourceId: string;
    resourceName: string;
  } | null>(null);
  const [colErr, setColErr] = useState("");

  const load = useCallback(async () => {
    const [swm, out] = await Promise.all([
      apiFetch<typeof sharedWithMe>("/api/shares/shared-with-me"),
      apiFetch<typeof outgoing>("/api/shares/outgoing"),
    ]);
    setSharedWithMe(swm);
    setOutgoing(out);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const openSharedCollection = async (collectionId: string, canManageAccess: boolean) => {
    setColErr("");
    try {
      const data = await apiFetch<{
        id: string;
        name: string;
        company_id: string;
        can_edit?: boolean;
        items: FileItem[];
      }>(`/api/collections/${collectionId}`);
      setActiveCollection({
        id: data.id,
        name: data.name,
        company_id: data.company_id,
        can_manage_access: canManageAccess,
        items: data.items,
      });
    } catch (e) {
      setColErr(e instanceof ApiError ? e.message : "Could not open shared collection");
    }
  };

  const openSharedItem = (s: (typeof sharedWithMe)[number]) => {
    if (s.resource_type === "file" && s.resource) {
      setSelectedFile(s.resource as FileItem);
    } else if (s.resource_type === "folder") {
      navigate(`/browse?folder=${encodeURIComponent(s.resource_id)}`);
    } else if (s.resource_type === "collection") {
      void openSharedCollection(s.resource_id, Boolean(s.can_manage_access));
    }
  };

  const updateShareRole = async (shareId: string, nextRole: string) => {
    setColErr("");
    try {
      await apiFetch(`/api/shares/${shareId}`, {
        method: "PATCH",
        body: JSON.stringify({ role: nextRole }),
      });
      await load();
    } catch (err) {
      setColErr(err instanceof ApiError ? err.message : "Failed to update access role");
    }
  };

  const revoke = async (id: string) => {
    await apiFetch(`/api/shares/${id}/revoke`, { method: "POST" });
    await load();
  };

  const activeColGrants = activeCollection
    ? outgoing.internal.filter((s) => s.resource_id === activeCollection.id && !s.revoked_at)
    : [];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-bold text-slate-900">
          <Share2 className="h-6 w-6 text-[#3B66F5]" />
          Shared
        </h1>
        <p className="text-sm text-slate-500">View shared items and manage access grants, members, and links</p>
      </div>

      {colErr && <div className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">{colErr}</div>}

      <div className="rounded-xl border border-slate-200 bg-white p-5">
        <h2 className="text-sm font-semibold text-slate-900">Shared with me</h2>
        <div className="mt-3 divide-y divide-slate-100">
          {sharedWithMe.map((s) => (
            <div key={s.share_id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => openSharedItem(s)}
                  className="font-medium text-slate-900 hover:text-[#3B66F5] hover:underline"
                >
                  {s.resource?.name || s.resource_id}
                </button>
                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                  Access: {s.role}
                </span>
                {s.shared_by_name && <span className="text-xs text-slate-400">by {s.shared_by_name}</span>}
              </div>
              <div className="flex items-center gap-2">
                <span className="text-xs text-slate-400">{s.resource_type}</span>
                {s.can_manage_access && (
                  <button
                    type="button"
                    onClick={() =>
                      setShareModalTarget({
                        resourceType: s.resource_type as "file" | "folder" | "collection",
                        resourceId: s.resource_id,
                        resourceName: s.resource?.name || s.resource_id,
                      })
                    }
                    className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1 text-xs font-medium text-[#3B66F5] hover:bg-blue-100"
                  >
                    <Share2 className="h-3 w-3" />
                    Manage access
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => openSharedItem(s)}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:border-[#3B66F5] hover:text-[#3B66F5]"
                >
                  Open
                </button>
              </div>
            </div>
          ))}
          {sharedWithMe.length === 0 && <p className="py-4 text-xs text-slate-400">Nothing shared with you yet.</p>}
        </div>
      </div>

      {activeCollection && (
        <div className="space-y-4 rounded-xl border border-blue-200 bg-white p-5 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-semibold text-slate-900">{activeCollection.name}</h3>
              <p className="text-xs text-slate-500">
                Shared collection · {activeCollection.items.length} file(s)
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {activeCollection.can_manage_access && (
                <button
                  type="button"
                  onClick={() =>
                    setShareModalTarget({
                      resourceType: "collection",
                      resourceId: activeCollection.id,
                      resourceName: activeCollection.name,
                    })
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#3B66F5] px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add member / Share
                </button>
              )}
              <Link
                to={`/collections?collection=${encodeURIComponent(activeCollection.id)}`}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Open in Collections
              </Link>
              <button
                type="button"
                onClick={() => setActiveCollection(null)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
                aria-label="Close collection"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {activeColGrants.length > 0 && (
            <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3">
              <div className="text-xs font-semibold text-slate-800">Access grants on this collection</div>
              <div className="divide-y divide-slate-200/70">
                {activeColGrants.map((g) => (
                  <div key={g.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs">
                    <div>
                      <span className="font-medium text-slate-900">{g.target_name || g.target_id}</span>
                      {g.target_email && <span className="ml-1.5 text-slate-500">({g.target_email})</span>}
                    </div>
                    <div className="flex items-center gap-2">
                      <select
                        value={g.role}
                        onChange={(e) => void updateShareRole(g.id, e.target.value)}
                        className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs"
                      >
                        <option value="view">view</option>
                        <option value="comment">comment</option>
                        <option value="download">download</option>
                        <option value="edit">edit</option>
                      </select>
                      <button
                        type="button"
                        onClick={() => void revoke(g.id)}
                        className="rounded-lg border border-red-200 bg-white px-2 py-1 text-xs font-medium text-red-600 hover:bg-red-50"
                      >
                        Revoke
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="divide-y divide-slate-100">
            {activeCollection.items.map((f) => (
              <div key={f.id} className="flex items-center justify-between gap-2 py-2 text-xs">
                <button
                  type="button"
                  onClick={() => setSelectedFile(f)}
                  className="text-left font-medium text-slate-800 hover:text-[#3B66F5] hover:underline"
                >
                  {f.name} <span className="text-slate-400">({formatBytes(f.size)})</span>
                </button>
                <span className="text-[11px] text-slate-400">Click to preview</span>
              </div>
            ))}
            {activeCollection.items.length === 0 && (
              <p className="py-4 text-xs text-slate-400">
                No files in this collection yet. Use &ldquo;Open in Collections&rdquo; to add files.
              </p>
            )}
          </div>
        </div>
      )}

      <div className="rounded-xl border border-slate-200 bg-white p-5">
        <h2 className="text-sm font-semibold text-slate-900">Outgoing external links</h2>
        <div className="mt-3 divide-y divide-slate-100">
          {outgoing.links.map((l) => (
            <div key={l.id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-xs">
              <div>
                <div className="mb-0.5 flex items-center gap-2">
                  <span className="font-semibold text-slate-900">{l.resource_name || l.resource_id}</span>
                  <span className="text-slate-400">({l.resource_type})</span>
                </div>
                <Link className="inline-flex items-center gap-1 font-mono font-semibold text-[#3B66F5] hover:underline" to={`/share/${l.token}`}>
                  /share/{l.token.slice(0, 12)}...
                  <ExternalLink className="h-3 w-3" />
                </Link>
                <div className="mt-0.5 text-slate-500">
                  Expires {formatDate(l.expires_at)} · {l.allow_download ? "Download allowed" : "View only"} · Views:{" "}
                  {l.view_count} · Downloads: {l.download_count}
                </div>
              </div>
              {l.revoked_at ? (
                <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-slate-500">Revoked</span>
              ) : (
                <button
                  type="button"
                  onClick={() => void revoke(l.id)}
                  className="rounded-lg border border-red-200 px-2.5 py-1 font-medium text-red-600 hover:bg-red-50"
                >
                  Revoke link
                </button>
              )}
            </div>
          ))}
          {outgoing.links.length === 0 && <p className="py-4 text-xs text-slate-400">No external links created.</p>}
        </div>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-5">
        <h2 className="text-sm font-semibold text-slate-900">Outgoing internal shares</h2>
        <div className="mt-3 divide-y divide-slate-100">
          {outgoing.internal.map((s) => (
            <div key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-slate-900">{s.resource_name || s.resource_id}</span>
                <span className="text-slate-400">({s.resource_type})</span>
                <span className="text-slate-500">→ {s.target_name || s.target_id}</span>
                {s.target_email && <span className="text-slate-400">({s.target_email})</span>}
              </div>
              {s.revoked_at ? (
                <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-slate-500">Revoked</span>
              ) : (
                <div className="flex items-center gap-2">
                  <select
                    value={s.role}
                    onChange={(e) => void updateShareRole(s.id, e.target.value)}
                    className="rounded-lg border border-slate-200 px-2 py-1 text-xs"
                  >
                    <option value="view">view</option>
                    <option value="comment">comment</option>
                    <option value="download">download</option>
                    <option value="edit">edit</option>
                  </select>
                  <button
                    type="button"
                    onClick={() => void revoke(s.id)}
                    className="rounded-lg border border-red-200 px-2.5 py-1 font-medium text-red-600 hover:bg-red-50"
                  >
                    Revoke
                  </button>
                </div>
              )}
            </div>
          ))}
          {outgoing.internal.length === 0 && <p className="py-4 text-xs text-slate-400">No internal shares created.</p>}
        </div>
      </div>

      {shareModalTarget && (
        <ShareModal
          open={Boolean(shareModalTarget)}
          onClose={() => setShareModalTarget(null)}
          resourceType={shareModalTarget.resourceType}
          resourceId={shareModalTarget.resourceId}
          resourceName={shareModalTarget.resourceName}
          onShared={() => void load()}
        />
      )}

      <FileDrawer
        file={selectedFile}
        onClose={() => setSelectedFile(null)}
        onChanged={() => {
          void load();
          if (activeCollection) {
            void openSharedCollection(activeCollection.id, activeCollection.can_manage_access);
          }
        }}
      />
    </div>
  );
}

export function TrashPage() {
  const { me } = useAuth();
  const [items, setItems] = useState<FileItem[]>([]);

  const load = useCallback(() => {
    apiFetch<FileItem[]>("/api/files/trash").then(setItems).catch(() => {});
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  return (
    <div className="space-y-4">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-bold text-slate-900">
          <Trash2 className="h-6 w-6 text-slate-600" />
          Trash
        </h1>
        <p className="text-sm text-slate-500">Deleted items remain recoverable for 30 days</p>
      </div>
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-500 uppercase">
            <tr>
              <th className="px-4 py-3">Item</th>
              <th className="px-4 py-3">Type</th>
              <th className="px-4 py-3">Deleted</th>
              <th className="px-4 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {items.map((item) => (
              <tr key={item.id}>
                <td className="px-4 py-3 font-medium text-slate-900">{item.name}</td>
                <td className="px-4 py-3 text-xs text-slate-500 capitalize">{item.type}</td>
                <td className="px-4 py-3 text-xs text-slate-500">{formatDate(item.deleted_at)}</td>
                <td className="px-4 py-3 text-right">
                  <div className="inline-flex gap-2">
                    <button
                      type="button"
                      onClick={async () => {
                        await apiFetch(`/api/files/${item.id}/restore`, { method: "POST" });
                        load();
                      }}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      Restore
                    </button>
                    {me?.active_role === "admin" && (
                      <button
                        type="button"
                        onClick={async () => {
                          await apiFetch(`/api/files/${item.id}/purge`, { method: "DELETE" });
                          load();
                        }}
                        className="rounded-lg border border-red-200 px-2.5 py-1 text-xs font-medium text-red-600 hover:bg-red-50"
                      >
                        Purge
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
            {items.length === 0 && (
              <tr>
                <td colSpan={4} className="px-4 py-8 text-center text-sm text-slate-400">
                  Trash is empty.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function AccessRequestPage() {
  const [requests, setRequests] = useState<AccessRequestItem[]>([]);
  const [scopeType, setScopeType] = useState("company");
  const [scopeId, setScopeId] = useState("");
  const [reason, setReason] = useState("");
  const [msg, setMsg] = useState("");

  const load = useCallback(() => {
    apiFetch<AccessRequestItem[]>("/api/access/requests").then(setRequests).catch(() => {});
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiFetch("/api/access/requests", {
      method: "POST",
      body: JSON.stringify({ scope_type: scopeType, scope_id: scopeId.trim(), reason }),
    });
    setScopeId("");
    setReason("");
    setMsg("Request submitted for review.");
    load();
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Request Access</h1>
        <p className="text-sm text-slate-500">Need access to another client or restricted project? Submit a request.</p>
      </div>
      {msg && <div className="rounded-lg bg-emerald-50 px-3 py-2 text-xs text-emerald-700">{msg}</div>}
      <form onSubmit={handleSubmit} className="max-w-xl space-y-3 rounded-xl border border-slate-200 bg-white p-5">
        <div className="grid grid-cols-2 gap-3">
          <select value={scopeType} onChange={(e) => setScopeType(e.target.value)} className="rounded-lg border border-slate-200 px-3 py-2 text-sm">
            <option value="vertical">Vertical</option>
            <option value="company">Company</option>
            <option value="project">Project</option>
          </select>
          <input
            type="text"
            required
            value={scopeId}
            onChange={(e) => setScopeId(e.target.value)}
            placeholder="Target Scope ID"
            className="rounded-lg border border-slate-200 px-3 py-2 text-sm"
          />
        </div>
        <textarea
          required
          rows={3}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="Why do you need access?"
          className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
        />
        <button type="submit" className="rounded-lg bg-[#3B66F5] px-4 py-2 text-sm font-semibold text-white">
          Submit Request
        </button>
      </form>

      <div className="rounded-xl border border-slate-200 bg-white p-5">
        <h2 className="text-sm font-semibold text-slate-900">My Requests</h2>
        <div className="mt-3 divide-y divide-slate-100">
          {requests.map((r) => (
            <div key={r.id} className="flex items-center justify-between py-2.5 text-xs">
              <div>
                <span className="font-semibold text-slate-800">{r.scope_name}</span> ({r.scope_type}) — {r.reason}
              </div>
              <span className="rounded-full bg-slate-100 px-2.5 py-0.5 font-medium capitalize text-slate-700">
                {r.status}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export function PublicSharePage() {
  const { token = "" } = useParams();
  const [password, setPassword] = useState("");
  const [needsPassword, setNeedsPassword] = useState(false);
  const [data, setData] = useState<{
    resource_type: string;
    name: string;
    mime_type?: string;
    size?: number;
    allow_download: boolean;
    expires_at: string;
    items?: { id: string; name: string; size: number }[];
  } | null>(null);
  const [err, setErr] = useState("");

  const loadShare = useCallback(
    async (pw?: string) => {
      setErr("");
      try {
        const q = pw ? `?password=${encodeURIComponent(pw)}` : "";
        const resp = await fetch(`/s/${encodeURIComponent(token)}${q}`);
        if (resp.status === 401) {
          setNeedsPassword(true);
          return;
        }
        if (!resp.ok) {
          setErr("This link is invalid, expired, or has been withdrawn.");
          return;
        }
        setNeedsPassword(false);
        setData(await resp.json());
      } catch {
        setErr("Unable to load shared link.");
      }
    },
    [token],
  );

  useEffect(() => {
    void loadShare();
  }, [loadShare]);

  const pwQuery = password ? `?password=${encodeURIComponent(password)}` : "";

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#F8FAFC] p-4">
      <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
        <div className="mb-4 text-xs font-semibold tracking-wider text-[#3B66F5] uppercase">DAM Shared Link</div>
        {err ? (
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-6 text-center text-sm text-slate-600">{err}</div>
        ) : needsPassword ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void loadShare(password);
            }}
            className="space-y-3"
          >
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-800">
              <Lock className="h-4 w-4 text-slate-500" />
              Password protected link
            </div>
            <input
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter share password"
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
            />
            <button type="submit" className="w-full rounded-lg bg-[#3B66F5] py-2 text-sm font-semibold text-white">
              Unlock
            </button>
          </form>
        ) : !data ? (
          <p className="text-sm text-slate-500">Loading shared asset...</p>
        ) : (
          <div className="space-y-4">
            <h1 className="text-lg font-bold text-slate-900">{data.name}</h1>
            <div className="text-xs text-slate-500">
              Expires {formatDate(data.expires_at)} · {data.allow_download ? "Download enabled" : "View only"}
            </div>
            {data.resource_type === "file" ? (
              <div className="flex gap-3 pt-2">
                <a
                  href={`/s/${encodeURIComponent(token)}/content${pwQuery}`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  Preview
                </a>
                {data.allow_download && (
                  <a
                    href={`/s/${encodeURIComponent(token)}/download${pwQuery}`}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#3B66F5] px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700"
                  >
                    <Download className="h-4 w-4" />
                    Download ({formatBytes(data.size || 0)})
                  </a>
                )}
              </div>
            ) : (
              <div className="divide-y divide-slate-100 rounded-lg border border-slate-200 p-3">
                {(data.items || []).map((it) => (
                  <div key={it.id} className="flex justify-between py-2 text-xs">
                    <span>{it.name}</span>
                    <span className="text-slate-400">{formatBytes(it.size)}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
