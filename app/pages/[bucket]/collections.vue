<script setup lang="ts">
import { computed } from "vue";
import { useDamToast as useToast } from "~/composables/useToast";

type Collection = { id: string; name: string; companyId?: string | null; access?: string; itemCount?: number; items?: Array<{ id: string; name: string; path: string; size: number }> };
type Company = { id: string; name: string };
type ShareLink = { id: string; resourceType: string; resourceId: string; token: string; expiresAt: string; allowDownload: boolean; viewCount?: number; downloadCount?: number };
type AssetShare = { id: string; resourceType: string; resourceId: string; role: string; recipient: string; expiresAt?: string | null };
const route = useRoute();
const toast = useToast();
const collections = ref<Collection[]>([]);
const companies = ref<Company[]>([]);
const links = ref<ShareLink[]>([]);
const shares = ref<{ incoming: AssetShare[]; outgoing: AssetShare[] }>({ incoming: [], outgoing: [] });
const selected = ref<Collection | null>(null);
const available = ref<Array<{ id: string; name: string; path: string }>>([]);
const name = ref("");
const companyId = ref("");
const fileId = ref("");
const busy = ref(false);

const load = async () => {
  const [rows, companyRows, linkRows, shareRows] = await Promise.all([$fetch<Collection[]>("/api/collections"), $fetch<Company[]>("/api/collections/companies"), $fetch<ShareLink[]>("/api/asset-share-links"), $fetch<{ incoming: AssetShare[]; outgoing: AssetShare[] }>("/api/asset-shares")]);
  collections.value = rows; companies.value = companyRows; links.value = linkRows; shares.value = shareRows;
  if (!companyId.value && companyRows.length) companyId.value = companyRows[0]!.id;
  if (selected.value && rows.some((item) => item.id === selected.value?.id)) await open(selected.value.id);
  else if (rows.length) await open(rows[0]!.id);
  else { selected.value = null; available.value = []; }
};
const open = async (id: string) => {
  selected.value = await $fetch(`/api/collections/${encodeURIComponent(id)}`);
  if (selected.value.companyId) companyId.value = selected.value.companyId;
  available.value = await $fetch("/api/collections/available", { query: { bucket: route.params.bucket, companyId: selected.value.companyId || undefined } });
};
const create = async () => {
  if (!name.value.trim() || !companyId.value) return;
  busy.value = true;
  try {
    const created = await $fetch<Collection>("/api/collections", { method: "POST", body: { name: name.value, companyId: companyId.value, autoIncludeMatching: true } });
    name.value = ""; await load(); await open(created.id);
  } catch (error: any) { toast.add({ title: error?.data?.message || "Could not create collection", color: "error" }); }
  finally { busy.value = false; }
};
const rename = async () => {
  if (!selected.value || selected.value.access !== "owner") return;
  const next = window.prompt("Rename collection", selected.value.name)?.trim();
  if (!next || next === selected.value.name) return;
  try { await $fetch(`/api/collections/${selected.value.id}`, { method: "PUT", body: { name: next } }); await load(); }
  catch (error: any) { toast.add({ title: error?.data?.message || "Could not rename collection", color: "error" }); }
};
const removeCollection = async () => {
  if (!selected.value || selected.value.access !== "owner" || !window.confirm(`Delete collection "${selected.value.name}"? Files will remain in All assets.`)) return;
  await $fetch(`/api/collections/${selected.value.id}`, { method: "DELETE" }); selected.value = null; await load();
};
const addFile = async () => {
  if (!selected.value || !fileId.value) return;
  try { await $fetch(`/api/collections/${selected.value.id}/items`, { method: "POST", body: { fileId: fileId.value } }); fileId.value = ""; await open(selected.value.id); }
  catch (error: any) { toast.add({ title: error?.data?.message || "Could not add file", color: "error" }); }
};
const removeFile = async (id: string) => {
  if (!selected.value) return;
  try { await $fetch(`/api/collections/${selected.value.id}/items/${id}`, { method: "DELETE" }); await open(selected.value.id); }
  catch (error: any) { toast.add({ title: error?.data?.message || "Could not remove file", color: "error" }); }
};
const matchingFiles = computed(() => {
  const inCollection = new Set(selected.value?.items?.map((item) => item.id) || []);
  const needle = selected.value?.name.trim().toLowerCase() || "";
  return available.value.filter((item) => !inCollection.has(item.id) && item.name.toLowerCase().includes(needle));
});
const addAllMatching = async () => {
  if (!selected.value || !matchingFiles.value.length) return;
  try { await $fetch(`/api/collections/${selected.value.id}/items`, { method: "POST", body: { fileIds: matchingFiles.value.map((item) => item.id) } }); await open(selected.value.id); }
  catch (error: any) { toast.add({ title: error?.data?.message || "Could not add matching files", color: "error" }); }
};
const shareCollection = async () => {
  if (!selected.value || selected.value.access !== "owner") return;
  const email = window.prompt("Share with an existing organization account (email)")?.trim();
  if (!email) return;
  const role = window.confirm("Give edit access? Choose Cancel for view-only.") ? "edit" : "view";
  try { await $fetch("/api/asset-shares", { method: "POST", body: { resourceType: "collection", resourceId: selected.value.id, emails: [email], role } }); toast.add({ title: "Collection shared", color: "success" }); }
  catch (error: any) { toast.add({ title: error?.data?.message || "Could not share collection", color: "error" }); }
};
const createExternalLink = async () => {
  if (!selected.value || selected.value.access !== "owner") return;
  const password = window.prompt("Optional share password (leave blank for no password)") || "";
  try {
    const link = await $fetch<{ url: string; expiresAt: string }>("/api/asset-share-links", { method: "POST", body: { resourceType: "collection", resourceId: selected.value.id, password: password || undefined, allowDownload: true } });
    await navigator.clipboard.writeText(link.url);
    links.value = await $fetch<ShareLink[]>("/api/asset-share-links");
    toast.add({ title: "Share link copied", description: `Expires ${new Date(link.expiresAt).toLocaleString()}`, color: "success" });
  } catch (error: any) { toast.add({ title: error?.data?.message || "Could not create link", color: "error" }); }
};
const revokeLink = async (id: string) => {
  try { await $fetch(`/api/asset-share-links/${id}`, { method: "DELETE" }); links.value = links.value.filter((link) => link.id !== id); toast.add({ title: "Share link revoked", color: "success" }); }
  catch (error: any) { toast.add({ title: error?.data?.message || "Could not revoke share link", color: "error" }); }
};
const revokeShare = async (id: string) => {
  try { await $fetch(`/api/asset-shares/${id}`, { method: "DELETE" }); shares.value.outgoing = shares.value.outgoing.filter((share) => share.id !== id); toast.add({ title: "Collection access revoked", color: "success" }); }
  catch (error: any) { toast.add({ title: error?.data?.message || "Could not revoke collection access", color: "error" }); }
};
onMounted(() => { load().catch((error: any) => toast.add({ title: error?.data?.message || "Could not load collections", color: "error" })); });
</script>

