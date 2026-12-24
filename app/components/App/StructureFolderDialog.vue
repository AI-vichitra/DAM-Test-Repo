<script setup lang="ts">
import { resolveFolderCreationMode } from "~~/shared/utils/folder-creation-policy";
import { createCompanyDataset, fetchUploadDestinations, useStructureDialogs, type UploadDestinations } from "~/composables/useStructureDialogs";
import { useWorkspacePlacement } from "~/composables/useWorkspacePlacement";
import { useDamToast as useToast } from "~/composables/useToast";

/**
 * "New folder" from any level of All assets (Option A): above the dataset
 * level the dialog asks for the company/project and data set, and the folder
 * is created inside that dataset. Inside a dataset only the name is asked.
 * At company level an admin creates one of the company's own data sets
 * instead (companies get no data sets automatically).
 * Roles that cannot create folders directly submit a folder request.
 */
const route = useRoute();
const router = useRouter();
const toast = useToast();
const { folderOpen } = useStructureDialogs();
const { currentFolderId, placement } = useWorkspacePlacement();
const { role, canCreateFolder } = useRole();

const mode = computed(() => resolveFolderCreationMode({ role: role.value, canCreateFolder: canCreateFolder.value }));
const loading = ref(false);
const saving = ref(false);
const error = ref("");
const destinations = ref<UploadDestinations | null>(null);
const containerId = ref("");
const datasetId = ref("");
const name = ref("");

const bucket = computed(() => (route.params.bucket as string) || "org");
const insideDataset = computed(() => placement.value?.level === "dataset" || placement.value?.level === "inside_dataset");
const datasetMode = computed(() => placement.value?.level === "company" && !!placement.value?.canCreateDataset && !!placement.value?.node);
const suggestions = computed(() => placement.value?.suggestions || []);
const containers = computed(() => destinations.value?.containers || []);
const container = computed(() => containers.value.find((item) => item.id === containerId.value) || null);
const datasetOptions = computed(() => container.value?.datasets || []);
const dataset = computed(() => datasetOptions.value.find((ds) => ds.id === datasetId.value) || null);
const parentId = computed(() => (insideDataset.value ? currentFolderId.value : datasetMode.value ? placement.value?.node?.id : dataset.value?.folderId) || "");
const locationLabel = computed(() => {
  if (insideDataset.value || datasetMode.value) {
    const trail = placement.value?.trail || [];
    return trail.map((item) => item.name).join(" ▸ ") || "this folder";
  }
  return container.value && dataset.value ? `${container.value.label} ▸ ${dataset.value.name}` : "";
});
const nameError = computed(() => {
  const value = name.value.trim();
  if (!value) return "";
  if (/[\\/]/.test(value)) return "The name cannot contain / or \\.";
  if (value === "." || value === "..") return "Choose another name.";
  return "";
});

watch(folderOpen, async (open) => {
  if (!open) return;
  name.value = "";
  error.value = "";
  destinations.value = null;
  if (insideDataset.value || datasetMode.value) return;
  loading.value = true;
  try {
    const result = await fetchUploadDestinations(bucket.value, currentFolderId.value);
    destinations.value = result;
    containerId.value = result.current.containerId || result.containers[0]?.id || "";
  } catch (err: any) {
    error.value = err?.data?.message || "Locations could not be loaded.";
  } finally {
    loading.value = false;
  }
});
watch(containerId, () => {
  if (!datasetOptions.value.some((ds) => ds.id === datasetId.value)) datasetId.value = datasetOptions.value[0]?.id || "";
});

const close = () => { folderOpen.value = false; };

const submit = async () => {
  const folderName = name.value.trim();
  if (!folderName || nameError.value || !parentId.value || saving.value) return;
  saving.value = true;
  error.value = "";
  try {
    if (datasetMode.value && placement.value?.node) {
      const created = await createCompanyDataset(bucket.value, { companyId: placement.value.node.id, name: folderName });
      toast.add({ title: "Data set created", description: `${locationLabel.value} ▸ ${created.name}`, color: "success" });
      const refreshTrigger = useState("files-refresh-trigger", () => 0);
      refreshTrigger.value++;
      close();
      if (created.folderId) router.push(`/${bucket.value}/${created.folderId}`);
      return;
    }
    if (mode.value === "request") {
      await $fetch("/api/folder-requests", { method: "POST", body: { folderName, parentId: parentId.value } });
      toast.add({ title: "Folder request submitted", description: `"${folderName}" in ${locationLabel.value} is waiting for approval.`, color: "warning" });
      close();
      return;
    }
    const created: any = await $fetch(`/api/folder/${bucket.value}/${parentId.value}`, { method: "POST", body: { name: folderName, type: "folder" } });
    toast.add({ title: "Folder created", description: `${locationLabel.value} ▸ ${folderName}`, color: "success" });
    const refreshTrigger = useState("files-refresh-trigger", () => 0);
    refreshTrigger.value++;
    close();
    if (created?.id) router.push(`/${bucket.value}/${created.id}`);
  } catch (err: any) {
    error.value = err?.data?.message || "The folder could not be created.";
  } finally {
    saving.value = false;
  }
};
</script>

