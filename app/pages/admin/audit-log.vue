<script setup lang="ts">
/**
 * Activity log for management: each entry is a plain title and one sentence
 * (who did what, to what, where), grouped by day. The raw event data stays
 * available under "Technical details".
 */
type Category = "structure" | "files" | "sharing" | "collections" | "settings" | "views";
type AuditRow = {
  id: string;
  action: string;
  resourceType: string;
  resourceId?: string | null;
  resourceName?: string | null;
  details?: Record<string, unknown> | null;
  createdAt: string;
  actorName?: string | null;
  actorEmail?: string | null;
  category: Category;
  title: string;
  summary: string;
};

const CATEGORIES: Array<{ value: Category; label: string; icon: string; tone: string }> = [
  { value: "structure", label: "Structure", icon: "lucide:network", tone: "bg-indigo-500/10 text-indigo-500" },
  { value: "files", label: "Files and folders", icon: "lucide:file-text", tone: "bg-sky-500/10 text-sky-500" },
  { value: "sharing", label: "Sharing", icon: "lucide:share-2", tone: "bg-emerald-500/10 text-emerald-500" },
  { value: "collections", label: "Collections", icon: "lucide:layers", tone: "bg-violet-500/10 text-violet-500" },
  { value: "settings", label: "Settings", icon: "lucide:settings", tone: "bg-amber-500/10 text-amber-500" },
  { value: "views", label: "Views and downloads", icon: "lucide:eye", tone: "bg-slate-500/10 text-slate-500" },
];
const categoryOf = (value: Category) => CATEGORIES.find((item) => item.value === value) || CATEGORIES[1];

const rows = ref<AuditRow[]>([]);
const people = ref<Array<{ id: string; name: string }>>([]);
const loading = ref(true);
const category = ref<"" | Category>("");
const actorId = ref("");
const search = ref("");
const limit = ref(200);
const canLoadMore = ref(false);

const load = async () => {
  loading.value = true;
  try {
    rows.value = await $fetch<AuditRow[]>("/api/admin/audit-log", {
      query: { category: category.value || undefined, actorId: actorId.value || undefined, limit: limit.value },
    });
    canLoadMore.value = rows.value.length >= limit.value && limit.value < 500;
  } finally {
    loading.value = false;
  }
};
const loadMore = () => { limit.value = Math.min(500, limit.value + 150); load(); };
const clearFilters = () => { category.value = ""; actorId.value = ""; search.value = ""; limit.value = 200; load(); };
watch([category, actorId], () => { limit.value = 200; load(); });

onMounted(async () => {
  await load();
  people.value = await $fetch<Array<{ id: string; name: string }>>("/api/admin/audit-log/people").catch(() => []);
});

const visible = computed(() => {
  const term = search.value.trim().toLowerCase();
  return term ? rows.value.filter((row) => `${row.title} ${row.summary}`.toLowerCase().includes(term)) : rows.value;
});

const dayLabel = (value: string) => {
  const date = new Date(value);
  const today = new Date();
  const startOf = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diff = Math.round((startOf(today) - startOf(date)) / 86_400_000);
  if (diff === 0) return "Today";
  if (diff === 1) return "Yesterday";
  return date.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
};
const timeLabel = (value: string) => new Date(value).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });

const groups = computed(() => {
  const out: Array<{ day: string; items: AuditRow[] }> = [];
  for (const row of visible.value) {
    const day = dayLabel(row.createdAt);
    const last = out[out.length - 1];
    if (last && last.day === day) last.items.push(row);
    else out.push({ day, items: [row] });
  }
  return out;
});
</script>

<template>
  <AppMain title="Audit log" description="Who did what in this workspace, in plain words." icon="lucide:history">
    <div class="mb-5 flex flex-wrap items-end gap-3">
      <label class="text-xs font-medium">
        <span class="mb-1 block text-[var(--dam-muted)]">What</span>
        <select v-model="category" class="rounded-lg border border-[var(--dam-line)] bg-[var(--dam-panel)] px-3 py-2 text-sm" data-testid="audit-category">
          <option value="">All activity</option>
          <option v-for="item in CATEGORIES" :key="item.value" :value="item.value">{{ item.label }}</option>
        </select>
      </label>
      <label class="text-xs font-medium">
        <span class="mb-1 block text-[var(--dam-muted)]">Who</span>
        <select v-model="actorId" class="rounded-lg border border-[var(--dam-line)] bg-[var(--dam-panel)] px-3 py-2 text-sm" data-testid="audit-person">
          <option value="">Everyone</option>
          <option v-for="person in people" :key="person.id" :value="person.id">{{ person.name }}</option>
        </select>
      </label>
      <label class="min-w-[220px] flex-1 text-xs font-medium">
        <span class="mb-1 block text-[var(--dam-muted)]">Search</span>
        <input v-model="search" type="search" placeholder="e.g. Aurora, deleted, public link" class="w-full rounded-lg border border-[var(--dam-line)] bg-[var(--dam-panel)] px-3 py-2 text-sm" data-testid="audit-search">
      </label>
      <UButton color="neutral" variant="outline" icon="lucide:rotate-ccw" label="Clear" @click="clearFilters" />
    </div>

    <div v-if="loading && !rows.length" class="py-10 text-center text-sm text-[var(--dam-muted)]">Loading activity…</div>
    <div v-else-if="!visible.length" class="rounded-xl border border-dashed border-[var(--dam-line)] p-8 text-center text-sm text-[var(--dam-muted)]">No activity matches these filters.</div>
    <div v-else class="space-y-6" data-testid="audit-list">
      <section v-for="group in groups" :key="group.day">
        <h2 class="mb-2 text-xs font-semibold tracking-wide text-[var(--dam-muted)] uppercase">{{ group.day }}</h2>
        <div class="overflow-hidden rounded-2xl border border-[var(--dam-line)] bg-[var(--dam-panel)]">
          <article v-for="row in group.items" :key="row.id" class="flex gap-3 border-b border-[var(--dam-line)] px-4 py-3 last:border-0" data-testid="audit-entry">
            <span :class="['mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg', categoryOf(row.category).tone]">
              <Icon :name="categoryOf(row.category).icon" class="size-4" />
            </span>
            <div class="min-w-0 flex-1">
              <div class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <h3 class="text-sm font-semibold text-[var(--dam-ink)]">{{ row.title }}</h3>
                <time class="text-xs text-[var(--dam-muted)]" :title="new Date(row.createdAt).toLocaleString()">{{ timeLabel(row.createdAt) }}</time>
              </div>
              <p class="mt-0.5 text-sm text-[var(--dam-ink)]/90">{{ row.summary }}</p>
              <p class="mt-1 text-xs text-[var(--dam-muted)]">
                {{ categoryOf(row.category).label }}<span v-if="row.actorEmail"> · {{ row.actorEmail }}</span>
              </p>
              <details v-if="row.details && Object.keys(row.details).length" class="mt-1 text-xs text-[var(--dam-muted)]">
                <summary class="cursor-pointer select-none">Technical details</summary>
                <pre class="mt-1 overflow-auto rounded-lg bg-[var(--dam-bg)] p-2 text-[11px]">{{ row.action }}
{{ JSON.stringify(row.details, null, 2) }}</pre>
              </details>
            </div>
          </article>
        </div>
      </section>
      <div v-if="canLoadMore" class="text-center">
        <UButton color="neutral" variant="outline" :loading="loading" label="Show older activity" @click="loadMore" />
      </div>
    </div>
  </AppMain>
</template>
