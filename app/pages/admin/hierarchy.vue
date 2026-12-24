<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { useDamToast as useToast } from "~/composables/useToast";

type NodeType = "vertical" | "company" | "project" | "dataset";
interface HierarchyNode {
  id: string;
  nodeType: NodeType;
  name: string;
  parentId: string | null;
  folderId: string | null;
  gdriveFolderId: string | null;
  status: string;
  metadata?: Record<string, any> | null;
  children: HierarchyNode[];
}
interface StorageFolder { id: string; name: string; path: string; bucketName: string; storageProvider: "local" | "gdrive" }
interface ClientGroup { id: string; name: string; slug: string }
interface StructureDeletion {
  id: string;
  nodeType: NodeType;
  name: string;
  path: string;
  counts: { files?: number; datasets?: number; projects?: number; companies?: number };
  deletedAt: string;
  deletedBy: { name: string };
  purgeAt: string | null;
}

const toast = useToast();
const { orgType } = useRole();
const activeStorageProvider = computed(() => orgType.value === "gdrive" ? "gdrive" : "local");
const loading = ref(true);
const saving = ref(false);
const syncingFolders = ref(false);
const tree = ref<HierarchyNode[]>([]);
const storageFolders = ref<StorageFolder[]>([]);
const clientGroups = ref<ClientGroup[]>([]);
const nodes = computed(() => {
  const all: HierarchyNode[] = [];
  const visit = (list: HierarchyNode[]) => list.forEach((node) => { all.push(node); visit(node.children || []); });
  visit(tree.value);
  return all;
});
const draft = ref<{ nodeType: NodeType; name: string; parentId: string }>({ nodeType: "vertical", name: "", parentId: "" });
const parentChoices = computed(() => {
  const parentTypes: Partial<Record<NodeType, NodeType[]>> = { company: ["vertical"], project: ["company"], dataset: ["company", "project"] };
  return draft.value.nodeType === "vertical" ? [] : nodes.value.filter((node) => parentTypes[draft.value.nodeType]?.includes(node.nodeType) && node.status === "active");
});

const load = async () => {
  loading.value = true;
  try {
    const [hierarchy, folders, groups, deletions] = await Promise.all([
      $fetch<HierarchyNode[]>("/api/admin/hierarchy"),
      $fetch<StorageFolder[]>("/api/admin/hierarchy/folders"),
      $fetch<ClientGroup[]>("/api/admin/client-groups"),
      $fetch<StructureDeletion[]>("/api/admin/hierarchy/deleted").catch(() => [] as StructureDeletion[]),
    ]);
    tree.value = hierarchy;
    recentlyDeleted.value = deletions;
    storageFolders.value = folders;
    clientGroups.value = groups;
    namingRules.value?.load();
  }
  catch (error: any) { toast.add({ title: error?.data?.message || "Could not load hierarchy", color: "error" }); }
  finally { loading.value = false; }
};

const createClientGroup = async () => {
  const name = window.prompt("New client group name")?.trim();
  if (!name) return;
  try { await $fetch("/api/admin/client-groups", { method: "POST", body: { name } }); toast.add({ title: "Client group created", color: "success" }); await load(); }
  catch (error: any) { toast.add({ title: error?.data?.message || "Could not create client group", color: "error" }); }
};

const assignClientGroup = async (node: HierarchyNode, clientGroupId: string | null) => {
  try { await $fetch(`/api/admin/hierarchy/${node.id}`, { method: "PUT", body: { clientGroupId } }); await load(); }
  catch (error: any) { toast.add({ title: error?.data?.message || "Could not assign client group", color: "error" }); }
};

const createNode = async () => {
  if (!draft.value.name.trim() || saving.value) return;
  saving.value = true;
  try {
    await $fetch("/api/admin/hierarchy", { method: "POST", body: { ...draft.value, parentId: draft.value.parentId || null } });
    toast.add({ title: `${draft.value.nodeType[0].toUpperCase()}${draft.value.nodeType.slice(1)} created`, color: "success" });
    draft.value = { nodeType: "vertical", name: "", parentId: "" };
    await load();
  } catch (error: any) { toast.add({ title: error?.data?.message || "Could not create hierarchy node", color: "error" }); }
  finally { saving.value = false; }
};

const syncStorageFolders = async () => {
  if (syncingFolders.value) return;
  syncingFolders.value = true;
  try {
    const result = await $fetch<{ linked: number; datasetsCreated?: number; total: number }>("/api/admin/hierarchy/sync-folders", { method: "POST" });
    const parts = [result.linked ? `${result.linked} folder(s) created` : "", result.datasetsCreated ? `${result.datasetsCreated} dataset(s) added` : ""].filter(Boolean);
    toast.add({ title: parts.length ? parts.join(", ") : "All structure items already have their folders", color: "success" });
    await load();
  } catch (error: any) { toast.add({ title: error?.data?.message || "Could not sync hierarchy folders", color: "error" }); }
  finally { syncingFolders.value = false; }
};

