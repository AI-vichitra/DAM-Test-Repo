<script setup lang="ts">
import { computed } from "vue";

const props = defineProps<{ node: { id: string; nodeType: string; name: string; status: string; folderId: string | null; gdriveFolderId: string | null; clientGroupId?: string | null; accountOwnerEmail?: string | null; contractRef?: string | null; startDate?: string | null; endDate?: string | null; restricted?: boolean; metadata?: Record<string, any> | null; children: any[] }; depth: number; label: Record<string, string>; activeStorageProvider: "local" | "gdrive"; storageFolders: Array<{ id: string; path: string; bucketName: string; storageProvider: "local" | "gdrive" }>; clientGroups: Array<{ id: string; name: string }> }>();
defineEmits<{ rename: [node: any]; move: [node: any]; toggleStatus: [node: any]; delete: [node: any]; linkFolder: [node: any, selection: string]; metadata: [node: any, metadata: Record<string, any>]; clientGroup: [node: any, groupId: string | null] }>();
const linkedFolder = computed(() => props.storageFolders.find((folder) => folder.id === (props.node.gdriveFolderId || props.node.folderId) && folder.storageProvider === (props.node.gdriveFolderId ? "gdrive" : "local")) || null);
const selectedFolder = computed(() => props.node.gdriveFolderId ? `gdrive:${props.node.gdriveFolderId}` : props.node.folderId ? `local:${props.node.folderId}` : "");
const visibleStorageFolders = computed(() => props.storageFolders.filter((folder) => folder.storageProvider === props.activeStorageProvider));
const openFolder = () => {
  if (!linkedFolder.value) return;
  const routePath = `/org/${encodeURIComponent(linkedFolder.value.id)}`;
  return navigateTo(props.node.nodeType === "dataset"
    ? `${routePath}?datasetId=${encodeURIComponent(props.node.id)}`
    : routePath);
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
      <button v-if="node.nodeType !== 'vertical'" class="rounded-md px-2 py-1 text-xs text-[var(--dam-muted)] hover:bg-[var(--dam-bg)]" @click="$emit('move', node)">Move</button>
      <button class="rounded-md px-2 py-1 text-xs text-[var(--dam-muted)] hover:bg-[var(--dam-bg)]" :title="node.status === 'active' ? 'Inactive items accept no new files or folders' : ''" @click="$emit('toggleStatus', node)">{{ node.status === 'active' ? 'Deactivate' : 'Activate' }}</button>
      <button class="rounded-md px-2 py-1 text-xs text-red-400 hover:bg-red-500/10" @click="$emit('delete', node)">Delete</button>
      <button v-if="linkedFolder" class="rounded-md border border-[var(--dam-line)] px-2 py-1 text-xs text-indigo-400 hover:bg-[var(--dam-bg)]" @click="openFolder">Open folder</button>
    </div>
    <div v-if="node.nodeType === 'vertical'" class="flex items-center gap-2" :style="{ marginLeft: `${(depth + 1) * 20}px` }">
      <span class="text-xs text-[var(--dam-muted)]">Vertical kind</span>
      <select :value="node.metadata?.kind || 'client_facing'" class="rounded-lg border border-[var(--dam-line)] bg-[var(--dam-bg)] px-2 py-1 text-xs text-[var(--dam-ink)]" @change="$emit('metadata', node, { ...(node.metadata || {}), kind: ($event.target as HTMLSelectElement).value })">
        <option value="client_facing">Client facing</option><option value="hr">HR</option><option value="finance">Finance</option><option value="bd">Business development</option><option value="internal">Internal</option>
      </select>
    </div>
    <div v-if="node.nodeType === 'company'" class="flex items-center gap-2" :style="{ marginLeft: `${(depth + 1) * 20}px` }">
      <span class="text-xs text-[var(--dam-muted)]">Client group</span>
      <select :value="node.clientGroupId || ''" class="max-w-full rounded-lg border border-[var(--dam-line)] bg-[var(--dam-bg)] px-2 py-1 text-xs text-[var(--dam-ink)]" @change="$emit('clientGroup', node, ($event.target as HTMLSelectElement).value || null)">
        <option value="">No group</option><option v-for="group in clientGroups" :key="group.id" :value="group.id">{{ group.name }}</option>
      </select>
      <input :value="node.accountOwnerEmail || node.metadata?.accountOwnerEmail || ''" type="email" placeholder="Account owner email" class="w-44 rounded-lg border border-[var(--dam-line)] bg-[var(--dam-bg)] px-2 py-1 text-xs text-[var(--dam-ink)]" @change="$emit('metadata', node, { ...(node.metadata || {}), accountOwnerEmail: ($event.target as HTMLInputElement).value })">
      <input :value="node.contractRef || node.metadata?.contractRef || ''" placeholder="Contract reference" class="w-36 rounded-lg border border-[var(--dam-line)] bg-[var(--dam-bg)] px-2 py-1 text-xs text-[var(--dam-ink)]" @change="$emit('metadata', node, { ...(node.metadata || {}), contractRef: ($event.target as HTMLInputElement).value })">
      <input :value="node.startDate || node.metadata?.startDate || ''" type="date" aria-label="Company start date" class="rounded-lg border border-[var(--dam-line)] bg-[var(--dam-bg)] px-2 py-1 text-xs text-[var(--dam-ink)]" @change="$emit('metadata', node, { ...(node.metadata || {}), startDate: ($event.target as HTMLInputElement).value })">
      <input :value="node.endDate || node.metadata?.endDate || ''" type="date" aria-label="Company end date" class="rounded-lg border border-[var(--dam-line)] bg-[var(--dam-bg)] px-2 py-1 text-xs text-[var(--dam-ink)]" @change="$emit('metadata', node, { ...(node.metadata || {}), endDate: ($event.target as HTMLInputElement).value })">
    </div>
    <div v-if="node.nodeType === 'project'" class="flex items-center gap-2" :style="{ marginLeft: `${(depth + 1) * 20}px` }">
      <label class="flex items-center gap-2 text-xs text-[var(--dam-muted)]"><input type="checkbox" :checked="node.restricted === true || node.metadata?.restricted === true" @change="$emit('metadata', node, { ...(node.metadata || {}), restricted: ($event.target as HTMLInputElement).checked })"> Restricted project</label>
      <input :value="node.metadata?.startDate || ''" type="date" aria-label="Project start date" class="rounded-lg border border-[var(--dam-line)] bg-[var(--dam-bg)] px-2 py-1 text-xs text-[var(--dam-ink)]" @change="$emit('metadata', node, { ...(node.metadata || {}), startDate: ($event.target as HTMLInputElement).value })">
      <input :value="node.metadata?.endDate || ''" type="date" aria-label="Project end date" class="rounded-lg border border-[var(--dam-line)] bg-[var(--dam-bg)] px-2 py-1 text-xs text-[var(--dam-ink)]" @change="$emit('metadata', node, { ...(node.metadata || {}), endDate: ($event.target as HTMLInputElement).value })">
    </div>
    <div v-if="node.nodeType === 'dataset'" class="flex items-center gap-2" :style="{ marginLeft: `${(depth + 1) * 20}px` }">
      <span class="text-xs text-[var(--dam-muted)]">Storage folder</span>
      <select :value="selectedFolder" class="max-w-full rounded-lg border border-[var(--dam-line)] bg-[var(--dam-bg)] px-2 py-1 text-xs text-[var(--dam-ink)]" @change="$emit('linkFolder', node, ($event.target as HTMLSelectElement).value)">
        <option value="">Not linked</option>
        <option v-for="folder in visibleStorageFolders" :key="`${folder.storageProvider}:${folder.id}`" :value="`${folder.storageProvider}:${folder.id}`">{{ folder.path }} ({{ folder.storageProvider === 'gdrive' ? 'Google Drive' : 'local' }})</option>
      </select>
    </div>
    <AppHierarchyNodeRow v-for="child in node.children || []" :key="child.id" :node="child" :depth="depth + 1" :label="label" :storage-folders="storageFolders" :active-storage-provider="activeStorageProvider" :client-groups="clientGroups" @rename="$emit('rename', $event)" @move="$emit('move', $event)" @toggle-status="$emit('toggleStatus', $event)" @delete="$emit('delete', $event)" @link-folder="(childNode, folderId) => $emit('linkFolder', childNode, folderId)" @metadata="(childNode, metadata) => $emit('metadata', childNode, metadata)" @client-group="(childNode, groupId) => $emit('clientGroup', childNode, groupId)" />
  </div>
</template>
