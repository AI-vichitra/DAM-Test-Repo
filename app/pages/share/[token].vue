<script setup lang="ts">
definePageMeta({ layout: "guest" });
const route = useRoute();
const password = ref("");
const data = ref<any>(null);
const error = ref("");
const load = async () => {
  error.value = "";
  try { data.value = await $fetch(`/api/public-shares/${encodeURIComponent(String(route.params.token))}`, { query: password.value ? { password: password.value } : {} }); }
  catch (e: any) { data.value = null; error.value = e?.data?.message || "This share link is unavailable."; }
};
onMounted(load);
</script>

<template>
  <main class="mx-auto min-h-screen max-w-3xl px-5 py-14 text-[var(--dam-ink)]">
    <section class="rounded-2xl border border-[var(--dam-line)] bg-[var(--dam-panel)] p-6 shadow-xl">
      <p class="text-xs font-bold uppercase tracking-widest text-primary-500">Digital Asset Management</p>
      <h1 class="mt-2 text-2xl font-bold">Shared {{ data?.resourceType || 'asset' }}</h1>
      <form v-if="!data && error.includes('password')" class="mt-5 flex gap-2" @submit.prevent="load"><UInput v-model="password" type="password" placeholder="Share password" class="flex-1" /><UButton type="submit">Open</UButton></form>
      <p v-else-if="error" class="mt-5 rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-500">{{ error }}</p>
      <template v-if="data">
        <h2 class="mt-5 text-xl font-semibold">{{ data.resource.name }}</h2>
        <p class="mt-1 text-sm text-[var(--dam-muted)]">Link expires {{ new Date(data.expiresAt).toLocaleString() }}</p>
        <a v-if="data.resourceType === 'file' && data.allowDownload" class="mt-5 inline-flex rounded-xl bg-primary-600 px-4 py-2 text-sm font-semibold text-white" :href="`/api/public-shares/${route.params.token}/download/${data.resource.id}${password ? `?password=${encodeURIComponent(password)}` : ''}`">Download file</a>
        <div v-if="data.resourceType === 'collection' || data.resourceType === 'folder'" class="mt-5 divide-y divide-[var(--dam-line)]">
          <div v-for="file in data.items" :key="file.id" class="flex items-center justify-between gap-3 py-3 text-sm"><span>{{ file.name }}</span><a v-if="file.downloadUrl" :href="file.downloadUrl" class="rounded-lg border border-[var(--dam-line)] px-3 py-1.5">Download</a></div>
          <p v-if="!data.items.length" class="py-8 text-center text-sm text-[var(--dam-muted)]">This shared collection is empty.</p>
        </div>
      </template>
    </section>
  </main>
</template>