const linkFolder = async (node: HierarchyNode, selection: string) => {
  const [storageProvider, folderId] = selection ? selection.split(":", 2) : ["", ""];
  try {
    await $fetch(`/api/admin/hierarchy/${node.id}`, {
      method: "PUT",
      body: {
        folderId: storageProvider === "local" ? folderId : null,
        gdriveFolderId: storageProvider === "gdrive" ? folderId : null,
      },
    });
    toast.add({ title: folderId ? `Dataset linked to ${storageProvider === "gdrive" ? "Google Drive" : "local storage"}` : "Dataset folder link removed", color: "success" });
    await load();
  } catch (error: any) { toast.add({ title: error?.data?.message || "Could not link storage folder", color: "error" }); }
};

const renameNode = async (node: HierarchyNode) => {
  const name = window.prompt(`Rename ${node.nodeType}`, node.name)?.trim();
  if (!name || name === node.name) return;
  try { await $fetch(`/api/admin/hierarchy/${node.id}`, { method: "PUT", body: { name } }); await load(); }
  catch (error: any) { toast.add({ title: error?.data?.message || "Could not rename node", color: "error" }); }
};

const updateMetadata = async (node: HierarchyNode, metadata: Record<string, any>) => {
  try {
    await $fetch(`/api/admin/hierarchy/${node.id}`, { method: "PUT", body: { metadata } });
    await load();
  } catch (error: any) { toast.add({ title: error?.data?.message || "Could not update structure details", color: "error" }); }
};

// Move a company/project/dataset under another parent; its folder (and everything in it) moves too.
const moveNode = ref<HierarchyNode | null>(null);
const moveParentId = ref("");
const moving = ref(false);
const moveChoices = computed(() => {
  const node = moveNode.value;
  if (!node) return [];
  const parentTypes: Partial<Record<NodeType, NodeType[]>> = { company: ["vertical"], project: ["company"], dataset: ["company", "project"] };
  return nodes.value.filter((item) => parentTypes[node.nodeType]?.includes(item.nodeType) && item.id !== node.parentId && item.status === "active");
});
const pathOf = (node: HierarchyNode) => {
  const names: string[] = [];
  let current: HierarchyNode | undefined = node;
  const seen = new Set<string>();
  while (current && !seen.has(current.id)) {
    seen.add(current.id);
    names.unshift(current.name);
    current = current.parentId ? nodes.value.find((item) => item.id === current!.parentId) : undefined;
  }
  return names.join(" ▸ ");
};
const startMove = (node: HierarchyNode) => {
  moveNode.value = node;
  moveParentId.value = "";
};
const confirmMove = async () => {
  if (!moveNode.value || !moveParentId.value || moving.value) return;
  moving.value = true;
  try {
    await $fetch(`/api/admin/hierarchy/${moveNode.value.id}`, { method: "PUT", body: { parentId: moveParentId.value } });
    toast.add({ title: `${label[moveNode.value.nodeType]} moved`, description: "Its folder and files moved with it.", color: "success" });
    moveNode.value = null;
    await load();
  } catch (error: any) { toast.add({ title: error?.data?.message || "Could not move this item", color: "error" }); }
  finally { moving.value = false; }
};

const toggleStatus = async (node: HierarchyNode) => {
  const status = node.status === "active" ? "inactive" : "active";
  if (status === "inactive" && !window.confirm(`Deactivate ${node.nodeType} “${node.name}”? Nothing new can be added to it until it is activated again; existing files stay.`)) return;
  try { await $fetch(`/api/admin/hierarchy/${node.id}`, { method: "PUT", body: { status } }); await load(); }
  catch (error: any) { toast.add({ title: error?.data?.message || "Could not change the status", color: "error" }); }
};

// Delete opens a dialog: it shows what is inside, and asks for the name and
// an emailed code when files would go to Trash.
const deleteTarget = ref<HierarchyNode | null>(null);
const deleteNode = (node: HierarchyNode) => { deleteTarget.value = node; };
const onDeleted = async (result: { counts: { files: number }; restorableUntil: string | null }, node: { nodeType: string; name: string }) => {
  deleteTarget.value = null;
  toast.add({
    title: `${label[node.nodeType as NodeType] || "Item"} “${node.name}” deleted`,
    description: result.counts.files
      ? `${result.counts.files} file${result.counts.files === 1 ? "" : "s"} moved to Trash. Restore it from Recently deleted.`
      : "You can restore it from Recently deleted.",
    color: "success",
  });
  await load();
};
const deactivateInstead = async (node: { id: string }) => {
  deleteTarget.value = null;
  const target = nodes.value.find((item) => item.id === node.id);
  if (target) await toggleStatus(target);
};

