import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  ChevronRight,
  FileText,
  Folder,
  FolderPlus,
  LayoutGrid,
  List,
  MoreHorizontal,
  Plus,
  X,
} from "lucide-react";
import { apiFetch, formatBytes, formatRelativeTime } from "../lib/api";
import type { FileItem, OrgStructure, VocabularyItem } from "../lib/types";
import { UploadModal } from "../components/UploadModal";
import { FileDrawer } from "../components/FileDrawer";

const CARD_PALETTES = [
  "from-slate-200/80 to-blue-100/70",
  "from-purple-100/80 to-slate-200/70",
  "from-amber-100/80 to-stone-200/70",
  "from-emerald-100/70 to-lime-100/70",
];

export function BrowsePage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const queryText = searchParams.get("q") || "";
  const urlFolderId = searchParams.get("folder") || "root";

  const [structure, setStructure] = useState<OrgStructure | null>(null);
  const [vocabulary, setVocabulary] = useState<VocabularyItem[]>([]);
  const [currentFolderId, setCurrentFolderId] = useState<string>(urlFolderId);
  const [breadcrumbs, setBreadcrumbs] = useState<{ id: string; name: string; folder?: FileItem }[]>([
    { id: "root", name: "Workspace" },
  ]);
  const [items, setItems] = useState<FileItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<"grid" | "list">("grid");
  const [filterDataset, setFilterDataset] = useState("");
  const [filterType, setFilterType] = useState("");
  const [loading, setLoading] = useState(true);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [selectedFile, setSelectedFile] = useState<FileItem | null>(null);
  const [newFolderName, setNewFolderName] = useState("");
  const [showFolderInput, setShowFolderInput] = useState(false);
  const folderFormRef = useRef<HTMLFormElement | null>(null);
  const newFolderBtnRef = useRef<HTMLButtonElement | null>(null);

  const loadMeta = useCallback(async () => {
    const [structRes, vocabRes] = await Promise.all([
      apiFetch<OrgStructure>("/api/orgs/structure"),
      apiFetch<VocabularyItem[]>("/api/vocabulary"),
    ]);
    setStructure(structRes);
    setVocabulary(vocabRes);
  }, []);

  const loadItems = useCallback(
    async (cursor?: string | null) => {
      if (!cursor) setLoading(true);
      try {
        if (queryText || filterDataset || filterType) {
          const params = new URLSearchParams();
          if (queryText) params.set("q", queryText);
          if (filterDataset) params.set("data_set", filterDataset);
          if (filterType) params.set("file_type", filterType);
          const res = await apiFetch<{ total: number; results: FileItem[] }>(`/api/search?${params.toString()}`);
          setItems(res.results);
          setNextCursor(null);
        } else {
          const params = new URLSearchParams({ parent_id: currentFolderId });
          if (cursor) params.set("cursor", cursor);
          const res = await apiFetch<{ items: FileItem[]; next_cursor: string | null }>(
            `/api/files/list?${params.toString()}`,
          );
          setItems((prev) => (cursor ? [...prev, ...res.items] : res.items));
          setNextCursor(res.next_cursor || null);
        }
      } finally {
        setLoading(false);
      }
    },
    [currentFolderId, queryText, filterDataset, filterType],
  );

  // Sync breadcrumbs if page refreshed or navigated via ?folder=...
  useEffect(() => {
    setCurrentFolderId(urlFolderId);
    const tailId = breadcrumbs[breadcrumbs.length - 1]?.id;
    if (urlFolderId === "root") {
      if (breadcrumbs.length > 1) setBreadcrumbs([{ id: "root", name: "Workspace" }]);
      return;
    }
    if (tailId !== urlFolderId) {
      const rebuild = async () => {
        const trail: { id: string; name: string; folder?: FileItem }[] = [];
        let curId: string | null = urlFolderId;
        for (let i = 0; i < 8 && curId && curId !== "root"; i++) {
          try {
            const f: FileItem = await apiFetch<FileItem>(`/api/files/${encodeURIComponent(curId)}`);
            trail.unshift({ id: f.id, name: f.name, folder: f });
            curId = f.parent_id;
          } catch {
            break;
          }
        }
        setBreadcrumbs([{ id: "root", name: "Workspace" }, ...trail]);
      };
      void rebuild();
    }
  }, [urlFolderId]);

  useEffect(() => {
    void loadMeta();
  }, [loadMeta]);

  useEffect(() => {
    void loadItems();
  }, [loadItems]);

  // Reset new-folder bar when switching folders and close when clicking outside or pressing Escape
  useEffect(() => {
    setShowFolderInput(false);
    setNewFolderName("");
  }, [currentFolderId]);

  useEffect(() => {
    if (!showFolderInput) return;
    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (folderFormRef.current?.contains(target) || newFolderBtnRef.current?.contains(target)) {
        return;
      }
      setShowFolderInput(false);
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setShowFolderInput(false);
    };
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [showFolderInput]);

  const folders = useMemo(() => items.filter((i) => i.type === "folder"), [items]);
  const files = useMemo(() => items.filter((i) => i.type === "file"), [items]);

  const openFolder = (folder: FileItem) => {
    setSearchParams({ folder: folder.id });
    setCurrentFolderId(folder.id);
    setBreadcrumbs((prev) => [...prev, { id: folder.id, name: folder.name, folder }]);
  };

  const jumpBreadcrumb = (idx: number) => {
    const target = breadcrumbs[idx];
    setSearchParams(target.id === "root" ? {} : { folder: target.id });
    setCurrentFolderId(target.id);
    setBreadcrumbs(breadcrumbs.slice(0, idx + 1));
  };

  const currentFolder = breadcrumbs[breadcrumbs.length - 1]?.folder || null;
  const currentVerticalKind = useMemo(() => {
    if (!currentFolder?.vertical_id || !structure) return "client_facing";
    return structure.verticals.find((v) => v.id === currentFolder.vertical_id)?.kind || "client_facing";
  }, [currentFolder, structure]);

  const datasetNames = useMemo(() => {
    const matched = vocabulary.filter((v) => v.active && v.department_kind === currentVerticalKind);
    const fallback = vocabulary.filter((v) => v.active && v.department_kind === "client_facing");
    const list = matched.length ? matched : fallback;
    return Array.from(new Set(list.map((v) => v.value)));
  }, [vocabulary, currentVerticalKind]);

  const currentScopeLabel = breadcrumbs.map((b) => b.name).join(" > ");
  const activeTitle = queryText ? `Search: “${queryText}”` : `${breadcrumbs[breadcrumbs.length - 1]?.name || "Workspace"} library`;

  const handleCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFolderName.trim() || currentFolderId === "root") return;
    try {
      await apiFetch("/api/folders", {
        method: "POST",
        body: JSON.stringify({ parent_id: currentFolderId, name: newFolderName.trim() }),
      });
    } catch {
      // Fallback: submit folder request if role is team_member
      await apiFetch("/api/folders/requests", {
        method: "POST",
        body: JSON.stringify({ parent_folder_id: currentFolderId, requested_name: newFolderName.trim(), reason: "Requested from Browse" }),
      });
    }
    setNewFolderName("");
    setShowFolderInput(false);
    await loadItems();
  };

  return (
    <div className="space-y-5">
      {/* Breadcrumbs */}
      <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
        {breadcrumbs.map((b, idx) => (
          <React.Fragment key={`${b.id}-${idx}`}>
            {idx > 0 && <ChevronRight className="h-3.5 w-3.5 text-slate-400" />}
            <button
              type="button"
              onClick={() => jumpBreadcrumb(idx)}
              className={`hover:text-slate-900 ${idx === breadcrumbs.length - 1 ? "font-medium text-slate-700" : ""}`}
            >
              {b.name}
            </button>
          </React.Fragment>
        ))}
      </div>

      {/* Header row matching mockup */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">{activeTitle}</h1>
          <p className="mt-0.5 text-sm text-slate-500">Files and folders you have access to</p>
        </div>
        <div className="flex items-center gap-2.5">
          {currentFolderId !== "root" && (
            <button
              ref={newFolderBtnRef}
              type="button"
              onClick={() => setShowFolderInput((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              <FolderPlus className="h-4 w-4" />
              New folder
            </button>
          )}
          <button
            type="button"
            onClick={() => setUploadOpen(true)}
            className="inline-flex items-center gap-2 rounded-xl bg-[#3B66F5] px-4 py-2.5 text-sm font-semibold text-white shadow-xs hover:bg-blue-700"
          >
            <Plus className="h-4 w-4" />
            Upload files
          </button>
        </div>
      </div>

      {/* Scope indicator bar matching mockup */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-5 py-3.5">
        <div className="flex items-center gap-3 text-xs">
          <span className="text-slate-500">Current scope</span>
          <span className="font-semibold text-slate-900">{currentScopeLabel}</span>
        </div>
        <div className="rounded-lg bg-blue-50 px-3 py-1.5 text-xs font-semibold text-[#3B66F5]">
          Access: {datasetNames.slice(0, 3).join(", ")}
          {datasetNames.length > 3 ? ` + ${datasetNames.length - 3}` : ""}
        </div>
      </div>

      {showFolderInput && (
        <form
          ref={folderFormRef}
          onSubmit={handleCreateFolder}
          className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white p-3"
        >
          <input
            type="text"
            autoFocus
            value={newFolderName}
            onChange={(e) => setNewFolderName(e.target.value)}
            placeholder="New subfolder name..."
            className="flex-1 rounded-lg border border-slate-200 px-3 py-1.5 text-sm focus:border-[#3B66F5] focus:outline-none"
          />
          <button type="submit" className="rounded-lg bg-[#3B66F5] px-4 py-1.5 text-xs font-semibold text-white hover:bg-blue-700">
            Create / Request
          </button>
          <button
            type="button"
            onClick={() => {
              setShowFolderInput(false);
              setNewFolderName("");
            }}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
            title="Close"
          >
            <X className="h-4 w-4" />
          </button>
        </form>
      )}

      {/* Counts & Filter toolbar matching mockup */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 text-sm">
          <span className="font-bold text-slate-900">{files.length} assets</span>
          <span className="text-slate-300">|</span>
          <span className="text-slate-500">{folders.length} folders</span>
          {queryText && (
            <button
              type="button"
              onClick={() => setSearchParams({})}
              className="ml-2 rounded-md bg-slate-200/70 px-2 py-0.5 text-xs text-slate-700 hover:bg-slate-200"
            >
              Clear search
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <select
            value={filterDataset}
            onChange={(e) => setFilterDataset(e.target.value)}
            className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 focus:border-[#3B66F5] focus:outline-none"
          >
            <option value="">Data set (All)</option>
            {datasetNames.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>

          <select
            value={filterType}
            onChange={(e) => setFilterType(e.target.value)}
            className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 focus:border-[#3B66F5] focus:outline-none"
          >
            <option value="">File type (All)</option>
            <option value="pdf">PDF</option>
            <option value="png">PNG</option>
            <option value="jpg">JPG</option>
            <option value="psd">PSD</option>
            <option value="mp4">MP4</option>
            <option value="docx">DOCX</option>
          </select>

          <div className="inline-flex rounded-xl border border-slate-200 bg-white p-0.5">
            <button
              type="button"
              onClick={() => setViewMode("grid")}
              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold ${
                viewMode === "grid" ? "bg-blue-50 text-[#3B66F5]" : "text-slate-600"
              }`}
            >
              <LayoutGrid className="h-3.5 w-3.5" />
              Grid
            </button>
            <button
              type="button"
              onClick={() => setViewMode("list")}
              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold ${
                viewMode === "list" ? "bg-blue-50 text-[#3B66F5]" : "text-slate-600"
              }`}
            >
              <List className="h-3.5 w-3.5" />
              List
            </button>
          </div>
        </div>
      </div>

      {/* Folders row */}
      {folders.length > 0 && (
        <div className="space-y-2.5">
          <h2 className="text-xs font-semibold text-slate-500">Folders</h2>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {folders.map((folder) => (
              <button
                key={folder.id}
                type="button"
                onClick={() => openFolder(folder)}
                className="flex items-center gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 text-left transition hover:border-[#3B66F5]/50 hover:shadow-xs"
              >
                <Folder className="h-5 w-5 shrink-0 fill-[#3B66F5] text-[#3B66F5]" />
                <span className="truncate text-sm font-semibold text-slate-800">{folder.name}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Files section */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-semibold text-slate-500">Files</h2>
        </div>

        {loading ? (
          <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-400">
            Loading library...
          </div>
        ) : files.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-200 bg-white p-10 text-center text-sm text-slate-500">
            No files visible in this location. Upload files or navigate into a company/project folder.
          </div>
        ) : viewMode === "grid" ? (
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {files.map((f, idx) => (
              <div
                key={f.id}
                onClick={() => setSelectedFile(f)}
                className="group cursor-pointer overflow-hidden rounded-2xl border border-slate-200 bg-white transition hover:border-[#3B66F5]/50 hover:shadow-sm"
              >
                <div className={`relative flex h-40 items-center justify-center bg-gradient-to-br ${CARD_PALETTES[idx % CARD_PALETTES.length]}`}>
                  <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-white/80 text-xs font-bold text-slate-600 shadow-xs uppercase">
                    {f.name.split(".").pop() || "FILE"}
                  </div>
                  <span className="absolute top-3 right-3 rounded-full bg-white/90 px-2 py-0.5 text-[10px] font-semibold text-slate-700">
                    v{f.version}
                  </span>
                </div>
                <div className="p-4">
                  <div className="flex items-start gap-2.5">
                    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-[#3B66F5]">
                      <FileText className="h-4 w-4" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-xs font-semibold text-slate-900 group-hover:text-[#3B66F5]">
                        {f.name}
                      </div>
                      <div className="mt-0.5 text-[11px] text-slate-500">
                        {f.data_set || "General"} · {formatBytes(f.size)}
                      </div>
                    </div>
                  </div>
                  <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-2.5 text-[11px] text-slate-400">
                    <span>Updated {formatRelativeTime(f.updated_at)}</span>
                    <MoreHorizontal className="h-4 w-4 text-slate-400" />
                  </div>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold tracking-wider text-slate-500 uppercase">
                <tr>
                  <th className="px-4 py-3">Name</th>
                  <th className="px-4 py-3">Data Set</th>
                  <th className="px-4 py-3">Version</th>
                  <th className="px-4 py-3">Size</th>
                  <th className="px-4 py-3">Updated</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {files.map((f) => (
                  <tr
                    key={f.id}
                    onClick={() => setSelectedFile(f)}
                    className="cursor-pointer hover:bg-slate-50"
                  >
                    <td className="px-4 py-3 font-medium text-slate-900">{f.name}</td>
                    <td className="px-4 py-3 text-xs text-slate-600">{f.data_set || "—"}</td>
                    <td className="px-4 py-3 text-xs text-slate-600">v{f.version}</td>
                    <td className="px-4 py-3 text-xs text-slate-600">{formatBytes(f.size)}</td>
                    <td className="px-4 py-3 text-xs text-slate-500">{formatRelativeTime(f.updated_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {nextCursor && !queryText && (
          <div className="flex justify-center pt-2">
            <button
              type="button"
              onClick={() => void loadItems(nextCursor)}
              className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Load more
            </button>
          </div>
        )}
      </div>

      <UploadModal
        open={uploadOpen}
        onClose={() => setUploadOpen(false)}
        structure={structure}
        vocabulary={vocabulary}
        defaultFolder={currentFolder}
        onUploaded={() => void loadItems()}
        onOpenExisting={(existing) => {
          setBreadcrumbs([{ id: "root", name: "Workspace" }]);
          setSearchParams(existing.parent_id === "root" ? {} : { folder: existing.parent_id });
          setCurrentFolderId(existing.parent_id);
          setSelectedFile(existing);
        }}
      />

      <FileDrawer
        file={selectedFile}
        onClose={() => setSelectedFile(null)}
        onChanged={() => void loadItems()}
      />
    </div>
  );
}
