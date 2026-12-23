<script setup lang="ts">
import { useDebounceFn } from "@vueuse/core";
import { useBucket } from "~/composables/useBucket";
import { useRole } from "~/composables/useRole";
import { replaceDirectoryBranch } from "~~/shared/utils/folder-upload-target";
import { loadAllDirectoryPages } from "~~/shared/utils/directory-pagination";

const route = useRoute();
const { orgType, isAdmin, isDeptHead, canApproveUsers, canEditNomenclature } = useRole();
const { bucket } = useBucket();
const bucketName = computed(() => (route.params.bucket as string) || bucket.value?.name || "org");

// Show sidebar across bucket views as well as admin & dept-head pages
const isVisible = computed(() => !!route.params.bucket || route.path.startsWith("/admin") || route.path.startsWith("/dept-head"));

const files = ref<any[]>([]);
const loading = ref(false);
const loadError = ref<string | null>(null);

let directoryPollTimer: ReturnType<typeof setInterval> | null = null;

const fetchContents = async (options: { silent?: boolean } = {}) => {
  if (!options.silent && !files.value.length) {
    loading.value = true;
  }
  loadError.value = null;
  try {
    const isGDrive = orgType.value === "gdrive" || (bucketName.value && bucketName.value.startsWith("gdrive_"));
    const url = isGDrive ? `/api/gdrive/list/root` : `/api/files/list/${bucketName.value}/root`;
    const data = await loadAllDirectoryPages<any>((page) => $fetch<any>(url, {
      query: {
        page,
        sortBy: 'name',
        order: 'asc',
        t: Date.now(),
      },
      timeout: 30000,
    }));
    files.value = replaceDirectoryBranch(files.value, data, true);
  } catch (err: any) {
    if (!options.silent) {
      console.error("Error fetching root directory contents:", err);
      loadError.value = err?.data?.message || err?.message || "Directory could not be loaded.";
    }
  } finally {
    if (!options.silent) {
      loading.value = false;
    }
  }
};

const refreshTrigger = useState("files-refresh-trigger", () => 0);

watch(refreshTrigger, () => {
  fetchContents();
});

watch(bucketName, (newVal, oldVal) => {
  if (newVal && newVal !== oldVal) {
    fetchContents();
  }
});

onMounted(() => {
  fetchContents();
  if (import.meta.client) {
    directoryPollTimer = setInterval(() => {
      fetchContents({ silent: true });
    }, 3000);
  }
});

onBeforeUnmount(() => {
  if (directoryPollTimer) {
    clearInterval(directoryPollTimer);
    directoryPollTimer = null;
  }
  stopSidebarResize();
});
const sidebarRef = ref<HTMLElement | null>(null);
const sidebarWidth = useState<number>("dam-sidebar-width", () => 272);
const foldersOpen = useState<boolean>("dam-sidebar-folders-open", () => true);

const hasGovernanceAccess = computed(
  () => isAdmin.value || isDeptHead.value || canApproveUsers.value || canEditNomenclature.value,
);

const isGovernanceActive = computed(
  () => route.path.startsWith("/admin") || route.path.startsWith("/dept-head"),
);
const SIDEBAR_PREFERENCES_KEY = "dam-sidebar-preferences";
const clampSidebarWidth = (value: number) => Math.min(720, Math.max(232, value));

const stopSidebarResize = () => {
  if (!import.meta.client) return;
  document.removeEventListener("pointermove", resizeSidebar);
  document.removeEventListener("pointerup", stopSidebarResize);
  document.body.style.cursor = "";
  document.body.style.userSelect = "";
};
const resizeSidebar = (event: PointerEvent) => {
  sidebarWidth.value = clampSidebarWidth(event.clientX);
};
const startSidebarResize = (event: PointerEvent) => {
  event.preventDefault();
  document.body.style.cursor = "col-resize";
  document.body.style.userSelect = "none";
  document.addEventListener("pointermove", resizeSidebar);
  document.addEventListener("pointerup", stopSidebarResize);
};
const resetSidebarWidth = () => {
  sidebarWidth.value = 272;
};

onMounted(() => {
  const stored = localStorage.getItem(SIDEBAR_PREFERENCES_KEY);
  if (!stored) return;
  try {
    const preferences = JSON.parse(stored);
    sidebarWidth.value = clampSidebarWidth(Number(preferences.width) || 272);
    foldersOpen.value = preferences.foldersOpen ?? true;
  } catch {
    localStorage.removeItem(SIDEBAR_PREFERENCES_KEY);
  }
});

const persistSidebarPreferences = useDebounceFn(() => {
  if (!import.meta.client) return;
  localStorage.setItem(SIDEBAR_PREFERENCES_KEY, JSON.stringify({
    width: sidebarWidth.value,
    foldersOpen: foldersOpen.value,
  }));
}, 120);