const recentlyDeleted = ref<StructureDeletion[]>([]);
const restoringId = ref("");
const formatDate = (value: string | null) => value ? new Date(value).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "";
const deletionSummary = (item: StructureDeletion) => {
  const c = item.counts || {};
  return [
    c.files ? `${c.files} file${c.files === 1 ? "" : "s"}` : "no files",
    c.companies ? `${c.companies} compan${c.companies === 1 ? "y" : "ies"}` : "",
    c.projects ? `${c.projects} project${c.projects === 1 ? "" : "s"}` : "",
    c.datasets ? `${c.datasets} data set${c.datasets === 1 ? "" : "s"}` : "",
  ].filter(Boolean).join(" · ");
};
const restoreDeletion = async (item: StructureDeletion) => {
  if (restoringId.value) return;
  if (!window.confirm(`Restore ${label[item.nodeType].toLowerCase()} “${item.name}” with its folders and files?`)) return;
  restoringId.value = item.id;
  try {
    const result = await $fetch<{ files: number }>(`/api/admin/hierarchy/deleted/${item.id}/restore`, { method: "POST" });
    toast.add({ title: `“${item.name}” restored`, description: `${result.files} item${result.files === 1 ? "" : "s"} back in All assets.`, color: "success" });
    await load();
  } catch (error: any) { toast.add({ title: error?.data?.message || "Could not restore", color: "error" }); }
  finally { restoringId.value = ""; }
};

const namingRules = ref<{ load: () => Promise<void> } | null>(null);
const label: Record<NodeType, string> = { vertical: "Vertical", company: "Company", project: "Project", dataset: "Dataset" };
onMounted(load);
</script>

