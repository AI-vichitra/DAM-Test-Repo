<script setup lang="ts">
import { formatBytes } from "~/utils/helper";
import { fetchUploadDestinations, useStructureDialogs, type UploadDestinations } from "~/composables/useStructureDialogs";
import { useWorkspacePlacement } from "~/composables/useWorkspacePlacement";

/**
 * DAM_V2 "Upload file" dialog: pick Destination (company or project) and Data
 * set from any level of All assets, add a free-text description, tags and an
 * optional "exported from" link, and check the file name before uploading.
 * The suggested name is built from the file's own name, never the description.
 * The upload itself runs through the normal pipeline (decisions, chunking,
 * progress), always into the chosen dataset folder.
 */
const emit = defineEmits<{
  (e: "submit", payload: {
    files: File[];
    target: { datasetId: string; folderId: string; label: string };
    meta: { description: string; tags: string; sourceFileId: string };
  }): void;
}>();

const route = useRoute();
const { uploadOpen, takePendingFiles } = useStructureDialogs();
const { currentFolderId } = useWorkspacePlacement();

const loading = ref(false);
const loadError = ref("");
const destinations = ref<UploadDestinations | null>(null);
const destination = ref("");            // container id, or "folder:<id>" for the current sub-folder
const datasetId = ref("");
const description = ref("");
const tags = ref("");
const sourceFileId = ref("");
const files = ref<File[]>([]);
const fileName = ref("");
const fileInput = ref<HTMLInputElement | null>(null);
const folderInput = ref<HTMLInputElement | null>(null);

type NameCheck = { applies: boolean; valid: boolean; compliant: boolean; errors: string[]; suggestedName: string | null; template: string | null };
const nameCheck = ref<NameCheck | null>(null);
const checkingName = ref(false);

const bucket = computed(() => (route.params.bucket as string) || "org");
const containers = computed(() => destinations.value?.containers || []);
const currentFolder = computed(() => destinations.value?.current.folder || null);
const containerOfFolder = computed(() => {
  const folder = currentFolder.value;
  if (!folder) return null;
  return containers.value.find((item) => item.datasets.some((ds) => ds.id === folder.datasetId)) || null;
});
const selectedContainer = computed(() => {
  if (destination.value.startsWith("folder:")) return containerOfFolder.value;
  return containers.value.find((item) => item.id === destination.value) || null;
});
const datasetOptions = computed(() => selectedContainer.value?.datasets || []);
const selectedDataset = computed(() => datasetOptions.value.find((ds) => ds.id === datasetId.value) || null);
const isFolderUpload = computed(() => files.value.some((file) => (file as any).webkitRelativePath || (file as any).customPath));
const singleFile = computed(() => files.value.length === 1 && !isFolderUpload.value ? files.value[0] : null);

/** The folder the files will land in: the current sub-folder, or the dataset folder. */
const target = computed(() => {
  if (!selectedContainer.value || !selectedDataset.value) return null;
  if (destination.value.startsWith("folder:") && currentFolder.value && currentFolder.value.datasetId === selectedDataset.value.id) {
    return {
      datasetId: selectedDataset.value.id,
      folderId: currentFolder.value.id,
      label: `${selectedContainer.value.label} ▸ ${selectedDataset.value.name} ▸ ${currentFolder.value.name}`,
    };
  }
  return {
    datasetId: selectedDataset.value.id,
    folderId: selectedDataset.value.folderId,
    label: `${selectedContainer.value.label} ▸ ${selectedDataset.value.name}`,
  };
});

const reset = () => {
  destinations.value = null;
  destination.value = "";
  datasetId.value = "";
  description.value = "";
  tags.value = "";
  sourceFileId.value = "";
  files.value = [];
  fileName.value = "";
  nameCheck.value = null;
  loadError.value = "";
};

const load = async () => {
  loading.value = true;
  loadError.value = "";
  try {
    const result = await fetchUploadDestinations(bucket.value, currentFolderId.value);
    destinations.value = result;
    const current = result.current;
    if (current.folder) {
      destination.value = `folder:${current.folder.id}`;
      datasetId.value = current.folder.datasetId;
    } else {
      destination.value = current.containerId || result.containers[0]?.id || "";
      const container = result.containers.find((item) => item.id === destination.value);
      datasetId.value = current.datasetId && container?.datasets.some((ds) => ds.id === current.datasetId)
        ? current.datasetId
        : container?.datasets[0]?.id || "";
    }
  } catch (error: any) {
    loadError.value = error?.data?.message || "Upload destinations could not be loaded.";
  } finally {
    loading.value = false;
  }
};

