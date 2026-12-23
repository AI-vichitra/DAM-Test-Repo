<script setup lang="ts">
type AuditRow = { id: string; action: string; resourceType: string; resourceId?: string | null; resourceName?: string | null; details?: Record<string, unknown> | null; createdAt: string; actorName?: string | null; actorEmail?: string | null };
const rows = ref<AuditRow[]>([]);
const loading = ref(true);
const action = ref("");
const resourceType = ref("");
const load = async () => {
  loading.value = true;
  try { rows.value = await $fetch<AuditRow[]>("/api/admin/audit-log", { query: { action: action.value || undefined, resourceType: resourceType.value || undefined } }); }
  finally { loading.value = false; }
};
onMounted(load);
</script>

<template>
  <AppMain title="Organization audit log" description="Review structure, asset, collection, and sharing activity across this organization." icon="lucide:history">
    <div class="mb-4 flex flex-wrap gap-2">
      <UInput v-model="action" placeholder="Filter action" @keyup.enter="load" />
      <UInput v-model="resourceType" placeholder="Filter resource type" @keyup.enter="load" />
      <UButton icon="lucide:search" @click="load">Filter</UButton>
      <UButton color="neutral" variant="outline" icon="lucide:refresh-cw" @click="action = ''; resourceType = ''; load()">Clear</UButton>
    </div>
    <div v-if="loading" class="py-10 text-center text-sm text-[var(--dam-muted)]">Loading audit history…</div>
    <div v-else-if="!rows.length" class="rounded-xl border border-dashed border-[var(--dam-line)] p-8 text-center text-sm text-[var(--dam-muted)]">No matching audit events.</div>
    <div v-else class="overflow-hidden rounded-2xl border border-[var(--dam-line)] bg-[var(--dam-panel)]">
      <article v-for="row in rows" :key="row.id" class="border-b border-[var(--dam-line)] p-4 last:border-0">
        <div class="flex flex-wrap items-start justify-between gap-2">
          <div><strong class="text-sm">{{ row.action.replaceAll('_', ' ') }}</strong><span class="ml-2 rounded-full bg-primary-500/10 px-2 py-0.5 text-xs text-primary-500">{{ row.resourceType }}</span><p class="mt-1 text-sm">{{ row.resourceName || row.resourceId || 'Organization' }}</p></div>
          <time class="text-xs text-[var(--dam-muted)]">{{ new Date(row.createdAt).toLocaleString() }}</time>
        </div>
        <p class="mt-2 text-xs text-[var(--dam-muted)]">{{ row.actorName || row.actorEmail || 'System' }}<span v-if="row.actorEmail && row.actorName"> · {{ row.actorEmail }}</span></p>
        <pre v-if="row.details && Object.keys(row.details).length" class="mt-2 overflow-auto rounded-lg bg-[var(--dam-bg)] p-2 text-[11px]">{{ JSON.stringify(row.details, null, 2) }}</pre>
      </article>
    </div>
  </AppMain>
</template>
