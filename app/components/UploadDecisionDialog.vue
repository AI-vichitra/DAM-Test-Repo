<script setup lang="ts">
import { ref, watch } from "vue";
import { useUploadDecision } from "~/composables/useUploadDecision";

const { pending, answer } = useUploadDecision();
const applyToAll = ref(false);
watch(pending, () => { applyToAll.value = false; });

const choose = (action: "new_version" | "keep_both" | "upload_anyway" | "use_suggested" | "skip") => answer(action, applyToAll.value);
const route = useRoute();
// DAM_V2 "Open existing": show the existing file (new tab, so the rest of the batch is unaffected) and skip this one.
const openExisting = () => {
  const id = pending.value?.existing?.id;
  if (id && import.meta.client) window.open(`/${route.params.bucket || "org"}/file/${encodeURIComponent(id)}`, "_blank", "noopener");
  answer("skip", false);
};
</script>

<template>
  <Teleport to="body">
    <div v-if="pending" class="fixed inset-0 z-[1000] flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true">
      <div class="w-full max-w-md rounded-2xl border border-[var(--dam-line)] bg-[var(--dam-panel-solid)] p-5 shadow-xl">
        <template v-if="pending.kind === 'naming_conflict'">
          <h2 class="text-base font-semibold text-[var(--dam-ink)]">A file with this name already exists</h2>
          <p class="mt-2 text-sm text-[var(--dam-muted)]">
            <span class="font-medium text-[var(--dam-ink)]">{{ pending.fileName }}</span> is already in this folder
            (currently version {{ pending.existing.version || 1 }}).
          </p>
          <div class="mt-4 grid gap-2">
            <UButton block icon="lucide:history" @click="choose('new_version')">Upload as new version (v{{ (pending.existing.version || 1) + 1 }})</UButton>
            <UButton block color="neutral" variant="outline" icon="lucide:copy-plus" @click="choose('keep_both')">Keep both (save as a numbered copy)</UButton>
            <UButton block color="neutral" variant="ghost" icon="lucide:x" @click="choose('skip')">Skip this file</UButton>
          </div>
        </template>
        <template v-else-if="pending.kind === 'nomenclature_warning'">
          <h2 class="text-base font-semibold text-amber-500">File name does not follow the naming rule</h2>
          <p class="mt-2 text-sm text-[var(--dam-muted)]"><span class="font-medium text-[var(--dam-ink)]">{{ pending.fileName }}</span></p>
          <p v-for="error in pending.errors || []" :key="error" class="mt-1 text-xs text-amber-500">{{ error }}</p>
          <div v-if="pending.suggestedName" class="mt-3 rounded-lg border border-amber-500/30 bg-amber-500/5 p-2.5">
            <p class="text-[11px] font-semibold tracking-wide text-[var(--dam-muted)] uppercase">Suggested name</p>
            <p class="mt-1 break-all font-mono text-xs text-[var(--dam-ink)]">{{ pending.suggestedName }}</p>
          </div>
          <div class="mt-4 grid gap-2">
            <UButton v-if="pending.suggestedName" block icon="lucide:wand-sparkles" @click="choose('use_suggested')">Use suggested name</UButton>
            <UButton block color="neutral" variant="ghost" icon="lucide:x" @click="choose('skip')">Skip this file</UButton>
          </div>
        </template>
        <template v-else>
          <h2 class="text-base font-semibold text-[var(--dam-ink)]">This content already exists</h2>
          <p class="mt-2 text-sm text-[var(--dam-muted)]">
            <span class="font-medium text-[var(--dam-ink)]">{{ pending.fileName }}</span> is identical to
            <span class="font-medium text-[var(--dam-ink)]">{{ pending.existing.name }}</span>.
          </p>
          <p class="mt-1 truncate text-xs text-[var(--dam-muted)]" :title="pending.existing.path">{{ pending.existing.path }}</p>
          <div class="mt-4 grid gap-2">
            <UButton v-if="pending.existing.id" block color="neutral" variant="outline" icon="lucide:external-link" @click="openExisting">Open existing (skips this file)</UButton>
            <UButton block color="neutral" variant="outline" icon="lucide:upload" @click="choose('upload_anyway')">Upload anyway</UButton>
            <UButton block icon="lucide:x" @click="choose('skip')">Skip this file</UButton>
          </div>
        </template>
        <label v-if="pending.remaining > 0" class="mt-4 flex items-center gap-2 text-xs text-[var(--dam-muted)]">
          <input v-model="applyToAll" type="checkbox">
          Apply to the remaining {{ pending.remaining }} file(s) in this upload
        </label>
      </div>
    </div>
  </Teleport>
</template>
