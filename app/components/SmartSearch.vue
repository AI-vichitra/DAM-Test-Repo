<script setup lang="ts">
import { useDebounceFn } from "@vueuse/core";
import { defineDamShortcuts as defineShortcuts } from "~/composables/defineShortcuts";
import { useBucket } from "~/composables/useBucket";

const route = useRoute();
const { bucket } = useBucket();

interface SearchResult {
  id: string;
  name: string;
  path: string;
  type: string;
  contentType: string;
  bucketName: string;
  preview?: string;
  deletedAt?: string;
  size?: number;
  createdAt?: string;
  score?: number;
  snippet?: string;
  source: "keyword" | "semantic";
}

const open = ref(false);
const searchTerm = ref("");
const results = ref<SearchResult[]>([]);
const loading = ref(false);
const hoveredFile = ref<SearchResult | null>(null);
const activeFilter = ref<"all" | "folder" | "file" | "semantic" | "keyword">("all");
const inputRef = ref<HTMLInputElement | null>(null);

const bucketName = computed(() => (route.params.bucket as string) || bucket.value?.name || "org");

const folderCount = computed(
  () => results.value.filter((r) => r.type === "folder" || r.contentType === "folder").length
);
const fileCount = computed(
  () => results.value.filter((r) => r.type !== "folder" && r.contentType !== "folder").length
);
const semanticCount = computed(
  () => results.value.filter((r) => r.source === "semantic").length
);
const keywordCount = computed(
  () => results.value.filter((r) => r.source === "keyword").length
);

const filteredResults = computed(() => {
  if (activeFilter.value === "all") return results.value;
  if (activeFilter.value === "folder")
    return results.value.filter((r) => r.type === "folder" || r.contentType === "folder");
  if (activeFilter.value === "file")
    return results.value.filter((r) => r.type !== "folder" && r.contentType !== "folder");
  return results.value.filter((r) => r.source === activeFilter.value);
});

// ── Hierarchy / type / date filters (DAM_V2 search parity) ────────────────
type HierarchyNode = { id: string; nodeType: string; name: string; parentId: string | null; clientGroupId?: string | null; children?: HierarchyNode[] };
const { isAdmin } = useRole();
const filters = ref({ verticalId: "", companyId: "", projectId: "", clientGroupId: "", type: "", dateFrom: "", dateTo: "" });
const showFilters = ref(false);
const hierarchyNodes = ref<HierarchyNode[]>([]);
const clientGroups = ref<Array<{ id: string; name: string }>>([]);
const FILE_TYPES = ["pdf", "image", "video", "audio", "word", "excel", "powerpoint", "psd", "ai", "indd", "archive", "text", "csv", "markdown"];
const verticals = computed(() => hierarchyNodes.value.filter((n) => n.nodeType === "vertical"));
const companies = computed(() => hierarchyNodes.value.filter((n) => n.nodeType === "company" && (!filters.value.verticalId || n.parentId === filters.value.verticalId)));
const projects = computed(() => hierarchyNodes.value.filter((n) => n.nodeType === "project" && (!filters.value.companyId || n.parentId === filters.value.companyId)));
const activeFilterCount = computed(() => Object.values(filters.value).filter(Boolean).length);
const loadFilterOptions = async () => {
  if (!isAdmin.value || hierarchyNodes.value.length) return;
  try {
    const [tree, groups] = await Promise.all([
      $fetch<HierarchyNode[]>("/api/admin/hierarchy"),
      $fetch<Array<{ id: string; name: string }>>("/api/admin/client-groups"),
    ]);
    const flat: HierarchyNode[] = [];
    const visit = (list: HierarchyNode[]) => list.forEach((node) => { flat.push(node); visit(node.children || []); });
    visit(tree || []);
    hierarchyNodes.value = flat;
    clientGroups.value = groups || [];
  } catch { /* filters stay hidden if the hierarchy cannot be loaded */ }
};
const clearFilters = () => { filters.value = { verticalId: "", companyId: "", projectId: "", clientGroupId: "", type: "", dateFrom: "", dateTo: "" }; };
watch(() => filters.value.verticalId, () => { filters.value.companyId = ""; filters.value.projectId = ""; });
watch(() => filters.value.companyId, () => { filters.value.projectId = ""; });

