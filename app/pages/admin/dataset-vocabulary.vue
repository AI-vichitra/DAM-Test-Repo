<script setup lang="ts">
type Vertical = { id: string; name: string; nodeType: string; children?: Vertical[] };
type DatasetValue = { id: string; value: string; label: string; active: boolean; foldersCreated?: number };
const tree = ref<Vertical[]>([]);
const values = ref<DatasetValue[]>([]);
const verticalId = ref("");
const value = ref("");
const label = ref("");
const loading = ref(false);
const saving = ref(false);
const toast = useDamToast();
const verticals = computed(() => {
  const rows: Vertical[] = [];
  const visit = (items: Vertical[]) => items.forEach((node) => { if (node.nodeType === "vertical") rows.push(node); visit(node.children || []); });
  visit(tree.value);
  return rows;
});
const load = async () => {
  loading.value = true;
  try {
    tree.value = await $fetch<Vertical[]>("/api/admin/hierarchy");
    if (!verticalId.value) verticalId.value = verticals.value[0]?.id || "";
    if (verticalId.value) values.value = await $fetch<DatasetValue[]>("/api/admin/dataset-vocabulary", { query: { verticalId: verticalId.value } });
    else values.value = [];
  } catch (error: any) { toast.add({ title: error?.data?.message || "Could not load dataset vocabulary", color: "error" }); }
  finally { loading.value = false; }
};
watch(verticalId, () => { if (!loading.value) void load(); });
const add = async () => {
  if (!verticalId.value || !value.value.trim() || saving.value) return;
  saving.value = true;
  try {
    const created = await $fetch<DatasetValue>("/api/admin/dataset-vocabulary", { method: "POST", body: { verticalId: verticalId.value, value: value.value.trim(), label: label.value.trim() || value.value.trim() } });
    value.value = ""; label.value = ""; await load();
    toast.add({ title: `“${created.label}” added`, description: `Created in ${created.foldersCreated || 0} project${created.foldersCreated === 1 ? "" : "s"}. Companies see it as a suggestion.`, color: "success" });
  } catch (error: any) { toast.add({ title: error?.data?.message || "Could not add dataset value", color: "error" }); }
  finally { saving.value = false; }
};
const setActive = async (row: DatasetValue) => {
  try {
    const result = await $fetch<DatasetValue>(`/api/admin/dataset-vocabulary/${row.id}`, { method: "PATCH", body: { active: !row.active } });
    await load();
    if (row.active) toast.add({ title: "Value deactivated; existing folders were kept", color: "success" });
    else toast.add({ title: `“${result.label}” turned on`, description: `Created in ${result.foldersCreated || 0} project${result.foldersCreated === 1 ? "" : "s"} that did not have it.`, color: "success" });
  } catch (error: any) { toast.add({ title: error?.data?.message || "Could not update dataset value", color: "error" }); }
};
onMounted(load);
</script>

<template>
  <AppMain title="Dataset vocabulary" description="Standard data sets: created automatically in every project, and offered as one-click suggestions in companies." icon="lucide:tags">
    <div class="mb-4 flex flex-wrap gap-3">
      <USelect v-model="verticalId" :items="verticals.map((item) => ({ label: item.name, value: item.id }))" value-key="value" placeholder="Choose vertical" class="min-w-52" />
    </div>
    <form class="mb-5 grid gap-2 rounded-xl border border-[var(--dam-line)] bg-[var(--dam-panel)] p-4 sm:grid-cols-[1fr_1fr_auto]" @submit.prevent="add">
      <UInput v-model="value" maxlength="100" placeholder="Dataset value (e.g. Brief)" required />
      <UInput v-model="label" maxlength="100" placeholder="Folder label (optional)" />
      <UButton type="submit" icon="lucide:plus" :loading="saving" :disabled="!verticalId">Add dataset value</UButton>
    </form>
    <div v-if="loading" class="py-10 text-center text-sm text-[var(--dam-muted)]">Loading vocabulary…</div>
    <div v-else-if="!values.length" class="rounded-xl border border-dashed border-[var(--dam-line)] p-8 text-center text-sm text-[var(--dam-muted)]">No dataset vocabulary is configured.</div>
    <div v-else class="overflow-hidden rounded-xl border border-[var(--dam-line)] bg-[var(--dam-panel)]">
      <div v-for="row in values" :key="row.id" class="flex items-center justify-between gap-3 border-b border-[var(--dam-line)] px-4 py-3 last:border-0">
        <div><p class="font-medium">{{ row.label }}</p><p class="text-xs text-[var(--dam-muted)]">{{ row.value }}</p></div>
        <UButton size="sm" :color="row.active ? 'neutral' : 'primary'" variant="outline" @click="setActive(row)">{{ row.active ? 'Deactivate' : 'Activate' }}</UButton>
      </div>
    </div>
  </AppMain>
</template>
