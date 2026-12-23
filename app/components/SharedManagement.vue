<script setup lang="ts">
type InternalShare = { id: string; resourceType: string; resourceId: string; resourceName: string; targetType: string; recipient: string; role: string; expiresAt?: string | null; createdBy: string };
type ShareLink = { id: string; resourceType: string; resourceId: string; resourceName?: string; token: string; expiresAt: string; allowDownload: boolean; viewCount?: number; downloadCount?: number };
const props = defineProps<{ bucket: string }>();
const data = ref<{ incoming: InternalShare[]; outgoing: InternalShare[] }>({ incoming: [], outgoing: [] });
const links = ref<ShareLink[]>([]);
const loading = ref(true);
const toast = useDamToast();
const load = async () => {
  loading.value = true;
  try {
    const [shares, shareLinks] = await Promise.all([$fetch<typeof data.value>("/api/asset-shares"), $fetch<ShareLink[]>("/api/asset-share-links")]);
    data.value = shares; links.value = shareLinks;
  } catch (error: any) { toast.add({ title: error?.data?.message || "Could not load sharing details", color: "error" }); }
  finally { loading.value = false; }
};
const updateShare = async (share: InternalShare, event: Event) => {
  const target = event.target as HTMLInputElement | HTMLSelectElement;
  const body = target instanceof HTMLSelectElement ? { role: target.value } : { expiresAt: target.value ? new Date(target.value).toISOString() : null };
  try { await $fetch(`/api/asset-shares/${share.id}`, { method: "PATCH", body }); toast.add({ title: "Share updated", color: "success" }); await load(); }
  catch (error: any) { toast.add({ title: error?.data?.message || "Could not update share", color: "error" }); }
};
const revokeShare = async (share: InternalShare) => {
  if (!window.confirm(`Revoke ${share.recipient}'s access to ${share.resourceName}?`)) return;
  try { await $fetch(`/api/asset-shares/${share.id}`, { method: "DELETE" }); await load(); toast.add({ title: "Share revoked", color: "success" }); }
  catch (error: any) { toast.add({ title: error?.data?.message || "Could not revoke share", color: "error" }); }
};
const updateLink = async (link: ShareLink, field: "allowDownload" | "expiresAt", event: Event) => {
  const target = event.target as HTMLInputElement;
  if (field === "expiresAt" && !target.value) return;
  const body = field === "allowDownload" ? { allowDownload: target.checked } : { expiresAt: new Date(target.value).toISOString() };
  try { await $fetch(`/api/asset-share-links/${link.id}`, { method: "PATCH", body }); await load(); toast.add({ title: "Share link updated", color: "success" }); }
  catch (error: any) { toast.add({ title: error?.data?.message || "Could not update link", color: "error" }); }
};
const revokeLink = async (link: ShareLink) => {
  if (!window.confirm(`Revoke the public link to ${link.resourceName || "this asset"}?`)) return;
  try { await $fetch(`/api/asset-share-links/${link.id}`, { method: "DELETE" }); await load(); toast.add({ title: "Share link revoked", color: "success" }); }
  catch (error: any) { toast.add({ title: error?.data?.message || "Could not revoke link", color: "error" }); }
};
const expiryInput = (value?: string | null) => value ? new Date(new Date(value).getTime() - new Date(value).getTimezoneOffset() * 60000).toISOString().slice(0, 16) : "";
const copyLink = async (link: ShareLink) => { await navigator.clipboard.writeText(`${location.origin}/share/${link.token}`); toast.add({ title: "Share link copied", color: "success" }); };
onMounted(load);
</script>

