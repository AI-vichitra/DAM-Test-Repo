<script setup lang="ts">
/**
 * Deleting a structure level (GitHub-style). With no files inside it is one
 * confirmation. With files: a warning with what is inside and safer options,
 * then the admin types the name and enters a code sent to their email.
 * Files go to Trash; the level can be restored from Recently deleted.
 */
import { computed, onBeforeUnmount, ref, watch } from "vue";

type TargetNode = { id: string; nodeType: string; name: string; status: string; folderId: string | null };
type Preview = {
  node: TargetNode;
  path: string;
  confirmPhrase: string;
  counts: { files: number; folders: number; bytes: number; companies: number; projects: number; datasets: number; shareLinks: number; collections: number };
  byDataset: Array<{ name: string; files: number }>;
  requiresVerification: boolean;
  email: string;
  retentionDays: number;
  driveOnly: boolean;
};
type Challenge = { challengeId: string; expiresAt: string; sentTo: string; delivery: "email" | "dev_console"; resendAfter: number };

const props = defineProps<{ node: TargetNode | null }>();
const emit = defineEmits<{ close: []; deleted: [result: { counts: Preview["counts"]; restorableUntil: string | null }, node: TargetNode]; deactivate: [node: TargetNode] }>();

const TYPE_LABEL: Record<string, string> = { vertical: "vertical", company: "company", project: "project", dataset: "data set" };
const typeLabel = computed(() => TYPE_LABEL[props.node?.nodeType || ""] || "item");

const preview = ref<Preview | null>(null);
const loading = ref(false);
const error = ref("");
const step = ref<"review" | "confirm">("review");
const confirmText = ref("");
const challenge = ref<Challenge | null>(null);
const code = ref("");
const sending = ref(false);
const deleting = ref(false);
const resendIn = ref(0);
let timer: ReturnType<typeof setInterval> | null = null;

const stopTimer = () => { if (timer) clearInterval(timer); timer = null; };
const startTimer = (seconds: number) => {
  stopTimer();
  resendIn.value = seconds;
  timer = setInterval(() => {
    resendIn.value = Math.max(0, resendIn.value - 1);
    if (!resendIn.value) stopTimer();
  }, 1000);
};
onBeforeUnmount(stopTimer);

const messageOf = (err: any, fallback: string) => err?.data?.message || err?.data?.statusMessage || err?.message || fallback;

watch(() => props.node?.id, async (id) => {
  preview.value = null;
  error.value = "";
  step.value = "review";
  confirmText.value = "";
  challenge.value = null;
  code.value = "";
  stopTimer();
  resendIn.value = 0;
  if (!id) return;
  loading.value = true;
  try {
    preview.value = await $fetch<Preview>(`/api/admin/hierarchy/${encodeURIComponent(id)}/delete-preview`);
  } catch (err: any) {
    error.value = messageOf(err, "Could not check what this would delete.");
  } finally {
    loading.value = false;
  }
}, { immediate: true });

const formatBytes = (bytes: number) => {
  if (!bytes) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const index = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  return `${(bytes / 1024 ** index).toFixed(index ? 1 : 0)} ${units[index]}`;
};
const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

const alsoRemoved = computed(() => {
  const c = preview.value?.counts;
  if (!c) return "";
  const parts = [
    c.companies ? plural(c.companies, "company", "companies") : "",
    c.projects ? plural(c.projects, "project") : "",
    c.datasets ? plural(c.datasets, "data set") : "",
    c.folders ? plural(c.folders, "folder") : "",
  ].filter(Boolean);
  return parts.join(", ");
});
const nameMatches = computed(() => !!preview.value && confirmText.value.trim() === preview.value.confirmPhrase);
const codeReady = computed(() => /^\d{6}$/.test(code.value.trim()));
const canDelete = computed(() => {
  if (!preview.value || deleting.value) return false;
  if (!preview.value.requiresVerification) return true;
  return nameMatches.value && !!challenge.value && codeReady.value;
});

const close = () => {
  if (deleting.value) return;
  emit("close");
};