const doSearch = useDebounceFn(async (q: string) => {
  const hasFilters = activeFilterCount.value > 0;
  if ((!q || !q.trim()) && !hasFilters) {
    results.value = [];
    hoveredFile.value = null;
    return;
  }
  loading.value = true;
  try {
    const datasetId = typeof route.query.datasetId === "string" ? route.query.datasetId : undefined;
    // Filters use the metadata search; plain keywords keep the AI smart search.
    const data = hasFilters
      ? (await $fetch<any[]>(`/api/files/${encodeURIComponent(bucketName.value)}/search`, {
          query: { q: q || undefined, datasetId, ...Object.fromEntries(Object.entries(filters.value).filter(([, value]) => value)) },
        })).map((item) => ({ ...item, source: "keyword" as const }))
      : await $fetch<SearchResult[]>("/api/search/smart", {
          query: { q, bucket: bucketName.value, datasetId },
        });
    results.value = data || [];
    hoveredFile.value = results.value[0] || null;
  } catch (e) {
    results.value = [];
  } finally {
    loading.value = false;
  }
}, 300);

watch(searchTerm, (val) => doSearch(val));
watch(filters, () => doSearch(searchTerm.value), { deep: true });

watch(open, (val) => {
  if (val) {
    loadFilterOptions();
    nextTick(() => inputRef.value?.focus());
  } else {
    searchTerm.value = "";
    results.value = [];
    hoveredFile.value = null;
    activeFilter.value = "all";
    clearFilters();
    showFilters.value = false;
  }
});

defineShortcuts({
  meta_k: () => {
    open.value = !open.value;
  },
  escape: () => {
    if (open.value) open.value = false;
  },
});

const getPreviewUrlLocal = (file: SearchResult) => {
  if (!file.preview) return null;
  const deletedAt = file.deletedAt;
  return (
    "/preview/" +
    file.preview
      .split("/")
      .map((s: string) => encodeURIComponent(s))
      .join("/") +
    (deletedAt ? `?trashed=${new Date(deletedAt).toISOString()}` : "")
  );
};

const getFileUrl = (file: SearchResult, inline = false) => {
  return `/api/files/${file.bucketName}/download/${file.id}${inline ? "?inline=true" : ""}`;
};

const isImage = (ct: string) =>
  ct?.startsWith("image/") || ["jpg", "jpeg", "png", "webp", "gif", "avif"].some((e) => ct?.includes(e));
const isVideo = (ct: string) => ct?.startsWith("video/");
const isPdf = (ct: string) => ct === "application/pdf";
const isOffice = (ct: string) =>
  [
    "wordprocessingml",
    "spreadsheetml",
    "presentationml",
    "application/msword",
    "application/vnd.ms-excel",
    "application/vnd.ms-powerpoint",
  ].some((t) => ct?.includes(t));

const getFileIconName = (file: SearchResult) => {
  if (file.type === "folder" || file.contentType === "folder") return "lucide:folder";
  const ct = file.contentType || file.type;
  if (ct?.startsWith("image/")) return "lucide:image";
  if (ct?.startsWith("video/")) return "lucide:video";
  if (ct?.startsWith("audio/")) return "lucide:music";
  if (ct === "application/pdf") return "lucide:file-text";
  if (ct?.includes("wordprocessingml") || ct === "application/msword")
    return "vscode-icons:file-type-word";
  if (ct?.includes("spreadsheetml") || ct === "application/vnd.ms-excel")
    return "vscode-icons:file-type-excel";
  if (ct?.includes("presentationml") || ct === "application/vnd.ms-powerpoint")
    return "vscode-icons:file-type-powerpoint";
  if (ct === "text/markdown") return "lucide:file-code-2";
  return "lucide:file";
};

const getScoreColor = (score?: number) => {
  if (!score) return "text-neutral-400";
  if (score > 0.85) return "text-emerald-500";
  if (score > 0.7) return "text-amber-500";
  return "text-orange-400";
};

