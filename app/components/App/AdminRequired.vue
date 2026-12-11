<script setup lang="ts">
import { useBucket } from "~/composables/useBucket";
import { useRole } from "~/composables/useRole";

const { bucket } = useBucket();
const { roleLabel } = useRole();
const workspacePath = computed(() => `/${bucket.value?.name || "org"}`);
</script>

<template>
  <div class="mx-auto my-8 max-w-xl rounded-3xl border border-[var(--dam-line)] bg-[var(--dam-panel-solid)] p-8 text-center shadow-[var(--dam-shadow-soft)] space-y-5">
    <div class="mx-auto flex size-14 items-center justify-center rounded-2xl border border-amber-500/30 bg-amber-500/10 text-amber-500">
      <Icon name="lucide:shield-alert" class="size-7" />
    </div>

    <div class="space-y-2">
      <h1 class="text-xl font-extrabold tracking-tight text-[var(--dam-ink)]">
        Administrator Privileges Required
      </h1>
      <p class="text-sm leading-relaxed text-[var(--dam-muted)]">
        Access to Governance &amp; Admin controls is restricted to authorized organization administrators.
        <span v-if="roleLabel">
          Your current account role (<strong class="text-[var(--dam-ink)]">{{ roleLabel }}</strong>) does not have permission to view this section.
        </span>
      </p>
    </div>

    <div class="pt-2 flex flex-wrap items-center justify-center gap-3">
      <NuxtLink
        :to="workspacePath"
        class="inline-flex items-center gap-2 rounded-xl bg-primary-500 px-5 py-2.5 text-xs font-semibold text-white shadow-sm hover:bg-primary-600 transition"
      >
        <Icon name="lucide:arrow-left" class="size-4" />
        Return to Workspace
      </NuxtLink>
    </div>
  </div>
</template>
