<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { useDamToast as useToast } from "~/composables/useToast";
import { buildHierarchyFileName, DEFAULT_NAMING_TEMPLATE, validateNamingTemplate } from "~~/shared/utils/hierarchy-naming";

type Rule = { id: string; verticalId: string | null; template: string; maxDescriptionLen: number; enforce: boolean };
type Row = { target: string; label: string; rule: Rule | null; draft: { template: string; maxDescriptionLen: number; enforce: boolean } };

const toast = useToast();
const loading = ref(true);
const saving = ref<string | null>(null);
const rows = ref<Row[]>([]);

const draftFor = (rule: Rule | null) => ({
  template: rule?.template || DEFAULT_NAMING_TEMPLATE,
  maxDescriptionLen: rule?.maxDescriptionLen || 60,
  enforce: rule ? !!rule.enforce : true,
});

const load = async () => {
  loading.value = true;
  try {
    const data = await $fetch<{ rules: Rule[]; verticals: Array<{ id: string; name: string }> }>("/api/admin/naming-rules");
    const ruleFor = (verticalId: string | null) => data.rules.find((rule) => (rule.verticalId || null) === verticalId) || null;
    rows.value = [
      { target: "default", label: "Organization default", rule: ruleFor(null), draft: draftFor(ruleFor(null)) },
      ...data.verticals.map((vertical) => ({ target: vertical.id, label: vertical.name, rule: ruleFor(vertical.id), draft: draftFor(ruleFor(vertical.id)) })),
    ];
  } catch (error: any) {
    toast.add({ title: error?.data?.message || "Could not load naming rules", color: "error" });
  } finally { loading.value = false; }
};

const example = (row: Row) => buildHierarchyFileName({
  context: { company: "DLF Residential", project: "Aurora", dataset: "Creative" },
  rule: { template: row.draft.template, maxDescriptionLen: row.draft.maxDescriptionLen },
  originalFileName: "Launch film final cut.mp4",
});
const errorsFor = (row: Row) => validateNamingTemplate(row.draft.template);
const effective = computed(() => {
  const fallback = rows.value[0]?.rule;
  return (row: Row) => row.rule ? "Own rule" : row.target === "default" ? "Not set: department rules apply" : fallback ? "Uses organization default" : "Not set: department rules apply";
});

const save = async (row: Row) => {
  if (errorsFor(row).length) return;
  saving.value = row.target;
  try {
    await $fetch(`/api/admin/naming-rules/${encodeURIComponent(row.target)}`, { method: "PUT", body: row.draft });
    toast.add({ title: `Naming rule saved for ${row.label}`, color: "success" });
    await load();
  } catch (error: any) {
    toast.add({ title: error?.data?.message || "Could not save naming rule", color: "error" });
  } finally { saving.value = null; }
};

const remove = async (row: Row) => {
  if (!row.rule || !window.confirm(`Remove the naming rule for ${row.label}?`)) return;
  saving.value = row.target;
  try {
    await $fetch(`/api/admin/naming-rules/${encodeURIComponent(row.target)}`, { method: "DELETE" });
    await load();
  } catch (error: any) {
    toast.add({ title: error?.data?.message || "Could not remove naming rule", color: "error" });
  } finally { saving.value = null; }
};

onMounted(load);
defineExpose({ load });
</script>

<template>
  <section class="rounded-2xl border border-[var(--dam-line)] bg-[var(--dam-panel)] p-4 sm:p-6">
    <h2 class="text-lg font-semibold text-[var(--dam-ink)]">File naming rules</h2>
    <p class="mt-1 text-sm text-[var(--dam-muted)]">
      Tokens: <code>{company}</code> <code>{project}</code> <code>{dataset}</code> <code>{file_name}</code> <code>{version}</code>. <code>{project}</code> is skipped when a company has no projects.
    </p>
    <div v-if="loading" class="py-6 text-sm text-[var(--dam-muted)]">Loading naming rules…</div>
    <div v-else class="mt-4 space-y-3">
      <div v-for="row in rows" :key="row.target" class="rounded-xl border border-[var(--dam-line)] p-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <p class="text-sm font-semibold text-[var(--dam-ink)]">{{ row.label }}</p>
          <span class="text-xs text-[var(--dam-muted)]">{{ effective(row) }}</span>
        </div>
        <div class="mt-2 grid gap-2 md:grid-cols-[1fr_120px_auto_auto]">
          <input v-model="row.draft.template" class="rounded-lg border border-[var(--dam-line)] bg-[var(--dam-bg)] px-3 py-2 font-mono text-xs text-[var(--dam-ink)]" aria-label="Naming template">
          <label class="flex items-center gap-1.5 text-xs text-[var(--dam-muted)]">Max name length
            <input v-model.number="row.draft.maxDescriptionLen" type="number" min="5" max="120" class="w-16 rounded-lg border border-[var(--dam-line)] bg-[var(--dam-bg)] px-2 py-1.5 text-xs text-[var(--dam-ink)]">
          </label>
          <label class="flex items-center gap-1.5 text-xs text-[var(--dam-muted)]"><input v-model="row.draft.enforce" type="checkbox"> Enforce</label>
          <div class="flex gap-1.5">
            <UButton size="xs" :loading="saving === row.target" :disabled="errorsFor(row).length > 0" @click="save(row)">Save</UButton>
            <UButton v-if="row.rule" size="xs" color="neutral" variant="ghost" icon="lucide:trash-2" :disabled="saving === row.target" @click="remove(row)" />
          </div>
        </div>
        <p v-for="error in errorsFor(row)" :key="error" class="mt-1 text-xs text-red-400">{{ error }}</p>
        <p v-if="!errorsFor(row).length" class="mt-1.5 truncate text-xs text-[var(--dam-muted)]">Example: <span class="font-mono text-[var(--dam-ink)]">{{ example(row) }}</span></p>
      </div>
    </div>
  </section>
</template>