watch(uploadOpen, (open) => {
  if (!open) return;
  reset();
  const dropped = takePendingFiles();
  if (dropped.length) setFiles(dropped);
  load();
});

// DAM_V2: changing the destination keeps the data set when the new place has one with the same name.
watch(destination, (next) => {
  if (!next || next.startsWith("folder:")) return;
  const previousName = datasetOptions.value.find((ds) => ds.id === datasetId.value)?.name
    || containers.value.flatMap((item) => item.datasets).find((ds) => ds.id === datasetId.value)?.name;
  const container = containers.value.find((item) => item.id === next);
  if (!container) return;
  if (container.datasets.some((ds) => ds.id === datasetId.value)) return;
  datasetId.value = container.datasets.find((ds) => ds.name === previousName)?.id || container.datasets[0]?.id || "";
});

// DAM_V2: picking another data set while in the current sub-folder moves the destination up to its company/project.
watch(datasetId, (next) => {
  if (destination.value.startsWith("folder:") && currentFolder.value && next && next !== currentFolder.value.datasetId && containerOfFolder.value) {
    destination.value = containerOfFolder.value.id;
  }
});

const setFiles = (list: File[]) => {
  files.value = list;
  fileName.value = singleFile.value?.name || "";
};
const onPickFiles = (event: Event) => {
  const input = event.target as HTMLInputElement;
  if (input.files?.length) setFiles([...input.files]);
  input.value = "";
};

let checkTimer: ReturnType<typeof setTimeout> | null = null;
watch([target, fileName, singleFile], () => {
  if (checkTimer) clearTimeout(checkTimer);
  nameCheck.value = null;
  if (!target.value || !singleFile.value || !fileName.value.trim()) return;
  checkTimer = setTimeout(async () => {
    checkingName.value = true;
    try {
      nameCheck.value = await $fetch<NameCheck>("/api/nomenclature/hierarchy-preview", {
        method: "POST",
        body: { parentId: target.value!.folderId, datasetId: target.value!.datasetId, fileName: fileName.value.trim() },
      });
    } catch {
      nameCheck.value = null; // the server checks again on upload
    } finally {
      checkingName.value = false;
    }
  }, 300);
});

const nameError = computed(() => {
  const name = fileName.value.trim();
  if (!singleFile.value) return "";
  if (!name) return "Enter a file name.";
  if (/[\\/]/.test(name)) return "The name cannot contain / or \\.";
  const originalExt = singleFile.value.name.includes(".") ? singleFile.value.name.split(".").pop()!.toLowerCase() : "";
  const nextExt = name.includes(".") ? name.split(".").pop()!.toLowerCase() : "";
  if (originalExt && originalExt !== nextExt) return `Keep the .${originalExt} extension.`;
  return "";
});
const blockedByRule = computed(() => !!nameCheck.value?.applies && !nameCheck.value.valid);
const canSubmit = computed(() => !!target.value && files.value.length > 0 && !nameError.value && !blockedByRule.value);

const useSuggestedName = () => {
  if (nameCheck.value?.suggestedName) fileName.value = nameCheck.value.suggestedName;
};

const close = () => {
  uploadOpen.value = false;
};

const submit = () => {
  if (!canSubmit.value || !target.value) return;
  let list = files.value;
  const single = singleFile.value;
  if (single && fileName.value.trim() !== single.name) {
    list = [new File([single], fileName.value.trim(), { type: single.type, lastModified: single.lastModified })];
  }
  emit("submit", {
    files: list,
    target: target.value,
    meta: {
      description: description.value.trim(),
      tags: tags.value.trim(),
      sourceFileId: sourceFileId.value.trim(),
    },
  });
  close();
};
</script>