<template>
  <div class="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6">
    <header class="flex flex-wrap items-end justify-between gap-3">
      <div>
      <p class="text-xs font-semibold tracking-[0.16em] text-indigo-400 uppercase">Administration</p>
      <h1 class="mt-2 text-2xl font-bold text-[var(--dam-ink)]">Organization structure</h1>
      <p class="mt-1 text-sm text-[var(--dam-muted)]">Manage the DAM hierarchy: verticals, companies, projects and datasets. Each item gets a matching folder in All assets.</p>
      </div>
      <div class="flex flex-wrap gap-2"><UButton to="/admin/dataset-vocabulary" color="neutral" variant="outline" icon="i-lucide-tags">Dataset vocabulary</UButton><UButton color="neutral" variant="outline" icon="i-lucide-users-round" @click="createClientGroup">New client group</UButton><UButton color="neutral" variant="outline" icon="i-lucide-folder-sync" :loading="syncingFolders" @click="syncStorageFolders">Sync folders to All assets</UButton></div>
    </header>

    <form class="grid gap-3 rounded-2xl border border-[var(--dam-line)] bg-[var(--dam-panel)] p-4 md:grid-cols-[150px_1fr_1fr_auto]" @submit.prevent="createNode">
      <select v-model="draft.nodeType" class="rounded-xl border border-[var(--dam-line)] bg-[var(--dam-bg)] px-3 py-2.5 text-sm text-[var(--dam-ink)]" @change="draft.parentId = ''">
        <option v-for="type in Object.keys(label) as NodeType[]" :key="type" :value="type">{{ label[type] }}</option>
      </select>
      <input v-model="draft.name" required maxlength="200" placeholder="Name" class="rounded-xl border border-[var(--dam-line)] bg-[var(--dam-bg)] px-3 py-2.5 text-sm text-[var(--dam-ink)]">
      <select v-if="draft.nodeType !== 'vertical'" v-model="draft.parentId" required class="rounded-xl border border-[var(--dam-line)] bg-[var(--dam-bg)] px-3 py-2.5 text-sm text-[var(--dam-ink)]">
        <option value="">Choose {{ draft.nodeType === 'dataset' ? 'company or project' : label[draft.nodeType === 'company' ? 'vertical' : 'company'] }}</option>
        <option v-for="parent in parentChoices" :key="parent.id" :value="parent.id">{{ parent.name }} · {{ label[parent.nodeType] }}</option>
      </select>
      <div v-else class="hidden md:block" />
      <UButton type="submit" :loading="saving" icon="i-lucide-plus">Add</UButton>
    </form>

    <section class="rounded-2xl border border-[var(--dam-line)] bg-[var(--dam-panel)] p-4 sm:p-6">
      <div v-if="loading" class="py-12 text-center text-sm text-[var(--dam-muted)]">Loading structure…</div>
      <div v-else-if="nodes.length === 0" class="py-12 text-center text-sm text-[var(--dam-muted)]">No hierarchy yet. Add a vertical to begin.</div>
      <div v-else class="space-y-3">
        <div v-for="vertical in tree" :key="vertical.id" class="rounded-xl border border-[var(--dam-line)] p-3">
          <AppHierarchyNodeRow :node="vertical" :depth="0" :label="label" :storage-folders="storageFolders" :active-storage-provider="activeStorageProvider" :client-groups="clientGroups" @rename="renameNode" @move="startMove" @toggle-status="toggleStatus" @delete="deleteNode" @link-folder="linkFolder" @metadata="updateMetadata" @client-group="assignClientGroup" />
        </div>
      </div>
    </section>

    <section v-if="recentlyDeleted.length" class="rounded-2xl border border-[var(--dam-line)] bg-[var(--dam-panel)] p-4 sm:p-6" data-testid="recently-deleted">
      <h2 class="text-sm font-semibold text-[var(--dam-ink)]">Recently deleted</h2>
      <p class="mt-1 text-xs text-[var(--dam-muted)]">Deleted structure items, with their folders and files, until Trash retention erases them.</p>
      <ul class="mt-3 divide-y divide-[var(--dam-line)]">
        <li v-for="item in recentlyDeleted" :key="item.id" class="flex flex-wrap items-center gap-3 py-2.5">
          <div class="min-w-0 flex-1">
            <p class="text-sm"><span class="mr-2 text-[10px] font-semibold tracking-wide text-indigo-400 uppercase">{{ label[item.nodeType] }}</span><span class="font-semibold text-[var(--dam-ink)]">{{ item.name }}</span></p>
            <p class="truncate text-xs text-[var(--dam-muted)]">{{ item.path }} · {{ deletionSummary(item) }}</p>
            <p class="text-xs text-[var(--dam-muted)]">Deleted by {{ item.deletedBy.name }} on {{ formatDate(item.deletedAt) }}<template v-if="item.purgeAt"> · restorable until {{ formatDate(item.purgeAt) }}</template></p>
          </div>
          <UButton size="sm" color="neutral" variant="outline" icon="i-lucide-undo-2" label="Restore" :loading="restoringId === item.id" data-testid="restore-deletion" @click="restoreDeletion(item)" />
        </li>
      </ul>
    </section>

    <AppNamingRulesPanel ref="namingRules" />

    <AppStructureDeleteDialog :node="deleteTarget" @close="deleteTarget = null" @deleted="onDeleted" @deactivate="deactivateInstead" />

    <Teleport to="body">
      <div v-if="moveNode" class="fixed inset-0 z-[1000] flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true" @click.self="moveNode = null">
        <form class="w-full max-w-md rounded-2xl border border-[var(--dam-line)] bg-[var(--dam-panel-solid)] p-5 text-[var(--dam-ink)] shadow-xl" @submit.prevent="confirmMove">
          <h2 class="text-base font-semibold">Move {{ label[moveNode.nodeType].toLowerCase() }} “{{ moveNode.name }}”</h2>
          <p class="mt-1 text-xs text-[var(--dam-muted)]">Now in {{ pathOf(moveNode) }}. Its folder, sub-folders and files move with it.</p>
          <label class="mt-4 block text-xs font-medium">
            <span class="mb-1 block text-[var(--dam-muted)]">New {{ moveNode.nodeType === 'dataset' ? 'company or project' : label[moveNode.nodeType === 'company' ? 'vertical' : 'company'].toLowerCase() }}</span>
            <select v-model="moveParentId" required class="w-full rounded-lg border border-[var(--dam-line)] bg-[var(--dam-bg)] px-3 py-2 text-sm">
              <option value="">Choose…</option>
              <option v-for="choice in moveChoices" :key="choice.id" :value="choice.id">{{ pathOf(choice) }}</option>
            </select>
          </label>
          <p v-if="!moveChoices.length" class="mt-2 text-xs text-amber-500">There is no other place this item can move to.</p>
          <div class="mt-5 flex justify-end gap-2">
            <UButton color="neutral" variant="outline" label="Cancel" @click="moveNode = null" />
            <UButton type="submit" :loading="moving" :disabled="!moveParentId" label="Move" />
          </div>
        </form>
      </div>
    </Teleport>
  </div>
</template>