const navigateToFile = (file: SearchResult) => {
  open.value = false;
  const currentBucket = (route.params.bucket as string) || bucket.value?.name || file.bucketName || "org";
  const to =
    file.type === "folder" || file.contentType === "folder"
      ? `/${currentBucket}/${file.id}`
      : `/${currentBucket}/file/${file.id}`;
  navigateTo(to);
};

const formatBytes = (bytes?: number) => {
  if (!bytes) return "—";
  const sizes = ["B", "KB", "MB", "GB"];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  return `${(bytes / Math.pow(1024, i)).toFixed(1)} ${sizes[i]}`;
};

const formatDate = (d?: string) => {
  if (!d) return "—";
  return new Date(d).toLocaleDateString("en-US", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
};
</script>

<template>
  <!-- Search Trigger Button -->
  <button
    type="button"
    class="dam-control group relative mx-auto my-2.5 flex h-12 w-full cursor-pointer items-center justify-between gap-3 rounded-2xl border border-[var(--dam-line)] bg-[var(--dam-panel)] px-4 text-sm font-semibold transition-all duration-200 hover:border-[#ff5733] hover:shadow-[0_0_22px_rgba(255,87,51,0.25)]"
    @click="open = true"
    id="smart-search-trigger"
  >
    <div class="flex items-center gap-2.5 text-[var(--dam-muted)] group-hover:text-[var(--dam-ink)]">
      <Icon name="lucide:sparkles" class="size-4 text-[#ff5733]" />
      <span>Search assets, transcripts, documents &amp; AI topics...</span>
    </div>
  </button>

  <!-- Full-screen Search Modal -->
  <Teleport to="body">
    <Transition name="search-overlay">
      <div
        v-if="open"
        class="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4"
        id="smart-search-overlay"
        @keydown.escape.prevent="open = false"
      >
        <!-- Backdrop -->
        <div
          class="absolute inset-0 bg-slate-950/50 dark:bg-black/65 backdrop-blur-sm"
          @click="open = false"
        />

        <!-- Dialog -->
        <div
          class="relative z-10 flex h-[min(44rem,calc(100dvh-1rem))] min-h-0 w-full max-w-6xl flex-col overflow-hidden rounded-2xl border border-[var(--dam-line)] bg-[var(--dam-panel-solid)] text-[var(--dam-ink)] shadow-2xl sm:h-[min(44rem,calc(100dvh-2rem))]"
        >
          <!-- Search Input Row -->
          <div
            class="flex shrink-0 items-center gap-3 border-b border-[var(--dam-line)] bg-[var(--dam-panel-raised)] px-4 py-3 sm:px-5 sm:py-4"
          >
            <div class="relative flex-shrink-0">
              <Icon
                v-if="!loading"
                name="lucide:search"
                class="size-5 text-[var(--dam-muted)]"
              />
              <div
                v-else
                class="size-5 rounded-full border-2 border-primary-500 border-t-transparent animate-spin"
              />
            </div>
            <input
              ref="inputRef"
              v-model="searchTerm"
              type="text"
              placeholder="Search anything - files, content, topics..."
              class="flex-1 bg-transparent text-[var(--dam-ink)] text-base outline-none placeholder-[var(--dam-muted)] caret-primary-500 font-medium"
              id="smart-search-input"
              autocomplete="off"
              spellcheck="false"
              @keydown.escape.prevent="open = false"
            />
            <div class="flex items-center gap-2 flex-shrink-0">
              <UBadge
                label="AI Semantic"
                size="xs"
                color="primary"
                variant="subtle"
              />
              <button
                @click="open = false"
                class="p-1.5 rounded-lg hover:bg-[var(--dam-panel)] transition-colors text-[var(--dam-muted)] hover:text-[var(--dam-ink)] cursor-pointer"
              >
                <Icon name="lucide:x" class="size-4" />
              </button>
            </div>
          </div>

          <!-- Filters -->
          <div v-if="isAdmin && hierarchyNodes.length" class="shrink-0 border-b border-[var(--dam-line)] bg-[var(--dam-panel)] px-4 py-2 sm:px-5">
            <div class="flex flex-wrap items-center gap-2">
              <button type="button" class="flex items-center gap-1.5 text-xs font-semibold text-[var(--dam-muted)] hover:text-[var(--dam-ink)]" @click="showFilters = !showFilters">
                <Icon name="lucide:sliders-horizontal" class="size-3.5" />
                Filters<span v-if="activeFilterCount"> ({{ activeFilterCount }})</span>
              </button>
              <button v-if="activeFilterCount" type="button" class="text-xs text-primary-500 hover:underline" @click="clearFilters">Clear</button>
            </div>
            <div v-if="showFilters" class="mt-2 grid grid-cols-2 gap-2 md:grid-cols-4 lg:grid-cols-7">
              <select v-model="filters.verticalId" class="rounded-lg border border-[var(--dam-line)] bg-[var(--dam-bg)] px-2 py-1.5 text-xs" aria-label="Vertical">
                <option value="">All verticals</option>
                <option v-for="node in verticals" :key="node.id" :value="node.id">{{ node.name }}</option>
              </select>
              <select v-model="filters.companyId" class="rounded-lg border border-[var(--dam-line)] bg-[var(--dam-bg)] px-2 py-1.5 text-xs" aria-label="Company">
                <option value="">All companies</option>
                <option v-for="node in companies" :key="node.id" :value="node.id">{{ node.name }}</option>
              </select>
              <select v-model="filters.projectId" class="rounded-lg border border-[var(--dam-line)] bg-[var(--dam-bg)] px-2 py-1.5 text-xs" aria-label="Project" :disabled="!projects.length">
                <option value="">All projects</option>
                <option v-for="node in projects" :key="node.id" :value="node.id">{{ node.name }}</option>
              </select>
              <select v-model="filters.clientGroupId" class="rounded-lg border border-[var(--dam-line)] bg-[var(--dam-bg)] px-2 py-1.5 text-xs" aria-label="Client group">
                <option value="">All client groups</option>
                <option v-for="group in clientGroups" :key="group.id" :value="group.id">{{ group.name }}</option>
              </select>
              <select v-model="filters.type" class="rounded-lg border border-[var(--dam-line)] bg-[var(--dam-bg)] px-2 py-1.5 text-xs" aria-label="File type">
                <option value="">All types</option>
                <option v-for="type in FILE_TYPES" :key="type" :value="type">{{ type }}</option>
              </select>
              <input v-model="filters.dateFrom" type="date" class="rounded-lg border border-[var(--dam-line)] bg-[var(--dam-bg)] px-2 py-1.5 text-xs" aria-label="Uploaded from">
              <input v-model="filters.dateTo" type="date" class="rounded-lg border border-[var(--dam-line)] bg-[var(--dam-bg)] px-2 py-1.5 text-xs" aria-label="Uploaded to">
            </div>
          </div>

          <!-- Filter chips -->
          <div
            v-if="results.length > 0"
            class="flex shrink-0 items-center gap-2 overflow-x-auto border-b border-[var(--dam-line)] bg-[var(--dam-panel)] px-4 py-2.5 sm:px-5"
          >
            <button
              v-for="filter in [
                { id: 'all', label: `All (${results.length})` },
                { id: 'folder', label: `Folders (${folderCount})`, icon: 'lucide:folder' },
                { id: 'file', label: `Files (${fileCount})`, icon: 'lucide:file' },
                {
                  id: 'semantic',
                  label: `Semantic (${semanticCount})`,
                  icon: 'lucide:sparkles',
                },
                {
                  id: 'keyword',
                  label: `Keyword (${keywordCount})`,
                  icon: 'lucide:type',
                },
              ]"
              :key="filter.id"
              @click="activeFilter = filter.id as any"
              :class="[
                'flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold transition-all duration-150 cursor-pointer',
                activeFilter === filter.id
                  ? 'bg-primary-500/15 text-primary-600 dark:text-primary-300 border border-primary-500/40 shadow-sm'
                  : 'text-[var(--dam-muted)] hover:text-[var(--dam-ink)] bg-[var(--dam-panel-raised)] hover:bg-[var(--dam-panel-solid)] border border-[var(--dam-line)]',
              ]"
            >
              <Icon v-if="filter.icon" :name="filter.icon" class="size-3" />
              {{ filter.label }}
            </button>
          </div>

          <!-- Main content: Results + Preview -->
          <div class="flex flex-1 min-h-0 overflow-hidden">
            <!-- Left: Results list -->
            <div
              class="flex flex-col"
              :class="
                hoveredFile
                  ? 'hidden md:flex md:w-1/2 md:border-r md:border-[var(--dam-line)]'
                  : 'w-full'
              "
              style="transition: width 0.2s ease"
            >
              <!-- Empty / Initial state -->
              <div
                v-if="!searchTerm && results.length === 0"
                class="flex flex-col items-center justify-center py-16 text-[var(--dam-muted)]"
              >
                <div
                  class="size-16 rounded-2xl flex items-center justify-center mb-4 bg-indigo-500/10 border border-indigo-500/20"
                >
                  <Icon
                    name="lucide:sparkles"
                    class="size-8 text-primary-500 dark:text-primary-400"
                  />
                </div>
                <p class="text-sm font-semibold text-[var(--dam-ink)]">
                  Smart Search powered by AI
                </p>
                <p class="text-xs mt-1 text-[var(--dam-muted)]">
                  Search by keyword or describe what you're looking for
                </p>
                <div class="flex gap-3 mt-6">
                  <div
                    class="flex items-center gap-2 px-3 py-2 rounded-xl text-xs text-[var(--dam-ink)] border border-[var(--dam-line)] bg-[var(--dam-panel-raised)]"
                  >
                    <Icon name="lucide:type" class="size-3 text-[var(--dam-muted)]" />
                    Keyword search
                  </div>
                  <div
                    class="flex items-center gap-2 px-3 py-2 rounded-xl text-xs text-[var(--dam-ink)] border border-[var(--dam-line)] bg-[var(--dam-panel-raised)]"
                  >
                    <Icon
                      name="lucide:sparkles"
                      class="size-3 text-primary-500 dark:text-primary-400"
                    />
                    Semantic AI search
                  </div>
                </div>
              </div>

              <!-- No results -->
              <div
                v-else-if="searchTerm && !loading && results.length === 0"
                class="flex flex-col items-center justify-center py-16 text-[var(--dam-muted)]"
              >
                <Icon name="lucide:search-x" class="size-10 mb-3 text-[var(--dam-muted)]" />
                <p class="text-sm font-semibold text-[var(--dam-ink)]">No results found</p>
                <p class="text-xs mt-1 text-[var(--dam-muted)]">
                  Try different keywords or wait for more files to be indexed
                </p>
              </div>

              <!-- Results -->
              <div
                v-else
                class="overflow-y-auto flex-1 bg-[var(--dam-panel-solid)]"
              >
                <TransitionGroup name="result-list" tag="ul" class="divide-y divide-[var(--dam-line)]">
                  <li
                    v-for="(file, idx) in filteredResults"
                    :key="file.id"
                    @mouseenter="hoveredFile = file"
                    @click="navigateToFile(file)"
                    :class="[
                      'flex items-start gap-3 px-5 py-3.5 cursor-pointer transition-all duration-150 group',
                      hoveredFile?.id === file.id
                        ? 'bg-primary-500/10 border-l-2 border-l-primary-500'
                        : 'hover:bg-[var(--dam-panel-raised)]',
                    ]"
                    :id="`search-result-${idx}`"
                  >
                    <!-- File Icon -->
                    <div
                      class="size-9 rounded-xl flex items-center justify-center flex-shrink-0 mt-0.5 border border-[var(--dam-line)] bg-[var(--dam-panel-raised)]"
                    >
                      <Icon
                        :name="getFileIconName(file)"
                        class="size-5 text-[var(--dam-ink)]"
                      />
                    </div>

                    <!-- Content -->
                    <div class="flex-1 min-w-0">
                      <div class="flex items-center gap-2">
                        <span
                          class="text-sm font-semibold text-[var(--dam-ink)] truncate group-hover:text-primary-600 dark:group-hover:text-primary-300 transition-colors"
                        >
                          {{ file.name }}
                        </span>
                        <!-- Source / Type badge -->
                        <span
                          v-if="file.type === 'folder' || file.contentType === 'folder'"
                          class="flex-shrink-0 flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/35"
                        >
                          <Icon name="lucide:folder" class="size-2.5" />
                          Folder
                        </span>
                        <span
                          v-else-if="file.source === 'semantic'"
                          class="flex-shrink-0 flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border border-indigo-500/35"
                        >
                          <Icon name="lucide:sparkles" class="size-2.5" />
                          AI
                        </span>
                        <span
                          v-else
                          class="flex-shrink-0 text-[10px] font-bold px-2 py-0.5 rounded-full bg-[var(--dam-panel-raised)] text-[var(--dam-muted)] border border-[var(--dam-line)]"
                        >
                          Word Match
                        </span>

                      </div>

                      <!-- Snippet -->
                      <p
                        v-if="file.snippet"
                        class="text-xs text-[var(--dam-ink)] mt-2 line-clamp-2 leading-relaxed bg-indigo-500/5 dark:bg-white/5 border-l-2 border-l-indigo-500 px-2.5 py-1.5 rounded-r-md"
                      >
                        {{ file.snippet }}
                      </p>
                    </div>

                    <!-- Arrow hint on hover -->
                    <Icon
                      name="lucide:arrow-right"
                      class="size-4 text-[var(--dam-muted)] group-hover:text-[var(--dam-ink)] flex-shrink-0 mt-2 transition-colors"
                    />
                  </li>
                </TransitionGroup>
              </div>
            </div>

            <!-- Right: Preview Pane -->
            <Transition name="preview-slide">
              <div
                v-if="hoveredFile"
                class="flex w-full flex-col overflow-hidden md:w-1/2 bg-[var(--dam-panel)]"
                id="smart-search-preview"
              >
                <!-- Preview header -->
                <div
                  class="flex min-h-12 flex-shrink-0 items-center gap-3 border-b border-[var(--dam-line)] px-4 py-3 bg-[var(--dam-panel-raised)]"
                >
                  <button
                    type="button"
                    class="rounded-lg p-1.5 text-[var(--dam-muted)] transition-colors hover:bg-[var(--dam-panel)] hover:text-[var(--dam-ink)] md:hidden cursor-pointer"
                    aria-label="Back to search results"
                    @click="hoveredFile = null"
                  >
                    <Icon name="lucide:arrow-left" class="size-4" />
                  </button>
                  <Icon
                    :name="getFileIconName(hoveredFile)"
                    class="size-4 text-[var(--dam-muted)]"
                  />
                  <span class="min-w-0 flex-1 break-words text-sm font-semibold leading-5 text-[var(--dam-ink)]">
                    {{ hoveredFile.name }}
                  </span>
                  <button
                    @click="navigateToFile(hoveredFile)"
                    class="flex items-center gap-1 text-xs font-semibold text-primary-600 dark:text-primary-400 hover:text-primary-500 transition-colors cursor-pointer"
                  >
                    Open
                    <Icon name="lucide:external-link" class="size-3" />
                  </button>
                </div>

                <!-- Preview content -->
                <div class="flex-1 overflow-hidden relative bg-[var(--dam-panel)]">
                  <Transition name="fade" mode="out-in">
                    <div :key="hoveredFile.id" class="absolute inset-0">
                      <!-- Folder preview card -->
                      <div
                        v-if="hoveredFile.type === 'folder' || hoveredFile.contentType === 'folder'"
                        class="flex h-full w-full flex-col items-center justify-center p-6 text-center bg-[var(--dam-panel)]"
                      >
                        <div class="size-20 rounded-2xl flex items-center justify-center mb-4 bg-amber-500/15 border border-amber-500/30 shadow-lg shadow-amber-500/10">
                          <Icon name="lucide:folder" class="size-10 text-amber-500 dark:text-amber-400" />
                        </div>
                        <h3 class="text-base font-bold text-[var(--dam-ink)] max-w-md break-words">{{ hoveredFile.name }}</h3>
                        <p class="text-xs text-[var(--dam-muted)] mt-1.5 max-w-sm break-all font-mono">{{ hoveredFile.path || '/' }}</p>
                        <button
                          @click="navigateToFile(hoveredFile)"
                          class="mt-6 flex items-center gap-2 px-6 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold transition-all shadow-lg hover:shadow-amber-500/20 cursor-pointer"
                        >
                          <Icon name="lucide:folder-open" class="size-4" />
                          Open Folder
                        </button>
                      </div>
                      <!-- PDF inline -->
                      <iframe
                        v-else-if="isPdf(hoveredFile.contentType)"
                        :src="getFileUrl(hoveredFile, true)"
                        class="w-full h-full border-none"
                      />
                      <!-- Image -->
                      <div
                        v-else-if="isImage(hoveredFile.contentType)"
                        class="w-full h-full flex items-center justify-center p-4 bg-[var(--dam-panel)]"
                      >
                        <img
                          :src="
                            getPreviewUrlLocal(hoveredFile) ||
                            getFileUrl(hoveredFile, true)
                          "
                          class="max-w-full max-h-full object-contain rounded-lg shadow-lg"
                          alt="preview"
                        />
                      </div>
                      <!-- Video -->
                      <video
                        v-else-if="isVideo(hoveredFile.contentType)"
                        :src="getFileUrl(hoveredFile, true)"
                        class="w-full h-full object-contain bg-[var(--dam-panel)]"
                        controls
                        muted
                        autoplay
                        loop
                      />
                      <!-- Snippet preview for indexed docs -->
                      <div
                        v-else-if="hoveredFile.snippet"
                        class="w-full h-full overflow-auto p-5 bg-[var(--dam-panel)]"
                      >
                        <div
                          class="rounded-xl p-4 bg-indigo-500/10 border border-indigo-500/25"
                        >
                          <div class="flex items-center gap-2 mb-3">
                            <Icon
                              name="lucide:sparkles"
                              class="size-4 text-primary-500 dark:text-primary-400"
                            />
                            <span class="text-xs font-bold text-primary-600 dark:text-primary-300 uppercase tracking-wide">
                              AI Summary
                            </span>
                          </div>
                          <p
                            class="text-sm text-[var(--dam-ink)] leading-relaxed whitespace-pre-wrap font-normal"
                          >
                            {{ hoveredFile.snippet }}
                          </p>
                        </div>

                        <!-- File metadata below -->
                        <div class="mt-4 space-y-2">
                          <div
                            v-for="item in [
                              {
                                label: 'Type',
                                value: hoveredFile.contentType || hoveredFile.type,
                                icon: 'lucide:file',
                              },
                              {
                                label: 'Size',
                                value: formatBytes(hoveredFile.size),
                                icon: 'lucide:hard-drive',
                              },
                              {
                                label: 'Modified',
                                value: formatDate(hoveredFile.createdAt),
                                icon: 'lucide:calendar',
                              },
                              {
                                label: 'Path',
                                value: hoveredFile.path,
                                icon: 'lucide:folder-open',
                              },
                            ]"
                            :key="item.label"
                            class="flex items-start gap-3 px-3 py-2.5 rounded-lg border border-[var(--dam-line)] bg-[var(--dam-panel-raised)]"
                          >
                            <Icon
                              :name="item.icon"
                              class="size-3.5 text-[var(--dam-muted)] mt-0.5 flex-shrink-0"
                            />
                            <div class="flex-1 min-w-0">
                              <p class="text-[10px] text-[var(--dam-muted)] font-bold uppercase tracking-wider">
                                {{ item.label }}
                              </p>
                              <p class="mt-0.5 break-words text-xs leading-5 text-[var(--dam-ink)] font-medium [overflow-wrap:anywhere]">
                                {{ item.value }}
                              </p>
                            </div>
                          </div>
                        </div>
                      </div>
                      <!-- Generic fallback -->
                      <div
                        v-else
                        class="flex h-full w-full flex-col items-center justify-start gap-4 overflow-y-auto p-4 sm:p-6 bg-[var(--dam-panel)]"
                      >
                        <div
                          class="size-20 rounded-2xl flex items-center justify-center border border-[var(--dam-line)] bg-[var(--dam-panel-raised)]"
                        >
                          <Icon
                            :name="getFileIconName(hoveredFile)"
                            class="size-10 text-[var(--dam-ink)]"
                          />
                        </div>
                        <div class="text-center">
                          <p class="text-sm font-semibold text-[var(--dam-ink)]">
                            {{ hoveredFile.name }}
                          </p>
                          <p class="text-xs text-[var(--dam-muted)] mt-1 font-mono">
                            {{ formatBytes(hoveredFile.size) }}
                          </p>
                        </div>
                        <!-- Metadata -->
                        <div class="w-full space-y-2 mt-2">
                          <div
                            v-for="item in [
                              {
                                label: 'Type',
                                value: hoveredFile.contentType || hoveredFile.type,
                                icon: 'lucide:file',
                              },
                              {
                                label: 'Size',
                                value: formatBytes(hoveredFile.size),
                                icon: 'lucide:hard-drive',
                              },
                              {
                                label: 'Modified',
                                value: formatDate(hoveredFile.createdAt),
                                icon: 'lucide:calendar',
                              },
                              {
                                label: 'Path',
                                value: hoveredFile.path,
                                icon: 'lucide:folder-open',
                              },
                            ]"
                            :key="item.label"
                            class="flex items-start gap-3 px-3 py-2.5 rounded-lg border border-[var(--dam-line)] bg-[var(--dam-panel-raised)]"
                          >
                            <Icon
                              :name="item.icon"
                              class="size-3.5 text-[var(--dam-muted)] mt-0.5 flex-shrink-0"
                            />
                            <div class="flex-1 min-w-0">
                              <p class="text-[10px] text-[var(--dam-muted)] font-bold uppercase tracking-wider">
                                {{ item.label }}
                              </p>
                              <p class="mt-0.5 break-words text-xs leading-5 text-[var(--dam-ink)] font-medium [overflow-wrap:anywhere]">
                                {{ item.value }}
                              </p>
                            </div>
                          </div>
                        </div>
                        <UButton
                          :to="`/${hoveredFile.bucketName}/file/${hoveredFile.id}`"
                          @click="open = false"
                          label="Open File"
                          icon="lucide:external-link"
                          size="sm"
                          variant="subtle"
                        />
                      </div>
                    </div>
                  </Transition>
                </div>
              </div>
            </Transition>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
