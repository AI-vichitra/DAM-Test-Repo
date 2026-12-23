<script setup lang="ts">
import { useDamToast as useToast } from "~/composables/useToast";
const props = defineProps<{ file: IFile }>();
const emit = defineEmits<{ close: [] }>();
type Group = { id: string; name: string; description: string };
const groups = ref<Group[]>([]);
const emails = ref("");
const selectedGroups = ref<string[]>([]);
const role = ref("view");
const expiresAt = ref("");
const linkPassword = ref("");
const allowDownload = ref(true);
const busy = ref(false);
const resourceType = computed(() => props.file.type === "folder" ? "folder" : "file");
onMounted(async () => { try { groups.value = await $fetch<Group[]>("/api/asset-groups"); } catch { groups.value = []; } });
const shareInternally = async () => {
  const recipients = emails.value.split(/[;,\n]/).map((item) => item.trim()).filter(Boolean);
  if (!recipients.length && !selectedGroups.value.length) return;
  busy.value = true;
  try {
    await $fetch("/api/asset-shares", { method: "POST", body: { resourceType: resourceType.value, resourceId: props.file.id, emails: recipients, groupIds: selectedGroups.value, role: role.value, expiresAt: expiresAt.value || null } });
    useToast().add({ title: "Asset shared", color: "success" });
    emit("close");
  } catch (error: any) { useToast().add({ title: error?.data?.message || "Could not share asset", color: "error" }); }
  finally { busy.value = false; }
};
const createLink = async () => {
  busy.value = true;
  try {
    const result = await $fetch<{ url: string; expiresAt: string }>("/api/asset-share-links", { method: "POST", body: { resourceType: resourceType.value, resourceId: props.file.id, password: linkPassword.value || undefined, allowDownload: allowDownload.value, expiresAt: expiresAt.value || undefined } });
    await navigator.clipboard.writeText(result.url);
    useToast().add({ title: "Share link copied", description: `Expires ${new Date(result.expiresAt).toLocaleString()}`, color: "success" });
    emit("close");
  } catch (error: any) { useToast().add({ title: error?.data?.message || "Could not create share link", color: "error" }); }
  finally { busy.value = false; }
};
</script>

<template>
  <UModal :open="true" title="Share asset" :description="`Share ${file.name} with organization users, groups, or by link.`" @close="emit('close')">
    <template #body>
      <div class="space-y-4">
        <label class="block text-xs font-semibold">People (emails, comma or line separated)<UTextarea v-model="emails" class="mt-1 w-full" :rows="2" placeholder="person@agency.com" /></label>
        <fieldset v-if="groups.length" class="space-y-1"><legend class="mb-1 text-xs font-semibold">Groups</legend><label v-for="group in groups" :key="group.id" class="flex items-center gap-2 text-sm"><input v-model="selectedGroups" type="checkbox" :value="group.id">{{ group.name }}</label></fieldset>
        <div class="grid gap-3 sm:grid-cols-2"><label class="text-xs font-semibold">Permission<select v-model="role" class="mt-1 w-full rounded-lg border border-[var(--dam-line)] bg-[var(--dam-bg)] px-2 py-2 text-sm"><option value="view">View</option><option value="edit">Edit</option></select></label><label class="text-xs font-semibold">Expires (optional)<input v-model="expiresAt" type="datetime-local" class="mt-1 w-full rounded-lg border border-[var(--dam-line)] bg-[var(--dam-bg)] px-2 py-2 text-sm"></label></div>
        <UButton :loading="busy" icon="i-lucide-share-2" @click="shareInternally">Share internally</UButton>
        <div class="border-t border-[var(--dam-line)] pt-3"><label class="flex items-center gap-2 text-xs"><input v-model="allowDownload" type="checkbox">Allow downloads from public link</label><UInput v-model="linkPassword" class="mt-2" type="password" minlength="8" placeholder="Optional link password (8+ characters)" /><UButton class="mt-2" color="neutral" variant="outline" icon="i-lucide-link" :loading="busy" @click="createLink">Create public link</UButton></div>
      </div>
    </template>
    <template #footer><UButton color="neutral" variant="ghost" @click="emit('close')">Close</UButton></template>
  </UModal>
</template>
