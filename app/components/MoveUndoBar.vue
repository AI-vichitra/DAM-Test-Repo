<script setup lang="ts">
import { useMoveConfirm } from "~/composables/useMoveConfirm";

const { lastMove, undoing, undo, dismissUndo } = useMoveConfirm();
</script>

<template>
  <div
    v-if="lastMove"
    class="fixed bottom-6 left-1/2 z-[120] flex max-w-[calc(100vw-2rem)] -translate-x-1/2 items-center gap-3 rounded-xl border border-[var(--dam-line-strong)] bg-[var(--dam-panel-solid)] px-4 py-3 text-sm text-[var(--dam-ink)] shadow-2xl"
    data-testid="move-undo-bar"
    role="status"
  >
    <UIcon :name="lastMove.error ? 'lucide:circle-alert' : 'lucide:folder-input'" class="size-4 shrink-0 text-[var(--dam-muted)]" />
    <span v-if="lastMove.error" class="min-w-0">{{ lastMove.error }}</span>
    <span v-else class="min-w-0 truncate">
      Moved <span class="font-semibold">{{ lastMove.name }}</span> to {{ lastMove.targetName }}<template v-if="lastMove.renamed"> · {{ lastMove.renamed === 1 ? "renamed" : `${lastMove.renamed} renamed` }}</template>
    </span>
    <UButton v-if="lastMove.token" size="xs" color="primary" variant="soft" :loading="undoing" data-testid="move-undo" @click="undo">Undo</UButton>
    <UButton size="xs" color="neutral" variant="ghost" icon="lucide:x" aria-label="Close" @click="dismissUndo" />
  </div>
</template>