<template>
  <AppMain title="Collections" description="Group and manage company assets, share a collection, or publish a time-limited link.">
    <div class="grid gap-4 lg:grid-cols-[300px_1fr]">
      <section class="space-y-3 rounded-2xl border border-[var(--dam-line)] bg-[var(--dam-panel)] p-4">
        <form class="space-y-2" @submit.prevent="create">
          <USelectMenu v-model="companyId" :items="companies.map((item) => ({ label: item.name, value: item.id }))" value-key="value" placeholder="Company" class="w-full" />
          <div class="flex gap-2"><UInput v-model="name" placeholder="New collection name" class="min-w-0 flex-1" /><UButton type="submit" :loading="busy" :disabled="!companyId" icon="i-lucide-plus">Create</UButton></div>
          <p class="text-xs text-[var(--dam-muted)]">Matching files in the chosen company are added automatically.</p>
        </form>
        <button v-for="item in collections" :key="item.id" class="flex w-full items-center justify-between rounded-xl border px-3 py-2 text-left text-sm" :class="selected?.id === item.id ? 'border-primary-500 bg-primary-500/10' : 'border-[var(--dam-line)]'" @click="open(item.id)"><span>{{ item.name }} <span v-if="item.access !== 'owner'" class="text-xs text-primary-500">Shared</span></span><span class="text-xs text-[var(--dam-muted)]">{{ item.itemCount ?? item.items?.length ?? 0 }}</span></button>
        <p v-if="!collections.length" class="py-5 text-center text-sm text-[var(--dam-muted)]">No collections yet.</p>
      </section>
      <section class="rounded-2xl border border-[var(--dam-line)] bg-[var(--dam-panel)] p-4">
        <template v-if="selected">
          <div class="mb-4 flex flex-wrap items-center justify-between gap-2"><div><h2 class="text-lg font-semibold">{{ selected.name }}</h2><p class="text-xs text-[var(--dam-muted)]">{{ companies.find((company) => company.id === selected?.companyId)?.name || 'Company scope unavailable' }} · {{ selected.access }}</p></div><div class="flex flex-wrap gap-2"><UButton v-if="selected.access === 'owner'" color="neutral" variant="outline" icon="i-lucide-share-2" @click="shareCollection">Share</UButton><UButton v-if="selected.access === 'owner'" color="neutral" variant="outline" icon="i-lucide-link" @click="createExternalLink">Create link</UButton><UButton v-if="selected.access === 'owner'" color="neutral" variant="outline" @click="rename">Rename</UButton><UButton v-if="selected.access === 'owner'" color="error" variant="outline" @click="removeCollection">Delete</UButton></div></div>
          <div v-if="matchingFiles.length" class="mb-4 rounded-xl border border-primary-500/30 bg-primary-500/5 p-3"><div class="mb-2 flex items-center justify-between text-sm"><strong>Matching company files ({{ matchingFiles.length }})</strong><UButton size="xs" @click="addAllMatching">Add all matching</UButton></div><div v-for="item in matchingFiles.slice(0, 6)" :key="item.id" class="text-xs text-[var(--dam-muted)]">{{ item.name }}</div></div>
          <form v-if="selected.access === 'owner' || selected.access === 'edit'" class="mb-4 flex gap-2" @submit.prevent="addFile"><USelectMenu v-model="fileId" :items="available.filter(item => !selected?.items?.some(existing => existing.id === item.id)).map((item) => ({ label: `${item.name} · ${item.path}`, value: item.id }))" value-key="value" placeholder="Select a file" class="min-w-0 flex-1" /><UButton type="submit" :disabled="!fileId" icon="i-lucide-plus">Add file</UButton></form>
          <section v-if="selected.access === 'owner' && links.some((link) => link.resourceType === 'collection' && link.resourceId === selected?.id)" class="mb-4 rounded-xl border border-[var(--dam-line)] p-3"><h3 class="mb-2 text-xs font-bold uppercase tracking-wider">Outgoing links</h3><div v-for="link in links.filter((item) => item.resourceType === 'collection' && item.resourceId === selected?.id)" :key="link.id" class="flex items-center justify-between gap-2 py-2 text-xs"><a :href="`/share/${link.token}`" target="_blank" class="truncate text-primary-500">/share/{{ link.token }}</a><span class="text-[var(--dam-muted)]">Views {{ link.viewCount || 0 }} · Downloads {{ link.downloadCount || 0 }} · Expires {{ new Date(link.expiresAt).toLocaleDateString() }}</span><UButton size="xs" color="error" variant="ghost" @click="revokeLink(link.id)">Revoke</UButton></div></section>
          <section v-if="selected.access === 'owner' && shares.outgoing.some((share) => share.resourceType === 'collection' && share.resourceId === selected?.id)" class="mb-4 rounded-xl border border-[var(--dam-line)] p-3"><h3 class="mb-2 text-xs font-bold uppercase tracking-wider">Shared with</h3><div v-for="share in shares.outgoing.filter((item) => item.resourceType === 'collection' && item.resourceId === selected?.id)" :key="share.id" class="flex items-center justify-between gap-2 py-2 text-xs"><span>{{ share.recipient }} · {{ share.role }}</span><span v-if="share.expiresAt" class="text-[var(--dam-muted)]">Expires {{ new Date(share.expiresAt).toLocaleDateString() }}</span><UButton size="xs" color="error" variant="ghost" @click="revokeShare(share.id)">Revoke</UButton></div></section>
          <div v-for="item in selected.items || []" :key="item.id" class="flex items-center justify-between border-t border-[var(--dam-line)] py-3 text-sm"><NuxtLink :to="`/${route.params.bucket}/file/${encodeURIComponent(item.id)}`" class="min-w-0 truncate hover:text-primary-500">{{ item.name }} <span class="text-xs text-[var(--dam-muted)]">{{ item.path }}</span></NuxtLink><UButton v-if="selected.access === 'owner' || selected.access === 'edit'" color="error" variant="ghost" size="xs" @click="removeFile(item.id)">Remove</UButton></div>
          <p v-if="!selected.items?.length" class="py-8 text-center text-sm text-[var(--dam-muted)]">This collection is empty.</p>
        </template>
        <p v-else class="py-10 text-center text-sm text-[var(--dam-muted)]">Create or select a collection.</p>
      </section>
    </div>
  </AppMain>
</template>