<template>
  <Teleport to="body">
    <div v-if="folderOpen" class="fixed inset-0 z-[1000] flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true" aria-labelledby="structure-folder-title" data-testid="structure-folder-dialog" @click.self="close">
      <form class="w-full max-w-md rounded-2xl border border-[var(--dam-line)] bg-[var(--dam-panel-solid)] p-5 text-[var(--dam-ink)] shadow-xl" @submit.prevent="submit">
        <div class="flex items-center justify-between gap-3">
          <h2 id="structure-folder-title" class="flex items-center gap-2 text-base font-semibold">
            <Icon name="lucide:folder-plus" class="size-4 text-primary-500" />
            {{ datasetMode ? `New data set in ${placement?.node?.name}` : mode === "request" ? "Request a folder" : "New folder" }}
          </h2>
          <UButton icon="lucide:x" color="neutral" variant="ghost" size="sm" aria-label="Close" @click="close" />
        </div>

        <template v-if="datasetMode">
          <p class="mt-2 text-xs text-[var(--dam-muted)]">A company folder is a data set: files go inside it. Pick a standard name or type your own.</p>
          <div v-if="suggestions.length" class="mt-3 flex flex-wrap gap-1.5" data-testid="folder-suggestions">
            <button
              v-for="item in suggestions"
              :key="item.value"
              type="button"
              :class="['rounded-lg border border-dashed px-2.5 py-1 text-xs font-medium cursor-pointer', name.trim().toLowerCase() === item.label.toLowerCase() ? 'border-primary-500 text-primary-500' : 'border-[var(--dam-line)] hover:border-primary-500 hover:text-primary-500']"
              @click="name = item.label"
            >
              {{ item.label }}
            </button>
          </div>
          <label class="mt-3 block text-xs font-medium">
            <span class="mb-1 block text-[var(--dam-muted)]">Data set name</span>
            <input v-model="name" type="text" maxlength="100" autofocus placeholder="e.g. Legal" class="w-full rounded-lg border border-[var(--dam-line)] bg-[var(--dam-panel)] px-3 py-2 text-sm" data-testid="folder-name" />
          </label>
          <p v-if="nameError" class="mt-2 text-xs text-red-500">{{ nameError }}</p>
          <p v-if="name.trim()" class="mt-2 break-all rounded-lg bg-[var(--dam-panel)] px-3 py-2 text-xs text-[var(--dam-muted)]">
            Will be created at: <span class="font-medium text-[var(--dam-ink)]">{{ locationLabel }} ▸ {{ name.trim() }}</span>
          </p>
        </template>
        <p v-else-if="mode === 'denied'" class="mt-3 text-sm text-[var(--dam-muted)]">Your role cannot create folders.</p>
        <template v-else>
          <div v-if="loading" class="py-6 text-center text-sm text-[var(--dam-muted)]"><Icon name="lucide:loader" class="mr-1 size-4 animate-spin" /> Loading locations…</div>
          <div v-else-if="!insideDataset && !containers.length" class="mt-3 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-sm">
            Create a company or project in Governance &amp; Admin › Structure first. Folders are added inside its datasets.
          </div>
          <div v-else class="mt-4 space-y-3">
            <template v-if="!insideDataset">
              <label class="block text-xs font-medium">
                <span class="mb-1 block text-[var(--dam-muted)]">Location</span>
                <select v-model="containerId" class="w-full rounded-lg border border-[var(--dam-line)] bg-[var(--dam-panel)] px-3 py-2 text-sm" data-testid="folder-location">
                  <option v-for="item in containers" :key="item.id" :value="item.id">{{ item.label }}</option>
                </select>
              </label>
              <label class="block text-xs font-medium">
                <span class="mb-1 block text-[var(--dam-muted)]">Data set</span>
                <select v-model="datasetId" class="w-full rounded-lg border border-[var(--dam-line)] bg-[var(--dam-panel)] px-3 py-2 text-sm" data-testid="folder-dataset">
                  <option v-for="ds in datasetOptions" :key="ds.id" :value="ds.id">{{ ds.name }}</option>
                </select>
              </label>
            </template>
            <label class="block text-xs font-medium">
              <span class="mb-1 block text-[var(--dam-muted)]">Folder name</span>
              <input v-model="name" type="text" maxlength="200" autofocus placeholder="e.g. Q1 Banners" class="w-full rounded-lg border border-[var(--dam-line)] bg-[var(--dam-panel)] px-3 py-2 text-sm" data-testid="folder-name" />
            </label>
            <p v-if="nameError" class="text-xs text-red-500">{{ nameError }}</p>
            <p v-if="locationLabel && name.trim()" class="break-all rounded-lg bg-[var(--dam-panel)] px-3 py-2 text-xs text-[var(--dam-muted)]">
              {{ mode === "request" ? "Requested at" : "Will be created at" }}: <span class="font-medium text-[var(--dam-ink)]">{{ locationLabel }} ▸ {{ name.trim() }}</span>
            </p>
          </div>
        </template>

        <p v-if="error" class="mt-3 rounded-lg border border-red-500/30 bg-red-500/5 px-3 py-2 text-xs text-red-500">{{ error }}</p>
        <div class="mt-5 flex justify-end gap-2">
          <UButton color="neutral" variant="outline" label="Cancel" @click="close" />
          <UButton v-if="datasetMode || mode !== 'denied'" type="submit" :loading="saving" :disabled="!name.trim() || !!nameError || !parentId" :label="datasetMode ? 'Create data set' : mode === 'request' ? 'Send request' : 'Create folder'" class="bg-primary-500 text-white hover:bg-primary-600 disabled:opacity-50" data-testid="folder-submit" />
        </div>
      </form>
    </div>
  </Teleport>
</template>
