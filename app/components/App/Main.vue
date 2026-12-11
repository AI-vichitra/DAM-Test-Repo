<script setup lang="ts">
const route = useRoute();

defineProps<{
  title?: string;
  description?: string;
  icon?: string;
}>();

const showGovernanceBack = computed(
  () =>
    (route.path.startsWith("/admin") && route.path !== "/admin/governance") ||
    route.path.startsWith("/dept-head"),
);
</script>

<template>
  <div class="dam-enter flex flex-col gap-6 pb-48 w-full">
    <!-- Header Visual Banner & Breadcrumbs -->
    <div class="w-full flex flex-col gap-5 rounded-3xl border border-[var(--dam-line)] bg-[var(--dam-panel-solid)] p-6 shadow-[var(--dam-shadow-soft)] backdrop-blur-md">
      <div class="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--dam-line)]/50 pb-3 -mt-1">
        <FileBreadcrumb />
        <NuxtLink
          v-if="showGovernanceBack"
          to="/admin/governance"
          class="inline-flex items-center gap-1.5 rounded-xl border border-[var(--dam-line)] bg-[var(--dam-panel-raised)] px-3 py-1.5 text-xs font-semibold text-[var(--dam-ink)] hover:border-primary-500/40 hover:text-primary-500 transition"
        >
          <UIcon name="lucide:arrow-left" class="size-3.5" />
          Back
        </NuxtLink>
      </div>

      <div class="flex w-full flex-wrap items-end justify-between gap-4">
        <div v-if="title" class="flex min-w-0 items-center gap-4">
          <span v-if="icon" class="flex size-14 shrink-0 items-center justify-center rounded-2xl border border-primary-500/25 bg-primary-500/10 text-primary-500">
            <UIcon :name="icon" class="size-6" />
          </span>
          <div class="min-w-0">
            <h1 class="truncate text-3xl font-extrabold tracking-tight text-[var(--dam-ink)] sm:text-4xl uppercase">{{ title }}</h1>
            <p class="mt-1 max-w-2xl text-sm font-medium text-[var(--dam-muted)]">{{ description || "Turning Words & Assets Into Visual Operations." }}</p>
          </div>
        </div>
        <div class="flex w-full flex-wrap items-center gap-2 sm:w-auto sm:justify-end">
          <slot name="actions" />
        </div>
      </div>
    </div>
    <div class="w-full flex flex-col gap-6">
      <slot />
    </div>
  </div>
</template>
