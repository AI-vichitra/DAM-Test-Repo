<script setup lang="ts">
import { onMounted, ref, watch } from "vue";
import { useDamToast as useToast } from "~/composables/useToast";
import { formatBytes } from "~/utils/helper";

const props = defineProps<{
  file: IFile;
}>();

const emit = defineEmits<{ (e: "updated", file: IFile): void }>();
const route = useRoute();
const toast = useToast();
const editingMeta = ref(false);
const localTags = ref<string[]>([...(props.file.tags ?? [])]);
const newTagInput = ref("");
const saving = ref(false);
const localDescription = ref(String((props.file as any).description || props.file.customMetadata?.description || ""));
const sourceFileId = ref(String((props.file as any).sourceFileId || ""));
const versions = ref<Array<{ id: string; version: number; size: number; contentType: string; createdAt: string; current: boolean; fileName?: string; md5?: string; note?: string; remote?: boolean }>>([]);
const versionBusy = ref(false);
const versionFile = ref<File | null>(null);
const versionNote = ref("");
const shareLinks = ref<Array<{ id: string; resourceType: string; resourceId: string; token: string; expiresAt: string; viewCount?: number; downloadCount?: number }>>([]);

const isRagIndexed = computed(() => {
  const meta = (props.file?.assetMetadata as Record<string, any>) || {};
  return Boolean(
    meta.ragStatus === "processed" ||
    meta.ragProcessedAt
  );
});

watch(() => props.file, (f) => {
  localTags.value = [...(f.tags ?? [])];
  localDescription.value = String((f as any).description || f.customMetadata?.description || "");
  sourceFileId.value = String((f as any).sourceFileId || "");
  void loadVersions();
}, { deep: true });
onMounted(() => { void loadVersions(); });
const loadShareLinks = async () => {
  try { shareLinks.value = await $fetch("/api/asset-share-links"); } catch { shareLinks.value = []; }
};
onMounted(() => { void loadShareLinks(); });
const createFileLink = async () => {
  const password = window.prompt("Optional share password (leave blank for no password)") || "";
  try {
    const result = await $fetch<{ url: string }>("/api/asset-share-links", { method: "POST", body: { resourceType: "file", resourceId: props.file.id, password: password || undefined, allowDownload: true } });
    await navigator.clipboard.writeText(result.url); await loadShareLinks();
    toast.add({ title: "Share link copied", color: "success" });
  } catch (e: any) { toast.add({ title: e?.data?.message || "Could not create share link", color: "error" }); }
};
const revokeFileLink = async (id: string) => {
  try { await $fetch(`/api/asset-share-links/${id}`, { method: "DELETE" }); await loadShareLinks(); toast.add({ title: "Share link revoked", color: "success" }); }
  catch (e: any) { toast.add({ title: e?.data?.message || "Could not revoke share link", color: "error" }); }
};

const activeBucket = () => String(route.params.bucket || props.file.bucketName || "org");
const usesDriveRevisions = computed(() => activeBucket().startsWith("gdrive"));

// DAM_V2 "exported from" links: assets exported from this file.
const exportsOfFile = ref<Array<{ id: string; name: string; type: string }>>([]);
const loadExports = async () => {
  exportsOfFile.value = [];
  if (!props.file?.id || props.file.type === "folder" || usesDriveRevisions.value) return;
  try {
    exportsOfFile.value = await $fetch(`/api/files/${encodeURIComponent(activeBucket())}/exports/${encodeURIComponent(props.file.id)}`);
  } catch { /* the list is optional */ }
};
watch(() => props.file?.id, loadExports, { immediate: true });
const versionEndpoint = () => usesDriveRevisions.value ? `/api/gdrive/versions/${encodeURIComponent(props.file.id)}` : `/api/files/${encodeURIComponent(activeBucket())}/versions/${encodeURIComponent(props.file.id)}`;
const loadVersions = async () => {
  try { versions.value = await $fetch(versionEndpoint()); }
  catch { versions.value = []; }
};
const uploadVersion = async () => {
  if (!versionFile.value) return;
  versionBusy.value = true;
  try {
    const form = new FormData(); form.append("file", versionFile.value); form.append("note", versionNote.value);
    const updated = await $fetch<IFile>(versionEndpoint(), { method: "POST", body: form });
    emit("updated", updated); versionFile.value = null; versionNote.value = ""; await loadVersions();
    toast.add({ title: "New file version uploaded", color: "success" });
  } catch (e: any) { toast.add({ title: e?.data?.message ?? "Could not upload version", color: "error" }); }
  finally { versionBusy.value = false; }
};
const restoreVersion = async (version: typeof versions.value[number]) => {
  if (version.current || !window.confirm(`Restore version v${version.version}? The current version will be preserved in history.`)) return;
  versionBusy.value = true;
  try {
    const endpoint = usesDriveRevisions.value ? `/api/gdrive/versions/${encodeURIComponent(props.file.id)}/${encodeURIComponent(version.id)}` : `${versionEndpoint()}/${encodeURIComponent(version.id)}`;
    const result = await $fetch<{ file: IFile }>(endpoint, { method: "POST" });
    emit("updated", result.file); await loadVersions(); toast.add({ title: `Restored as version v${result.file.version}`, color: "success" });
  } catch (e: any) { toast.add({ title: e?.data?.message ?? "Could not restore version", color: "error" }); }
  finally { versionBusy.value = false; }
};