<template>
  <AppMain title="Shared assets" description="Review incoming shares and manage the internal shares and public links you created." icon="lucide:share-2">
    <div v-if="loading" class="py-10 text-center text-sm text-[var(--dam-muted)]">Loading shares…</div>
    <template v-else>
      <section class="mb-5 rounded-2xl border border-[var(--dam-line)] bg-[var(--dam-panel)] p-4">
        <h2 class="mb-3 font-semibold">Shared with me</h2>
        <div v-if="!data.incoming.length" class="text-sm text-[var(--dam-muted)]">No assets have been shared with you.</div>
        <div v-for="share in data.incoming" :key="share.id" class="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--dam-line)] py-3 first:border-0">
          <div><p class="text-sm font-medium">{{ share.resourceName }}</p><p class="text-xs text-[var(--dam-muted)]">{{ share.resourceType }} · {{ share.role }} access</p></div>
          <NuxtLink v-if="share.resourceType === 'collection'" :to="`/${props.bucket}/collections?collection=${encodeURIComponent(share.resourceId)}`" class="text-xs text-primary-500">Open collection</NuxtLink>
          <NuxtLink v-else :to="`/${props.bucket}/file/${encodeURIComponent(share.resourceId)}`" class="text-xs text-primary-500">Open asset</NuxtLink>
        </div>
      </section>
      <section class="mb-5 rounded-2xl border border-[var(--dam-line)] bg-[var(--dam-panel)] p-4">
        <h2 class="mb-3 font-semibold">Outgoing internal shares</h2>
        <div v-if="!data.outgoing.length" class="text-sm text-[var(--dam-muted)]">No internal shares created.</div>
        <div v-for="share in data.outgoing" :key="share.id" class="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--dam-line)] py-3 first:border-0">
          <div><p class="text-sm font-medium">{{ share.resourceName }}</p><p class="text-xs text-[var(--dam-muted)]">{{ share.targetType }} · {{ share.recipient }}</p></div>
          <div class="flex flex-wrap items-center gap-2"><select :value="share.role" class="rounded-lg border border-[var(--dam-line)] bg-[var(--dam-bg)] px-2 py-1.5 text-xs" aria-label="Share permission" @change="updateShare(share, $event)"><option value="view">View</option><option value="edit">Edit</option></select><label class="flex items-center gap-1 text-xs">Expires <input :value="expiryInput(share.expiresAt)" type="datetime-local" class="rounded-md border border-[var(--dam-line)] bg-[var(--dam-bg)] px-2 py-1" @change="updateShare(share, $event)"></label><UButton size="xs" color="error" variant="outline" @click="revokeShare(share)">Revoke</UButton></div>
        </div>
      </section>
      <section class="rounded-2xl border border-[var(--dam-line)] bg-[var(--dam-panel)] p-4">
        <h2 class="mb-3 font-semibold">Outgoing public links</h2>
        <div v-if="!links.length" class="text-sm text-[var(--dam-muted)]">No active public links.</div>
        <div v-for="link in links" :key="link.id" class="border-t border-[var(--dam-line)] py-3 first:border-0">
          <div class="mb-2 flex flex-wrap items-center justify-between gap-2"><div><p class="text-sm font-medium">{{ link.resourceName || link.resourceType }}</p><p class="text-xs text-[var(--dam-muted)]">Views {{ link.viewCount || 0 }} · Downloads {{ link.downloadCount || 0 }}</p></div><div class="flex gap-2"><UButton size="xs" color="neutral" variant="outline" @click="copyLink(link)">Copy link</UButton><UButton size="xs" color="error" variant="outline" @click="revokeLink(link)">Revoke</UButton></div></div>
          <div class="flex flex-wrap items-center gap-4 text-xs"><label class="flex items-center gap-1.5"><input :checked="link.allowDownload" type="checkbox" @change="updateLink(link, 'allowDownload', $event)">Allow download</label><label class="flex items-center gap-2">Expires <input :value="expiryInput(link.expiresAt)" type="datetime-local" class="rounded-md border border-[var(--dam-line)] bg-[var(--dam-bg)] px-2 py-1" @change="updateLink(link, 'expiresAt', $event)"></label></div>
        </div>
      </section>
    </template>
  </AppMain>
</template>