/* Overlay entrance */
.search-overlay-enter-active,
.search-overlay-leave-active {
  transition: opacity 0.15s ease;
}
.search-overlay-enter-from,
.search-overlay-leave-to {
  opacity: 0;
}
.search-overlay-enter-active .relative,
.search-overlay-leave-active .relative {
  transition: transform 0.15s ease, opacity 0.15s ease;
}
.search-overlay-enter-from .relative {
  transform: scale(0.97) translateY(-8px);
  opacity: 0;
}
.search-overlay-leave-to .relative {
  transform: scale(0.97) translateY(-8px);
  opacity: 0;
}

/* Preview panel slide */
.preview-slide-enter-active,
.preview-slide-leave-active {
  transition: opacity 0.2s ease, transform 0.2s ease;
}
.preview-slide-enter-from,
.preview-slide-leave-to {
  opacity: 0;
  transform: translateX(12px);
}

/* File content fade */
.fade-enter-active,
.fade-leave-active {
  transition: opacity 0.15s ease;
}
.fade-enter-from,
.fade-leave-to {
  opacity: 0;
}

/* Result list transition */
.result-list-enter-active {
  transition: opacity 0.2s ease, transform 0.2s ease;
}
.result-list-enter-from {
  opacity: 0;
  transform: translateY(4px);
}
.result-list-leave-active {
  display: none;
}

/* Custom scrollbar */
::-webkit-scrollbar {
  width: 4px;
}
::-webkit-scrollbar-track {
  background: transparent;
}
::-webkit-scrollbar-thumb {
  background: rgba(255, 255, 255, 0.1);
  border-radius: 2px;
}
</style>