const sendCode = async () => {
  if (!props.node || !nameMatches.value || sending.value || resendIn.value) return;
  sending.value = true;
  error.value = "";
  try {
    challenge.value = await $fetch<Challenge>(`/api/admin/hierarchy/${encodeURIComponent(props.node.id)}/delete-challenge`, {
      method: "POST",
      body: { confirmName: confirmText.value.trim() },
    });
    code.value = "";
    startTimer(challenge.value.resendAfter || 60);
  } catch (err: any) {
    error.value = messageOf(err, "Could not send the code.");
    const retryAfter = Number(err?.data?.data?.retryAfter);
    if (retryAfter > 0) startTimer(retryAfter);
  } finally {
    sending.value = false;
  }
};

const confirmDelete = async () => {
  if (!props.node || !preview.value || !canDelete.value) return;
  deleting.value = true;
  error.value = "";
  try {
    const result = await $fetch<{ counts: Preview["counts"]; restorableUntil: string | null }>(`/api/admin/hierarchy/${encodeURIComponent(props.node.id)}`, {
      method: "DELETE",
      body: preview.value.requiresVerification
        ? { confirmName: confirmText.value.trim(), challengeId: challenge.value?.challengeId, code: code.value.trim() }
        : {},
    });
    emit("deleted", result, props.node);
  } catch (err: any) {
    error.value = messageOf(err, "Could not delete this item.");
    if (err?.data?.data?.status === "code_invalid" && /new code/i.test(error.value)) challenge.value = null;
  } finally {
    deleting.value = false;
  }
};
</script>

