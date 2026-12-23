<script setup lang="ts">
import { ref, computed, onMounted } from "vue";
import { useRole } from "~/composables/useRole";
import { useDamToast as useToast } from "~/composables/useToast";

const { isAdmin } = useRole();
const toast = useToast();

interface DlqJobItem {
  fileId: string;
  fileName: string;
  path?: string;
  contentType?: string;
  departmentId?: string | null;
  failedStage?: string;
  failedReason: string;
  movedToDlqAt: string;
  totalAttempts: number;
  source: "queue" | "database";
}

const loading = ref(true);
const jobs = ref<DlqJobItem[]>([]);
const searchQuery = ref("");
const actingFileId = ref<string | null>(null);
const retryingAll = ref(false);

const fetchJobs = async () => {
  loading.value = true;
  try {
    const res = await $fetch<{ success: boolean; count: number; jobs: DlqJobItem[] }>("/api/admin/dlq");
    jobs.value = res.jobs || [];
  } catch (e: any) {
    toast.add({
      title: e?.data?.message || "Failed to load Dead Letter Queue jobs",
      color: "error",
    });
  } finally {
    loading.value = false;
  }
};

onMounted(() => {
  if (import.meta.client && !isAdmin.value) {
    navigateTo("/");
    return;
  }
  fetchJobs();
});

const filteredJobs = computed(() => {
  const q = searchQuery.value.trim().toLowerCase();
  if (!q) return jobs.value;
  return jobs.value.filter(
    (job) =>
      job.fileName?.toLowerCase().includes(q) ||
      job.fileId?.toLowerCase().includes(q) ||
      job.failedReason?.toLowerCase().includes(q) ||
      job.failedStage?.toLowerCase().includes(q),
  );
});

const queueCount = computed(() => jobs.value.filter((j) => j.source === "queue").length);
const dbCount = computed(() => jobs.value.filter((j) => j.source === "database").length);

const handleAction = async (fileId: string, action: "retry" | "dismiss") => {
  actingFileId.value = fileId;
  try {
    const res = await $fetch<{ success: boolean; message: string }>("/api/admin/dlq", {
      method: "POST",
      body: { fileId, action },
    });
    toast.add({
      title: res.message || (action === "retry" ? "Job re-enqueued" : "Job dismissed"),
      color: action === "retry" ? "success" : "neutral",
    });
    await fetchJobs();
  } catch (e: any) {
    toast.add({
      title: e?.data?.message || `Failed to ${action} job`,
      color: "error",
    });
  } finally {
    actingFileId.value = null;
  }
};

const handleRetryAll = async () => {
  if (!jobs.value.length) return;
  retryingAll.value = true;
  let successCount = 0;
  try {
    for (const job of jobs.value) {
      try {
        await $fetch("/api/admin/dlq", {
          method: "POST",
          body: { fileId: job.fileId, action: "retry" },
        });
        successCount++;
      } catch {}
    }
    toast.add({
      title: `Re-enqueued ${successCount} of ${jobs.value.length} job(s)`,
      color: successCount > 0 ? "success" : "error",
    });
    await fetchJobs();
  } finally {
    retryingAll.value = false;
  }
};
</script>