const addTag = () => {
  const tag = newTagInput.value.trim();
  if (tag && !localTags.value.includes(tag)) {
    localTags.value.push(tag);
  }
  newTagInput.value = "";
};

const removeTag = (tag: string) => {
  localTags.value = localTags.value.filter((t) => t !== tag);
};

const saveMetadata = async () => {
  saving.value = true;
  try {
    const updated = await $fetch<IFile>(`/api/files/${encodeURIComponent(activeBucket())}/metadata/${props.file.id}`, {
      method: "PATCH",
      body: {
        tags: localTags.value,
        description: localDescription.value.trim(),
        customMetadata: { ...(props.file.customMetadata || {}), description: localDescription.value.trim() },
        sourceFileId: sourceFileId.value.trim() || null,
      },
    });
    toast.add({ title: "Tags saved successfully!", color: "success" });
    emit("updated", updated);
    editingMeta.value = false;
  } catch (e: any) {
    toast.add({ title: e?.data?.message ?? "Error saving tags", color: "error" });
  } finally {
    saving.value = false;
  }
};
</script>

<template>
  <div class="flex flex-col items-start justify-start gap-4 h-full p-6 text-[var(--dam-ink)]">
    <div>
      <div class="text-[var(--dam-ink-muted)] text-[10px] font-bold uppercase tracking-wider">
        File Path
      </div>
      <div class="text-[var(--dam-ink)] font-semibold text-sm break-all">
        {{ file?.path }}
      </div>
    </div>
    <div>
      <div class="text-[var(--dam-ink-muted)] text-[10px] font-bold uppercase tracking-wider">
        File Size
      </div>
      <div class="text-[var(--dam-ink)] font-semibold text-sm">
        {{ formatBytes(file?.size ?? 0) }}
      </div>
    </div>
    <div>
      <div class="text-[var(--dam-ink-muted)] text-[10px] font-bold uppercase tracking-wider">Type</div>
      <div class="text-[var(--dam-ink)] font-semibold text-sm">{{ file?.type }}</div>
    </div>
    <div>
      <div class="text-[var(--dam-ink-muted)] text-[10px] font-bold uppercase tracking-wider">
        Content Type
      </div>
      <div class="text-[var(--dam-ink)] font-semibold text-sm">
        {{ file?.contentType }}
      </div>
    </div>
    <div>
      <div class="text-[var(--dam-ink-muted)] text-[10px] font-bold uppercase tracking-wider">
        Visibility
      </div>
      <div class="text-[var(--dam-ink)] font-semibold text-sm capitalize">
        {{ file?.visibility }}
      </div>
    </div>
    <div>
      <div class="text-[var(--dam-ink-muted)] text-[10px] font-bold uppercase tracking-wider">
        Added On
      </div>
      <div class="text-[var(--dam-ink)] font-semibold text-sm">
        {{ file?.createdAt }}
      </div>
    </div>

    <!-- AI / RAG Intelligence Status -->
    <div v-if="isRagIndexed" class="w-full rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-3.5 shadow-sm">
      <div class="flex items-center gap-2 font-bold text-emerald-700 dark:text-emerald-300">
        <Icon name="lucide:bot" class="size-4" />
        <span>Indexed in RAG</span>
      </div>
      <p class="mt-1 text-xs text-emerald-600 dark:text-emerald-400">
        This document is indexed in the RAG knowledge base and searchable via Smart Search.
      </p>
      <div v-if="file?.assetMetadata?.ragProcessedAt" class="mt-2 text-[10px] text-emerald-700/80 dark:text-emerald-300/80">
        Indexed on: {{ new Date(file.assetMetadata.ragProcessedAt).toLocaleString() }}
      </div>
    </div>

    <!-- Auto-extracted asset metadata -->
    <div v-if="file?.assetMetadata && Object.keys(file.assetMetadata).length > 0" class="w-full mt-4 border-t border-[var(--dam-line)] pt-4">
      <div class="text-[var(--dam-ink-muted)] text-[10px] font-bold uppercase tracking-wider mb-3">
        Auto EXIF & Asset Attributes
      </div>
      <div class="space-y-2">
        <div v-for="(val, key) in file.assetMetadata" :key="key" class="flex items-center justify-between text-xs">
          <span class="text-[var(--dam-ink-muted)] font-medium uppercase text-[10px]">{{ key }}:</span>
          <span class="text-[var(--dam-ink)] font-semibold truncate max-w-[200px]">{{ val }}</span>
        </div>
      </div>
    </div>

    <!-- Tags Section -->
    <div class="w-full border-t border-[var(--dam-line)] pt-4">
      <div class="mb-2 text-xs font-bold uppercase tracking-wider">Derivative source</div>
      <input v-model="sourceFileId" :readonly="!editingMeta" class="w-full rounded-xl border border-[var(--dam-line)] bg-[var(--dam-bg)] px-3 py-2 text-xs text-[var(--dam-ink)]" placeholder="Optional source file ID">
      <NuxtLink v-if="sourceFileId" :to="`/${activeBucket()}/file/${encodeURIComponent(sourceFileId)}`" class="mt-1 block truncate text-[10px] text-primary-500 hover:underline">Open source asset · {{ sourceFileId }}</NuxtLink>
      <div v-if="exportsOfFile.length" class="mt-3">
        <div class="mb-1 text-[10px] font-bold uppercase tracking-wider text-[var(--dam-muted)]">Exported from this file ({{ exportsOfFile.length }})</div>
        <NuxtLink
          v-for="item in exportsOfFile"
          :key="item.id"
          :to="`/${activeBucket()}/file/${encodeURIComponent(item.id)}`"
          class="block truncate text-xs text-primary-500 hover:underline"
          :title="item.name"
        >{{ item.name }}</NuxtLink>
      </div>
    </div>
    <!-- Tags Section -->
    <div class="w-full mt-4 border-t border-[var(--dam-line)] pt-4">
      <div class="grid gap-3 text-xs sm:grid-cols-2"><div><span class="font-bold uppercase tracking-wider text-[var(--dam-muted)]">Author</span><p class="mt-1">{{ (file as any).authorId || (file as any).userId || 'Unknown' }}</p></div><div><span class="font-bold uppercase tracking-wider text-[var(--dam-muted)]">Custodian</span><p class="mt-1">{{ (file as any).custodianId || (file as any).userId || 'Unknown' }}</p></div></div>
    </div>
    <div class="w-full mt-4 border-t border-[var(--dam-line)] pt-4">
      <div class="mb-2 text-xs font-bold uppercase tracking-wider">Description</div>
      <textarea v-model="localDescription" :readonly="!editingMeta" rows="3" class="w-full rounded-xl border border-[var(--dam-line)] bg-[var(--dam-bg)] px-3 py-2 text-sm text-[var(--dam-ink)]" placeholder="Add an asset description"></textarea>
    </div>
    <div class="w-full mt-4 border-t border-[var(--dam-line)] pt-4">
      <div class="flex items-center justify-between mb-3">
        <div class="text-[var(--dam-ink)] text-xs font-bold uppercase tracking-wider">
          Tags
        </div>
        <UButton
          size="xs"
          :icon="editingMeta ? 'lucide:x' : 'lucide:pencil'"
          variant="ghost"
          color="neutral"
          class="rounded-lg"
          @click="editingMeta = !editingMeta"
        />
      </div>

      <div class="space-y-2">
        <div class="flex flex-wrap gap-1.5">
          <span
            v-for="tag in localTags"
            :key="tag"
            class="inline-flex items-center gap-1 bg-indigo-500/10 text-indigo-400 border border-indigo-500/20 text-xs font-bold rounded-xl px-2.5 py-1"
          >
            #{{ tag }}
            <button v-if="editingMeta" @click="removeTag(tag)" class="hover:text-red-400 ml-0.5">
              <Icon name="lucide:x" class="size-3" />
            </button>
          </span>
          <span v-if="!localTags.length" class="text-xs text-[var(--dam-ink-muted)] italic">No tags assigned</span>
        </div>
        <div v-if="editingMeta" class="flex gap-2 pt-2">
          <input
            v-model="newTagInput"
            type="text"
            placeholder="Add tag..."
            class="flex-1 rounded-xl border border-[var(--dam-line)] bg-[var(--dam-bg)] px-3 py-1.5 text-xs text-[var(--dam-ink)]"
            @keyup.enter="addTag"
          />
          <UButton size="xs" icon="lucide:plus" color="primary" class="rounded-xl" @click="addTag" />
        </div>
      </div>

      <!-- Save / Cancel buttons when editing -->
      <div v-if="editingMeta" class="flex gap-2 mt-4">
        <UButton
          color="primary"
          size="sm"
          class="rounded-xl"
          :loading="saving"
          icon="lucide:save"
          @click="saveMetadata"
        >
          Save Tags
        </UButton>
        <UButton
          color="neutral"
          size="sm"
          variant="ghost"
          class="rounded-xl"
          @click="editingMeta = false"
        >
          Cancel
        </UButton>
      </div>
    </div>

    <section class="w-full border-t border-[var(--dam-line)] pt-4">
      <div class="mb-3 text-xs font-bold uppercase tracking-wider">Version history</div>
      <div class="mb-3 flex flex-wrap items-center gap-2">
        <input type="file" class="min-w-0 flex-1 text-xs" :disabled="versionBusy" @change="versionFile = ($event.target as HTMLInputElement).files?.[0] || null">
        <UInput v-model="versionNote" maxlength="1000" size="xs" placeholder="Optional version note" class="min-w-40 flex-1" />
        <UButton size="xs" icon="lucide:upload" :disabled="!versionFile" :loading="versionBusy" @click="uploadVersion">Upload version</UButton>
      </div>
      <div v-if="versions.length" class="space-y-2">
        <div v-for="version in versions" :key="version.id" class="flex items-center justify-between gap-3 rounded-lg border border-[var(--dam-line)] px-3 py-2 text-xs">
          <span class="min-w-0"><strong>v{{ version.version }}</strong> · {{ version.fileName || file.name }} · {{ formatBytes(version.size) }} · {{ new Date(version.createdAt).toLocaleString() }} <span v-if="version.note" class="block">{{ version.note }}</span><span v-if="version.md5" class="block truncate text-[var(--dam-muted)]">MD5 {{ version.md5 }}</span> <strong v-if="version.current">Current</strong></span>
          <UButton v-if="!version.current" size="xs" color="neutral" variant="outline" :disabled="versionBusy" @click="restoreVersion(version)">Restore</UButton>
        </div>
      </div>
      <p v-else class="text-xs text-[var(--dam-muted)]">No archived versions yet.</p>
    </section>
    <section class="w-full border-t border-[var(--dam-line)] pt-4">
      <div class="mb-3 flex items-center justify-between"><div class="text-xs font-bold uppercase tracking-wider">External share links</div><UButton size="xs" icon="lucide:link" @click="createFileLink">Create link</UButton></div>
      <div v-for="link in shareLinks.filter((item) => item.resourceType === 'file' && item.resourceId === file.id)" :key="link.id" class="flex items-center justify-between gap-2 border-t border-[var(--dam-line)] py-2 text-xs"><a :href="`/share/${link.token}`" target="_blank" class="truncate text-primary-500">/share/{{ link.token }}</a><span class="text-[var(--dam-muted)]">Views {{ link.viewCount || 0 }} · Downloads {{ link.downloadCount || 0 }} · Exp {{ new Date(link.expiresAt).toLocaleDateString() }}</span><UButton size="xs" color="error" variant="ghost" @click="revokeFileLink(link.id)">Revoke</UButton></div>
    </section>
  </div>
</template>