<template>
  <Teleport to="body">
    <div v-if="uploadOpen" class="fixed inset-0 z-[1000] flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true" aria-labelledby="structure-upload-title" data-testid="structure-upload-dialog" @click.self="close">
      <div class="flex max-h-[90vh] w-full max-w-xl flex-col rounded-2xl border border-[var(--dam-line)] bg-[var(--dam-panel-solid)] text-[var(--dam-ink)] shadow-xl">
        <div class="flex items-center justify-between gap-3 border-b border-[var(--dam-line)] px-5 py-4">
          <div class="flex items-center gap-2.5">
            <span class="flex size-8 items-center justify-center rounded-lg bg-primary-500/10 text-primary-500"><Icon name="lucide:file-up" class="size-4" /></span>
            <div>
              <h2 id="structure-upload-title" class="text-base font-semibold">Upload files</h2>
              <p class="text-xs text-[var(--dam-muted)]">Destination, data set and naming rules</p>
            </div>
          </div>
          <UButton icon="lucide:x" color="neutral" variant="ghost" size="sm" aria-label="Close" @click="close" />
        </div>

        <div class="flex-1 space-y-4 overflow-y-auto px-5 py-4">
          <div v-if="loading" class="flex items-center justify-center py-10 text-sm text-[var(--dam-muted)]">
            <Icon name="lucide:loader" class="mr-2 size-4 animate-spin" /> Loading destinations…
          </div>
          <p v-else-if="loadError" class="rounded-lg border border-red-500/30 bg-red-500/5 px-3 py-2 text-sm text-red-500">{{ loadError }}</p>
          <div v-else-if="!containers.length" class="rounded-lg border border-amber-500/30 bg-amber-500/5 p-4 text-sm">
            <p class="font-semibold">No destinations yet</p>
            <p class="mt-1 text-[var(--dam-muted)]">Create a vertical, company and project in Governance &amp; Admin › Structure. Their datasets are where files go.</p>
            <UButton to="/admin/hierarchy" size="sm" icon="lucide:network" label="Open Structure" class="mt-3" @click="close" />
          </div>

          <template v-else>
            <p v-if="destinations?.current.companyWithoutDatasets" class="rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-xs" data-testid="upload-company-hint">
              {{ destinations.current.companyWithoutDatasets.name }} has no data sets of its own yet. Add one from the suggestions on the page, or upload to one of its projects below.
            </p>
            <div class="grid gap-3 sm:grid-cols-2">
              <label class="block text-xs font-medium">
                <span class="mb-1 block text-[var(--dam-muted)]">Destination</span>
                <select v-model="destination" class="w-full rounded-lg border border-[var(--dam-line)] bg-[var(--dam-panel)] px-3 py-2 text-sm" data-testid="upload-destination">
                  <option v-if="currentFolder && containerOfFolder" :value="`folder:${currentFolder.id}`">{{ containerOfFolder.label }} ▸ {{ currentFolder.name }} (Current folder)</option>
                  <option v-for="item in containers" :key="item.id" :value="item.id">{{ item.label }}</option>
                </select>
              </label>
              <label class="block text-xs font-medium">
                <span class="mb-1 block text-[var(--dam-muted)]">Data set</span>
                <select v-model="datasetId" class="w-full rounded-lg border border-[var(--dam-line)] bg-[var(--dam-panel)] px-3 py-2 text-sm" data-testid="upload-dataset">
                  <option v-for="ds in datasetOptions" :key="ds.id" :value="ds.id">{{ ds.name }}</option>
                </select>
              </label>
            </div>

            <label class="block text-xs font-medium">
              <span class="mb-1 block text-[var(--dam-muted)]">Description (optional, does not change the file name)</span>
              <textarea v-model="description" rows="3" maxlength="1000" placeholder="What is this file? e.g. Final hero banner for the Q1 launch, approved by the client" data-testid="upload-description" class="w-full resize-y rounded-lg border border-[var(--dam-line)] bg-[var(--dam-panel)] px-3 py-2 text-sm" />
            </label>
            <div class="grid gap-3 sm:grid-cols-2">
              <label class="block text-xs font-medium">
                <span class="mb-1 block text-[var(--dam-muted)]">Tags (comma-separated)</span>
                <input v-model="tags" type="text" placeholder="q1, hero, social" class="w-full rounded-lg border border-[var(--dam-line)] bg-[var(--dam-panel)] px-3 py-2 text-sm" />
              </label>
              <label class="block text-xs font-medium" title="Links this export (e.g. a PNG) to its source file (e.g. the PSD) instead of making it a new version">
                <span class="mb-1 block text-[var(--dam-muted)]">Exported from (source file ID, optional)</span>
                <input v-model="sourceFileId" type="text" placeholder="Parent PSD/AI file ID" class="w-full rounded-lg border border-[var(--dam-line)] bg-[var(--dam-panel)] px-3 py-2 text-sm" />
              </label>
            </div>

            <div class="rounded-xl border-2 border-dashed border-[var(--dam-line)] bg-[var(--dam-panel)] p-5 text-center">
              <Icon name="lucide:upload" class="mx-auto mb-2 size-6 text-[var(--dam-muted)]" />
              <p v-if="!files.length" class="text-sm font-medium">Choose files or a folder to upload</p>
              <p v-else class="text-sm font-medium">
                {{ files.length === 1 ? files[0].name : `${files.length} files` }}
                <span class="text-[var(--dam-muted)]">({{ formatBytes(files.reduce((sum, f) => sum + f.size, 0)) }})</span>
              </p>
              <p class="mt-0.5 text-xs text-[var(--dam-muted)]">Large files upload in resumable chunks.</p>
              <div class="mt-3 flex justify-center gap-2">
                <UButton size="sm" icon="lucide:file-plus" label="Choose files" class="bg-primary-500 text-white hover:bg-primary-600 disabled:opacity-50" @click="fileInput?.click()" />
                <UButton size="sm" color="neutral" variant="outline" icon="lucide:folder-plus" label="Choose folder" @click="folderInput?.click()" />
              </div>
              <input ref="fileInput" type="file" multiple class="hidden" data-testid="upload-file-input" @change="onPickFiles" />
              <input ref="folderInput" type="file" webkitdirectory multiple class="hidden" @change="onPickFiles" />
            </div>

            <!-- Single file: name check and suggested name (DAM_V2) -->
            <template v-if="singleFile">
              <label class="block text-xs font-medium">
                <span class="mb-1 block text-[var(--dam-muted)]">File name</span>
                <input v-model="fileName" type="text" class="w-full rounded-lg border border-[var(--dam-line)] bg-[var(--dam-panel)] px-3 py-2 font-mono text-xs" data-testid="upload-file-name" />
              </label>
              <p v-if="nameError" class="text-xs text-red-500">{{ nameError }}</p>
              <div v-else-if="nameCheck && nameCheck.compliant && fileName.trim() === (nameCheck.suggestedName || fileName.trim())" class="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/5 px-3 py-2 text-xs">
                <Icon name="lucide:circle-check" class="size-4 shrink-0 text-emerald-500" />
                <span>Compliant file name</span>
              </div>
              <div v-else-if="nameCheck && nameCheck.suggestedName" :class="['space-y-2 rounded-xl border px-3 py-2.5 text-xs', nameCheck.applies && !nameCheck.valid ? 'border-amber-500/40 bg-amber-500/5' : 'border-[var(--dam-line)] bg-[var(--dam-panel)]']">
                <template v-if="!nameCheck.compliant">
                  <p class="font-semibold" :class="nameCheck.applies ? 'text-amber-500' : ''">
                    {{ nameCheck.applies ? "This name does not follow the naming rule" : "This name does not follow the naming pattern (not required here)" }}
                  </p>
                  <ul v-if="nameCheck.applies" class="list-disc pl-4 text-[var(--dam-muted)]">
                    <li v-for="error in nameCheck.errors" :key="error">{{ error }}</li>
                  </ul>
                </template>
                <div class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--dam-line)] bg-[var(--dam-panel-solid)] px-2.5 py-2">
                  <span class="min-w-0 flex-1 break-all"><span class="text-[var(--dam-muted)]">Suggested name: </span><code class="font-semibold">{{ nameCheck.suggestedName }}</code></span>
                  <UButton size="xs" icon="lucide:wand-sparkles" label="Use suggested name" class="bg-primary-500 text-white hover:bg-primary-600 disabled:opacity-50" data-testid="use-suggested-name" @click="useSuggestedName" />
                </div>
              </div>
              <p v-else-if="checkingName" class="text-xs text-[var(--dam-muted)]">Checking the name…</p>
            </template>
            <p v-else-if="files.length > 1 || isFolderUpload" class="text-xs text-[var(--dam-muted)]">
              Each file keeps its own name and is checked against the naming rule when it uploads; you can accept suggested names one by one.
            </p>

            <p v-if="target" class="truncate rounded-lg bg-emerald-500/10 px-3 py-2 text-xs font-medium text-emerald-500" :title="target.label">Uploads go to {{ target.label }}</p>
          </template>
        </div>

        <div class="flex justify-end gap-2 border-t border-[var(--dam-line)] px-5 py-4">
          <UButton color="neutral" variant="outline" label="Cancel" @click="close" />
          <UButton icon="lucide:upload" label="Upload" class="bg-primary-500 text-white hover:bg-primary-600 disabled:opacity-50" :disabled="!canSubmit" data-testid="structure-upload-submit" @click="submit" />
        </div>
      </div>
    </div>
  </Teleport>
</template>