<template>
  <AppMain
    title="Dead Letter Queue (DLQ)"
    description="Inspect failed ingestion jobs across the pipeline, diagnose error reasons, and safely retry or dismiss affected assets."
    icon="lucide:alert-octagon"
  >
    <template #actions>
      <button
        type="button"
        @click="fetchJobs"
        :disabled="loading"
        class="inline-flex items-center gap-2 rounded-xl border border-[var(--dam-line)] bg-[var(--dam-panel-raised)] px-3.5 py-2 text-xs font-semibold text-[var(--dam-ink)] hover:border-indigo-500/40 transition cursor-pointer disabled:opacity-50"
      >
        <Icon name="lucide:refresh-cw" class="size-3.5" :class="{ 'animate-spin': loading }" />
        Refresh
      </button>
      <button
        v-if="jobs.length > 0"
        type="button"
        @click="handleRetryAll"
        :disabled="retryingAll"
        class="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500 transition shadow-sm cursor-pointer disabled:opacity-50"
      >
        <Icon name="lucide:rotate-ccw" class="size-3.5" :class="{ 'animate-spin': retryingAll }" />
        Retry All ({{ jobs.length }})
      </button>
    </template>

    <div class="w-full space-y-6">
      <!-- Summary KPIs -->
      <section class="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div class="bg-[var(--dam-panel-solid)] border border-[var(--dam-line)] rounded-2xl p-5 shadow-sm">
          <p class="text-xs font-semibold text-[var(--dam-muted)] uppercase tracking-wider">Total Failed Jobs</p>
          <p class="mt-2 text-3xl font-bold text-rose-500">{{ jobs.length }}</p>
        </div>
        <div class="bg-[var(--dam-panel-solid)] border border-[var(--dam-line)] rounded-2xl p-5 shadow-sm">
          <p class="text-xs font-semibold text-[var(--dam-muted)] uppercase tracking-wider">Active Runtime DLQ</p>
          <p class="mt-2 text-3xl font-bold text-amber-500">{{ queueCount }}</p>
        </div>
        <div class="bg-[var(--dam-panel-solid)] border border-[var(--dam-line)] rounded-2xl p-5 shadow-sm">
          <p class="text-xs font-semibold text-[var(--dam-muted)] uppercase tracking-wider">Persisted DB Failures</p>
          <p class="mt-2 text-3xl font-bold text-[var(--dam-ink)]">{{ dbCount }}</p>
        </div>
      </section>

      <!-- Search Filter -->
      <div class="flex items-center gap-3">
        <div class="relative flex-1">
          <Icon name="lucide:search" class="size-4 text-[var(--dam-muted)] absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            v-model="searchQuery"
            type="text"
            placeholder="Filter by file name, ID, stage, or error reason..."
            class="w-full rounded-xl border border-[var(--dam-line)] bg-[var(--dam-panel-solid)] pl-10 pr-4 py-2.5 text-sm text-[var(--dam-ink)] placeholder:text-[var(--dam-muted)] focus:outline-none focus:border-indigo-500"
          />
        </div>
      </div>

      <!-- Loading -->
      <div
        v-if="loading"
        class="rounded-2xl border border-[var(--dam-line)] bg-[var(--dam-panel-solid)] p-12 text-center text-sm text-[var(--dam-muted)]"
      >
        <Icon name="lucide:loader-2" class="size-6 animate-spin mx-auto mb-3 text-indigo-500" />
        Loading failed ingestion jobs...
      </div>

      <!-- Empty State -->
      <div
        v-else-if="filteredJobs.length === 0"
        class="rounded-2xl border border-[var(--dam-line)] bg-[var(--dam-panel-solid)] p-12 text-center space-y-2"
      >
        <Icon name="lucide:check-circle-2" class="size-10 mx-auto text-emerald-500" />
        <p class="text-base font-bold text-[var(--dam-ink)]">No Failed Ingestion Jobs</p>
        <p class="text-xs text-[var(--dam-muted)]">
          {{ jobs.length === 0 ? "All organization assets processed cleanly without dead-letter errors." : "No failed jobs match your current search filter." }}
        </p>
      </div>

      <!-- Job Cards -->
      <div v-else class="space-y-3">
        <div
          v-for="job in filteredJobs"
          :key="job.fileId"
          class="rounded-2xl border border-[var(--dam-line)] bg-[var(--dam-panel-solid)] p-5 flex flex-col md:flex-row md:items-center justify-between gap-4 shadow-sm"
        >
          <div class="min-w-0 space-y-1.5 flex-1">
            <div class="flex flex-wrap items-center gap-2">
              <span class="font-bold text-sm text-[var(--dam-ink)] truncate max-w-md">{{ job.fileName }}</span>
              <span class="px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider bg-rose-500/10 text-rose-500 border border-rose-500/20">
                {{ job.failedStage || "failed" }}
              </span>
              <span class="px-2 py-0.5 rounded-md text-[10px] font-semibold bg-[var(--dam-panel-raised)] text-[var(--dam-muted)] border border-[var(--dam-line)]">
                {{ job.totalAttempts }} attempt{{ job.totalAttempts === 1 ? "" : "s" }}
              </span>
            </div>

            <p class="text-xs text-rose-500 dark:text-rose-400 break-words">
              {{ job.failedReason }}
            </p>

            <div class="flex flex-wrap items-center gap-3 text-[11px] text-[var(--dam-muted)]">
              <span class="font-mono">ID: {{ job.fileId }}</span>
              <span v-if="job.contentType">{{ job.contentType }}</span>
              <span>Failed: {{ new Date(job.movedToDlqAt).toLocaleString() }}</span>
            </div>
          </div>

          <div class="flex items-center gap-2 shrink-0">
            <button
              type="button"
              @click="handleAction(job.fileId, 'retry')"
              :disabled="actingFileId === job.fileId"
              class="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-500 transition cursor-pointer disabled:opacity-50"
            >
              <Icon
                name="lucide:rotate-ccw"
                class="size-3.5"
                :class="{ 'animate-spin': actingFileId === job.fileId }"
              />
              Retry
            </button>
            <button
              type="button"
              @click="handleAction(job.fileId, 'dismiss')"
              :disabled="actingFileId === job.fileId"
              class="inline-flex items-center gap-1.5 rounded-xl border border-[var(--dam-line)] bg-[var(--dam-panel-raised)] px-3.5 py-2 text-xs font-semibold text-[var(--dam-ink-muted)] hover:text-[var(--dam-ink)] transition cursor-pointer disabled:opacity-50"
            >
              Dismiss
            </button>
          </div>
        </div>
      </div>
    </div>
  </AppMain>
</template>
