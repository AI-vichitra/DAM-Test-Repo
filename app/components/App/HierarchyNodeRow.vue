<script setup lang="ts">
import { computed } from "vue";

const props = defineProps<{ node: { id: string; nodeType: string; name: string; status: string; folderId: string | null; gdriveFolderId: string | null; children: any[] }; depth: number; label: Record<string, string>; activeStorageProvider: "local" | "gdrive"; storageFolders: Array<{ id: string; path: string; bucketName: string; storageProvider: "local" | "gdrive" }> }>();
defineEmits<{ rename: [node: any]; delete: [node: any]; linkFolder: [node: any, selection: string] }>();
const linkedFolder = computed(() => props.storageFolders.find((folder) => folder.id === (props.node.gdriveFolderId || props.node.folderId) && folder.storageProvider === (props.node.gdriveFolderId ? "gdrive" : "local")) || null);
const selectedFolder = computed(() => props.node.gdriveFolderId ? `gdrive:${props.node.gdriveFolderId}` : props.node.folderId ? `local:${props.node.folderId}` : "");
const visibleStorageFolders = computed(() => props.storageFolders.filter((folder) => folder.storageProvider === props.activeStorageProvider));
const openDataset = () => {
  if (!linkedFolder.value) return;
  return navigateTo(`/org/${encodeURIComponent(linkedFolder.value.id)}?datasetId=${encodeURIComponent(props.node.id)}`);
};
</script>

<template>
  <div class="space-y-2">
    <div class="flex items-center gap-2" :style="{ marginLeft: `${depth * 20}px` }">
      <span class="min-w-0 flex-1">
        <span class="mr-2 text-[10px] font-semibold tracking-wide text-indigo-400 uppercase">{{ label[node.nodeType] }}</span>
        <span class="text-sm font-semibold text-[var(--dam-ink)]">{{ node.name }}</span>
        <span class="ml-2 text-[10px]" :class="node.status === 'active' ? 'text-emerald-500' : 'text-amber-500'">{{ node.status }}</span>
      </span>
      <button class="rounded-md px-2 py-1 text-xs text-[var(--dam-muted)] hover:bg-[var(--dam-bg)]" @click="$emit('rename', node)">Rename</button>
      <button class="rounded-md px-2 py-1 text-xs text-red-400 hover:bg-red-500/10" @click="$emit('delete', node)">Delete</button>
    </div>
    <div v-if="node.nodeType === 'dataset'" class="flex items-center gap-2" :style="{ marginLeft: `${(depth + 1) * 20}px` }">
      <span class="text-xs text-[var(--dam-muted)]">Storage folder</span>
      <select :value="selectedFolder" class="max-w-full rounded-lg border border-[var(--dam-line)] bg-[var(--dam-bg)] px-2 py-1 text-xs text-[var(--dam-ink)]" @change="$emit('linkFolder', node, ($event.target as HTMLSelectElement).value)">
        <option value="">Not linked</option>
        <option v-for="folder in visibleStorageFolders" :key="`${folder.storageProvider}:${folder.id}`" :value="`${folder.storageProvider}:${folder.id}`">{{ folder.path }} ({{ folder.storageProvider === 'gdrive' ? 'Google Drive' : 'local' }})</option>
      </select>
      <button v-if="linkedFolder" class="rounded-md border border-[var(--dam-line)] px-2 py-1 text-xs text-indigo-400 hover:bg-[var(--dam-bg)]" @click="openDataset">Open dataset</button>
    </div>
    <AppHierarchyNodeRow v-for="child in node.children || []" :key="child.id" :node="child" :depth="depth + 1" :label="label" :storage-folders="storageFolders" :active-storage-provider="activeStorageProvider" @rename="$emit('rename', $event)" @delete="$emit('delete', $event)" @link-folder="(childNode, folderId) => $emit('linkFolder', childNode, folderId)" />
  </div>
</template>