watch([sidebarWidth, foldersOpen], persistSidebarPreferences);
const libraryLinks = computed(() => [
  { label: "All assets", icon: "lucide:layout-grid", to: `/${bucketName.value}` },
  { label: "Recent", icon: "lucide:clock-3", to: `/${bucketName.value}/recent` },
  { label: "Favorites", icon: "lucide:star", to: `/${bucketName.value}/favorites` },
  { label: "Collections", icon: "lucide:layers-3", to: `/${bucketName.value}/collections` },
  { label: "Shared with me", icon: "lucide:circle-user", to: `/${bucketName.value}/shared` },
  { label: "Published", icon: "lucide:globe-2", to: `/${bucketName.value}/published` },
  { label: "Trash", icon: "lucide:trash-2", to: `/${bucketName.value}/trash` },
]);
const isLibraryLinkActive = (to: string) => route.path === to;

const isFolderNode = (a: any) =>
  a?.type === "folder" || a?.contentType === "folder" || a?.type === "directory" || (!a?.contentType && !a?.size && a?.name && !a?.name.includes("."));

const sortedFiles = computed(() => {
  return [...files.value].sort((a: any, b: any) => {
    const aIsFolder = isFolderNode(a);
    const bIsFolder = isFolderNode(b);
    if (aIsFolder && !bIsFolder) return -1;
    if (!aIsFolder && bIsFolder) return 1;
    return (a?.name || "").localeCompare(b?.name || "", undefined, { sensitivity: "base" });
  });
});

const treeFilterTab = ref<"all" | "folders" | "files">("all");
const treeFolders = computed(() => sortedFiles.value.filter(isFolderNode));
const treeFiles = computed(() => sortedFiles.value.filter((f) => !isFolderNode(f)));
const displayTreeFiles = computed(() => {
  if (treeFilterTab.value === "folders") return treeFolders.value;
  if (treeFilterTab.value === "files") return treeFiles.value;
  return sortedFiles.value;
});
</script>

