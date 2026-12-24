<script setup lang="ts">
import { computed } from "vue";
import { damModalUi } from "~/utils/damModal";
import { useMoveConfirm } from "~/composables/useMoveConfirm";

const { pending, answer } = useMoveConfirm();
const open = computed({
  get: () => !!pending.value,
  set: (value: boolean) => { if (!value) answer(false); },
});
const preview = computed(() => pending.value?.preview);
const shown = computed(() => (preview.value?.renames || []).slice(0, 5));
const more = computed(() => Math.max(0, (preview.value?.renamedCount || 0) - shown.value.length));
</script>

<template>
  <UModal
    v-model:open="open"
    :title="`Move “${pending?.file.name || 'item'}” to ${pending?.targetName || 'this folder'}?`"
    description="Check where it is going before it moves."
    :ui="damModalUi"
  >
    <template #body>
      <div v-if="preview" class="space-y-4 text-sm" data-testid="move-confirm">
        <div class="grid gap-1.5 rounded-xl border border-[var(--dam-line)] bg-[var(--dam-panel-raised)] p-3">
          <p><span class="text-[var(--dam-muted)]">From</span> <span class="font-semibold" data-testid="move-confirm-from">{{ preview.from }}</span></p>
          <p><span class="text-[var(--dam-muted)]">To</span> <span class="font-semibold" data-testid="move-confirm-to">{{ preview.to }}</span></p>
        </div>
        <div v-if="preview.renamedCount" data-testid="move-confirm-renames">
          <p class="mb-2 text-[var(--dam-muted)]">
            {{ preview.renamedCount === 1 ? "This file will be renamed" : `${preview.renamedCount} files will be renamed` }} to match the new data set:
          </p>
          <ul class="space-y-1.5">
            <li v-for="rename in shown" :key="rename.oldName" class="rounded-lg bg-[var(--dam-bg)] px-2.5 py-1.5 font-mono text-xs break-all">
              {{ rename.oldName }} <span class="text-[var(--dam-muted)]">→</span> <span class="font-semibold">{{ rename.newName }}</span>
            </li>
          </ul>
          <p v-if="more" class="mt-1.5 text-xs text-[var(--dam-muted)]">…and {{ more }} more</p>
        </div>
        <UAlert v-if="!preview.canMove || preview.warnings.length" :color="preview.canMove ? 'warning' : 'error'" variant="soft" :description="preview.warnings.join(' ')" />
      </div>
    </template>
    <template #footer>
      <UButton color="neutral" variant="outline" data-testid="move-confirm-cancel" @click="answer(false)">Cancel</UButton>
      <UButton color="primary" variant="solid" icon="lucide:folder-input" data-testid="move-confirm-ok" :disabled="!preview?.canMove" @click="answer(true)">Move</UButton>
    </template>
  </UModal>
</template>
