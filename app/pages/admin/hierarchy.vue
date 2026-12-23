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
    const [hierarchy, folders, groups] = await Promise.all([
      $fetch<HierarchyNode[]>("/api/admin/hierarchy"),
      $fetch<StorageFolder[]>("/api/admin/hierarchy/folders"),
      $fetch<ClientGroup[]>("/api/admin/client-groups"),
    ]);
    tree.value = hierarchy;
    storageFolders.value = folders;
    clientGroups.value = groups;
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
    const result = await $fetch<{ linked: number; total: number }>("/api/admin/hierarchy/sync-folders", { method: "POST" });
    toast.add({ title: result.linked ? `Created storage folders for ${result.linked} hierarchy item(s)` : "All hierarchy items already have storage folders", color: "success" });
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

const deleteNode = async (node: HierarchyNode) => {
  if (!window.confirm(`Delete ${node.nodeType} “${node.name}”?`)) return;
  try { await $fetch(`/api/admin/hierarchy/${node.id}`, { method: "DELETE" }); toast.add({ title: "Hierarchy node deleted", color: "success" }); await load(); }
  catch (error: any) { toast.add({ title: error?.data?.message || "Could not delete node", color: "error" }); }
};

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
          <HierarchyNodeRow :node="vertical" :depth="0" :label="label" :storage-folders="storageFolders" :active-storage-provider="activeStorageProvider" :client-groups="clientGroups" @rename="renameNode" @delete="deleteNode" @link-folder="linkFolder" @metadata="updateMetadata" @client-group="assignClientGroup" />
        </div>
      </div>
    </section>
  </div>
</template>