<template>
  <Teleport to="body">
    <div v-if="node" class="fixed inset-0 z-[1000] flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true" aria-labelledby="structure-delete-title" data-testid="structure-delete-dialog" @click.self="close">
      <div class="flex max-h-[90vh] w-full max-w-lg flex-col rounded-2xl border border-[var(--dam-line)] bg-[var(--dam-panel-solid)] text-[var(--dam-ink)] shadow-xl">
        <div class="flex items-start justify-between gap-3 border-b border-[var(--dam-line)] px-5 py-4">
          <div class="flex min-w-0 items-start gap-3">
            <span class="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-red-500/10 text-red-500"><Icon name="lucide:trash-2" class="size-4" /></span>
            <div class="min-w-0">
              <h2 id="structure-delete-title" class="text-base font-semibold">Delete {{ typeLabel }} “{{ node.name }}”</h2>
              <p v-if="preview" class="truncate text-xs text-[var(--dam-muted)]">{{ preview.path }}</p>
            </div>
          </div>
          <button class="rounded-md p-1 text-[var(--dam-muted)] hover:bg-[var(--dam-bg)]" aria-label="Close" :disabled="deleting" @click="close"><Icon name="lucide:x" class="size-4" /></button>
        </div>

        <div class="space-y-4 overflow-y-auto px-5 py-4 text-sm">
          <div v-if="loading" class="py-6 text-center text-[var(--dam-muted)]">Checking what is inside…</div>

          <template v-else-if="preview">
            <!-- Nothing inside: one confirmation -->
            <template v-if="!preview.requiresVerification">
              <p>
                No files are stored in {{ node.name }}.
                <span v-if="alsoRemoved">Its {{ alsoRemoved }} will be removed with it.</span>
              </p>
              <p v-if="preview.driveOnly" class="text-xs text-[var(--dam-muted)]">Only the link is removed: nothing is deleted in Google Drive.</p>
            </template>

            <!-- Files inside: warning, then name + code -->
            <template v-else>
              <div class="space-y-2 rounded-xl border border-red-500/30 bg-red-500/5 px-4 py-3" data-testid="structure-delete-warning">
                <p class="font-semibold text-red-500">
                  {{ node.name }} still holds {{ plural(preview.counts.files, "file") }} ({{ formatBytes(preview.counts.bytes) }}).
                </p>
                <ul v-if="preview.byDataset.length" class="space-y-0.5 text-xs">
                  <li v-for="row in preview.byDataset" :key="row.name" class="flex justify-between gap-3"><span class="truncate">{{ row.name }}</span><span class="text-[var(--dam-muted)]">{{ plural(row.files, "file") }}</span></li>
                </ul>
                <p v-if="alsoRemoved" class="text-xs">Also removed: {{ alsoRemoved }}.</p>
                <p v-if="preview.counts.shareLinks || preview.counts.collections" class="text-xs">
                  <span v-if="preview.counts.shareLinks">{{ plural(preview.counts.shareLinks, "share link") }} will stop working.</span>
                  <span v-if="preview.counts.collections"> Files are used in {{ plural(preview.counts.collections, "collection") }}.</span>
                </p>
              </div>

              <div class="flex flex-wrap items-center gap-2 text-xs">
                <span class="text-[var(--dam-muted)]">Safer options:</span>
                <UButton v-if="node.status === 'active'" size="xs" color="neutral" variant="outline" icon="lucide:pause-circle" label="Deactivate instead" data-testid="structure-delete-deactivate" @click="emit('deactivate', node)" />
                <UButton v-if="node.folderId" size="xs" color="neutral" variant="outline" icon="lucide:folder-open" label="Open folder to move files" :to="`/org/${encodeURIComponent(node.folderId)}`" @click="emit('close')" />
              </div>

              <UButton v-if="step === 'review'" block color="error" variant="outline" label="I understand, continue to delete" data-testid="structure-delete-continue" @click="step = 'confirm'" />

              <template v-else>
                <label class="block text-xs font-medium">
                  <span class="mb-1 block">To confirm, type <code class="rounded bg-[var(--dam-bg)] px-1 py-0.5 font-semibold">{{ preview.confirmPhrase }}</code></span>
                  <input v-model="confirmText" type="text" autocomplete="off" spellcheck="false" class="w-full rounded-lg border border-[var(--dam-line)] bg-[var(--dam-panel)] px-3 py-2 text-sm" data-testid="structure-delete-name" />
                </label>

                <div class="space-y-2">
                  <UButton
                    size="sm"
                    color="neutral"
                    variant="outline"
                    icon="lucide:mail"
                    :loading="sending"
                    :disabled="!nameMatches || resendIn > 0"
                    :label="challenge ? (resendIn ? `Resend code in ${resendIn} s` : 'Resend code') : `Send code to ${preview.email}`"
                    data-testid="structure-delete-send-code"
                    @click="sendCode"
                  />
                  <template v-if="challenge">
                    <p class="text-xs text-[var(--dam-muted)]" data-testid="structure-delete-code-sent">
                      <template v-if="challenge.delivery === 'dev_console'">Email isn't set up here, so the code was written to the server console (development only).</template>
                      <template v-else>Code sent to {{ challenge.sentTo }}. It expires in 10 minutes.</template>
                    </p>
                    <label class="block text-xs font-medium">
                      <span class="mb-1 block">6-digit code</span>
                      <input v-model="code" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="••••••" class="w-40 rounded-lg border border-[var(--dam-line)] bg-[var(--dam-panel)] px-3 py-2 text-center font-mono text-base tracking-[0.4em]" data-testid="structure-delete-code" @keyup.enter="confirmDelete" />
                    </label>
                  </template>
                </div>
              </template>
            </template>

            <p class="text-xs text-[var(--dam-muted)]">
              <template v-if="preview.counts.files">Files move to Trash. </template>
              The whole {{ typeLabel }} can be restored from <strong>Recently deleted</strong><template v-if="preview.retentionDays > 0"> for {{ preview.retentionDays }} days</template>.
            </p>
          </template>

          <p v-if="error" class="rounded-lg border border-red-500/30 bg-red-500/5 px-3 py-2 text-xs text-red-500" role="alert" data-testid="structure-delete-error">{{ error }}</p>
        </div>

        <div class="flex justify-end gap-2 border-t border-[var(--dam-line)] px-5 py-3">
          <UButton color="neutral" variant="outline" label="Cancel" :disabled="deleting" @click="close" />
          <UButton
            v-if="preview && (!preview.requiresVerification || step === 'confirm')"
            color="error"
            icon="lucide:trash-2"
            class="bg-red-600 text-white hover:bg-red-700 disabled:opacity-50"
            :loading="deleting"
            :disabled="!canDelete"
            :label="`Delete ${node.name}`"
            data-testid="structure-delete-submit"
            @click="confirmDelete"
          />
        </div>
      </div>
    </div>
  </Teleport>
</template>