<template>
  <aside
    v-if="isVisible"
    ref="sidebarRef"
    class="dam-glass dam-workspace-sidebar fixed bottom-0 left-0 top-0 z-10 hidden flex-col overflow-hidden border-r border-[var(--dam-line)] pt-20 pb-2 shadow-[var(--dam-shadow-soft)] sm:flex"
    :style="{ width: `${sidebarWidth}px` }"
  >
    <!-- Fixed Library Section (no scrollbar) -->
    <section class="shrink-0 border-b border-[var(--dam-line)] px-3 py-2.5">
      <div class="mb-1.5 flex items-center justify-between px-2 py-0.5">
        <span class="dam-kicker">Library</span>
        <UIcon name="lucide:library-big" class="size-3.5 text-primary-500" />
      </div>
      <nav id="dam-library-section" class="grid grid-cols-1 gap-0.5">
        <NuxtLink
          v-for="link in libraryLinks"
          :key="link.label"
          :to="link.to"
          :class="[
            'group flex min-w-0 items-center gap-2.5 rounded-xl border px-2.5 py-1.5 text-left text-[13px] font-medium transition duration-150 hover:border-[var(--dam-line)] hover:bg-[var(--dam-panel-raised)] hover:text-[var(--dam-ink)]',
            isLibraryLinkActive(link.to)
              ? 'border-primary-500/35 bg-primary-500/10 text-primary-500 font-semibold'
              : 'border-transparent text-[var(--dam-muted)]',
          ]"
          :aria-current="isLibraryLinkActive(link.to) ? 'page' : undefined"
        >
          <span :class="['flex size-6 shrink-0 items-center justify-center rounded-lg transition', isLibraryLinkActive(link.to) ? 'bg-primary-500 text-white shadow-sm shadow-primary-500/20' : 'bg-[var(--dam-panel-raised)] text-[var(--dam-muted)] group-hover:text-primary-500']"><UIcon :name="link.icon" class="size-3.5" /></span>
          <span class="truncate">{{ link.label }}</span>
        </NuxtLink>
        <NuxtLink
          v-if="hasGovernanceAccess"
          to="/admin/governance"
          :class="[
            'group flex min-w-0 items-center gap-2.5 rounded-xl border px-2.5 py-1.5 text-left text-[13px] font-medium transition duration-150 hover:border-[var(--dam-line)] hover:bg-[var(--dam-panel-raised)] hover:text-[var(--dam-ink)]',
            isGovernanceActive
              ? 'border-primary-500/35 bg-primary-500/10 text-primary-500 font-semibold'
              : 'border-transparent text-[var(--dam-muted)]',
          ]"
          :aria-current="isGovernanceActive ? 'page' : undefined"
        >
          <span :class="['flex size-6 shrink-0 items-center justify-center rounded-lg transition', isGovernanceActive ? 'bg-primary-500 text-white shadow-sm shadow-primary-500/20' : 'bg-[var(--dam-panel-raised)] text-[var(--dam-muted)] group-hover:text-primary-500']"><UIcon name="lucide:shield-cog" class="size-3.5" /></span>
          <span class="truncate">Governance &amp; Admin</span>
        </NuxtLink>
      </nav>
    </section>

    <!-- Scrollable Folders & Files Section -->
    <section :class="['flex min-h-0 flex-col overflow-hidden', foldersOpen ? 'flex-1' : 'shrink-0']">
      <div class="flex shrink-0 items-center justify-between border-b border-[var(--dam-line)] px-3 py-2.5">
        <button type="button" class="flex min-w-0 grow items-center gap-2 rounded-lg px-1 py-1 text-left hover:bg-[var(--dam-panel-raised)]" aria-controls="dam-folders-section" :aria-expanded="foldersOpen" @click="foldersOpen = !foldersOpen">
          <UIcon :name="foldersOpen ? 'lucide:chevron-down' : 'lucide:chevron-right'" class="size-3.5 shrink-0 text-[var(--dam-muted)]" />
          <span><span class="dam-kicker block">Folders &amp; Files</span><span class="mt-0.5 block text-[11px] text-[var(--dam-muted)]">Browse your workspace</span></span>
        </button>
        <NewFile compact size="xs" parentId="root" @click.stop />
      </div>

      <!-- Quick Filter Tabs for Sidebar Tree -->
      <div v-show="foldersOpen && sortedFiles.length > 0" class="flex shrink-0 items-center gap-1 border-b border-[var(--dam-line)] bg-[var(--dam-panel-raised)]/40 px-2 py-1.5 text-[11px]">
        <button
          type="button"
          :class="[
            'cursor-pointer rounded-md px-2 py-0.5 font-medium transition',
            treeFilterTab === 'all'
              ? 'bg-primary-500 text-white shadow-xs font-semibold'
              : 'text-[var(--dam-muted)] hover:bg-[var(--dam-panel-raised)] hover:text-[var(--dam-ink)]'
          ]"
          @click="treeFilterTab = 'all'"
        >
          All
        </button>
        <button
          v-if="treeFolders.length > 0"
          type="button"
          :class="[
            'cursor-pointer rounded-md px-2 py-0.5 font-medium transition',
            treeFilterTab === 'folders'
              ? 'bg-primary-500 text-white shadow-xs font-semibold'
              : 'text-[var(--dam-muted)] hover:bg-[var(--dam-panel-raised)] hover:text-[var(--dam-ink)]'
          ]"
          @click="treeFilterTab = 'folders'"
        >
          Folders
        </button>
        <button
          v-if="treeFiles.length > 0"
          type="button"
          :class="[
            'cursor-pointer rounded-md px-2 py-0.5 font-medium transition',
            treeFilterTab === 'files'
              ? 'bg-primary-500 text-white shadow-xs font-semibold'
              : 'text-[var(--dam-muted)] hover:bg-[var(--dam-panel-raised)] hover:text-[var(--dam-ink)]'
          ]"
          @click="treeFilterTab = 'files'"
        >
          Files
        </button>
      </div>

      <div v-show="foldersOpen" id="dam-folders-section" class="min-h-0 flex-1 overflow-y-auto overflow-x-hidden p-2">
        <AppDirectoryNode
          v-for="file in displayTreeFiles"
          :key="file.id"
          :file="file"
          :bucket-name="bucketName"
          :level="0"
        />
        <div v-if="loading" class="flex justify-center py-4">
          <UIcon name="lucide:loader-2" class="size-4 animate-spin text-[var(--dam-muted)]" />
        </div>
        <div v-else-if="loadError" class="space-y-2 px-2 py-4 text-center">
          <p class="text-xs text-red-500">{{ loadError }}</p>
          <UButton size="2xs" variant="soft" icon="lucide:refresh-cw" label="Retry" @click="fetchContents()" />
        </div>
        <div v-else-if="files.length === 0" class="rounded-xl border border-dashed border-[var(--dam-line)] px-3 py-6 text-center">
          <UIcon name="lucide:folder-open" class="mx-auto mb-2 size-5 text-[var(--dam-muted)]" />
          <div class="text-xs text-[var(--dam-muted)]">No items yet</div>
        </div>
      </div>
    </section>

    <button
      type="button"
      class="group absolute bottom-0 right-0 top-0 w-2 cursor-col-resize touch-none border-0 bg-transparent"
      aria-label="Resize sidebar"
      title="Drag to resize - Double-click to reset"
      @pointerdown="startSidebarResize"
      @dblclick="resetSidebarWidth"
    >
      <span class="absolute bottom-0 right-0 top-0 w-px bg-transparent transition-colors group-hover:bg-primary-500 group-focus-visible:bg-primary-500" />
    </button>
  </aside>
</template>
