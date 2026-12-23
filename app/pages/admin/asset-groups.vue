<script setup lang="ts">
import { onMounted, ref } from "vue";
import { useDamToast as useToast } from "~/composables/useToast";

interface Member { id: string; name: string; email: string }
interface AssetGroup { id: string; name: string; description: string; members: Member[] }
const toast = useToast();
const groups = ref<AssetGroup[]>([]);
const users = ref<Member[]>([]);
const name = ref("");
const description = ref("");
const loading = ref(true);
const busy = ref(false);

const load = async () => {
  loading.value = true;
  try {
    const [groupRows, userRows] = await Promise.all([$fetch<AssetGroup[]>("/api/admin/asset-groups"), $fetch<any[]>("/api/admin/users")]);
    groups.value = groupRows;
    users.value = userRows.filter((user) => user.approvalStatus === "active" || user.approval_status === "active").map((user) => ({ id: user.id, name: user.name || user.email, email: user.email }));
  } catch (error: any) { toast.add({ title: error?.data?.message || "Could not load sharing groups", color: "error" }); }
  finally { loading.value = false; }
};
const create = async () => {
  if (!name.value.trim() || busy.value) return;
  busy.value = true;
  try { await $fetch("/api/admin/asset-groups", { method: "POST", body: { name: name.value, description: description.value } }); name.value = ""; description.value = ""; await load(); }
  catch (error: any) { toast.add({ title: error?.data?.message || "Could not create group", color: "error" }); }
  finally { busy.value = false; }
};
const addMember = async (group: AssetGroup, userId: string) => {
  if (!userId) return;
  try { await $fetch(`/api/admin/asset-groups/${group.id}/members`, { method: "POST", body: { userId } }); await load(); }
  catch (error: any) { toast.add({ title: error?.data?.message || "Could not add group member", color: "error" }); }
};
const removeMember = async (group: AssetGroup, member: Member) => {
  try { await $fetch(`/api/admin/asset-groups/${group.id}/members/${member.id}`, { method: "DELETE" }); await load(); }
  catch (error: any) { toast.add({ title: error?.data?.message || "Could not remove group member", color: "error" }); }
};
const removeGroup = async (group: AssetGroup) => {
  if (!window.confirm(`Delete sharing group “${group.name}”? Shares sent to this group will be revoked.`)) return;
  try { await $fetch(`/api/admin/asset-groups/${group.id}`, { method: "DELETE" }); await load(); }
  catch (error: any) { toast.add({ title: error?.data?.message || "Could not delete group", color: "error" }); }
};
onMounted(load);
</script>

<template>
  <AppMain title="Sharing groups" description="Create user groups and manage their membership for internal asset shares." icon="lucide:users-round">
    <form class="mb-5 grid gap-3 rounded-2xl border border-[var(--dam-line)] bg-[var(--dam-panel)] p-4 md:grid-cols-[1fr_2fr_auto]" @submit.prevent="create">
      <UInput v-model="name" required maxlength="120" placeholder="Group name" />
      <UInput v-model="description" maxlength="500" placeholder="Description (optional)" />
      <UButton type="submit" :loading="busy" icon="i-lucide-plus">Create group</UButton>
    </form>
    <div v-if="loading" class="py-12 text-center text-sm text-[var(--dam-muted)]">Loading sharing groups…</div>
    <div v-else-if="!groups.length" class="rounded-2xl border border-dashed border-[var(--dam-line)] p-10 text-center text-sm text-[var(--dam-muted)]">No sharing groups created.</div>
    <div v-else class="grid gap-4 lg:grid-cols-2">
      <section v-for="group in groups" :key="group.id" class="rounded-2xl border border-[var(--dam-line)] bg-[var(--dam-panel)] p-4">
        <div class="mb-3 flex items-start justify-between gap-3"><div><h2 class="font-semibold">{{ group.name }}</h2><p class="text-xs text-[var(--dam-muted)]">{{ group.description || 'No description' }}</p></div><UButton size="xs" color="error" variant="ghost" @click="removeGroup(group)">Delete</UButton></div>
        <div class="mb-3 flex gap-2"><select class="min-w-0 flex-1 rounded-lg border border-[var(--dam-line)] bg-[var(--dam-bg)] px-2 py-2 text-sm" @change="addMember(group, ($event.target as HTMLSelectElement).value); ($event.target as HTMLSelectElement).value = ''"><option value="">Add organization member…</option><option v-for="user in users.filter((item) => !group.members.some((member) => member.id === item.id))" :key="user.id" :value="user.id">{{ user.name }} · {{ user.email }}</option></select></div>
        <div v-if="group.members.length" class="divide-y divide-[var(--dam-line)]"> <div v-for="member in group.members" :key="member.id" class="flex items-center justify-between py-2 text-sm"><span>{{ member.name }} <span class="text-xs text-[var(--dam-muted)]">{{ member.email }}</span></span><UButton size="xs" color="error" variant="ghost" @click="removeMember(group, member)">Remove</UButton></div></div>
        <p v-else class="text-xs text-[var(--dam-muted)]">No members yet.</p>
      </section>
    </div>
  </AppMain>
</template>
