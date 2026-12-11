<script setup lang="ts">
definePageMeta({ layout: false });

const { data, refresh } = await useFetch<any>("/api/auth/org-request-status");
const { fetch: fetchSession } = useUserSession();
const isRejected = computed(() => data.value?.status === "rejected");

// Auto-refresh every 3 seconds to check if approved or rejected
let interval: any;
onMounted(() => {
  if (isRejected.value) return;
  interval = setInterval(async () => {
    await refresh();
    if (data.value?.status === "approved") {
      clearInterval(interval);
      // Refresh session and redirect to home
      await $fetch("/api/auth/refresh", { method: "POST" }).catch(() => {});
      await fetchSession().catch(() => {});
      navigateTo("/");
    } else if (data.value?.status === "rejected") {
      clearInterval(interval);
    }
  }, 3000);
});
onUnmounted(() => clearInterval(interval));

const handleBack = () => {
  navigateTo("/auth/complete-profile");
};
</script>

<template>
  <div class="min-h-screen bg-neutral-950 flex flex-col">
    <GuestTopbar />
    <div class="flex-1 flex items-center justify-center p-4">
    <div class="max-w-md w-full text-center space-y-6">
      <div class="flex items-center justify-start">
        <button
          type="button"
          @click="handleBack"
          class="inline-flex items-center gap-1.5 text-xs font-semibold text-neutral-400 hover:text-white border border-neutral-800 hover:border-neutral-700 bg-neutral-900/80 px-3 py-1.5 rounded-lg transition-colors cursor-pointer"
        >
          <Icon name="lucide:arrow-left" class="w-3.5 h-3.5" />
          Back
        </button>
      </div>

      <div
        class="w-20 h-20 rounded-2xl flex items-center justify-center mx-auto border"
        :class="isRejected ? 'bg-red-500/10 border-red-500/20' : 'bg-violet-500/10 border-violet-500/20'"
      >
        <Icon
          :name="isRejected ? 'lucide:x-circle' : 'lucide:clock'"
          class="w-10 h-10"
          :class="isRejected ? 'text-red-400' : 'text-violet-400'"
        />
      </div>

      <div>
        <h1 class="text-2xl font-bold text-white mb-2">
          {{ isRejected ? "Organization Request Rejected" : "Organization Request Submitted" }}
        </h1>
        <p class="text-neutral-400 text-sm leading-relaxed">
          <template v-if="isRejected">
            Your request to create
            <span v-if="data?.orgName" class="text-white font-semibold">"{{ data.orgName }}"</span>
            was rejected by the platform administrator.
          </template>
          <template v-else>
            Your request to create
            <span v-if="data?.orgName" class="text-white font-semibold">"{{ data.orgName }}"</span>
            has been submitted and is pending approval from the platform administrator.
          </template>
        </p>
      </div>

      <div class="bg-neutral-900 border border-neutral-800 rounded-2xl p-5 text-left space-y-3">
        <div class="flex items-center gap-3">
          <div class="w-8 h-8 rounded-lg bg-violet-500/20 flex items-center justify-center flex-shrink-0">
            <Icon name="lucide:building-2" class="w-4 h-4 text-violet-400" />
          </div>
          <div>
            <p class="text-xs text-neutral-500">Organization Name</p>
            <p class="text-sm text-white font-medium">{{ data?.orgName ?? '—' }}</p>
          </div>
        </div>
        <div class="flex items-center gap-3">
          <div class="w-8 h-8 rounded-lg bg-blue-500/20 flex items-center justify-center flex-shrink-0">
            <Icon :name="data?.orgType === 'gdrive' ? 'lucide:hard-drive' : 'lucide:database'" class="w-4 h-4 text-blue-400" />
          </div>
          <div>
            <p class="text-xs text-neutral-500">Storage Type</p>
            <p class="text-sm text-white font-medium">{{ data?.orgType === 'gdrive' ? 'Google Drive' : 'Platform Storage (S3)' }}</p>
          </div>
        </div>
        <div class="flex items-center gap-3">
          <div
            class="w-8 h-8 rounded-lg flex items-center justify-center flex-shrink-0"
            :class="isRejected ? 'bg-red-500/20' : 'bg-amber-500/20'"
          >
            <Icon
              :name="isRejected ? 'lucide:alert-circle' : 'lucide:loader'"
              class="w-4 h-4"
              :class="isRejected ? 'text-red-400' : 'text-amber-400 animate-spin'"
            />
          </div>
          <div>
            <p class="text-xs text-neutral-500">Status</p>
            <p class="text-sm font-medium" :class="isRejected ? 'text-red-400' : 'text-amber-400'">
              {{ isRejected ? "Rejected by Super Admin" : "Pending Super Admin approval" }}
            </p>
          </div>
        </div>
        <div v-if="isRejected && data?.reviewNote" class="pt-3 border-t border-neutral-800">
          <p class="text-xs text-neutral-500 mb-1">Reason</p>
          <p class="text-sm text-neutral-200">{{ data.reviewNote }}</p>
        </div>
      </div>

      <p v-if="!isRejected" class="text-xs text-neutral-600">This page updates automatically.</p>
    </div>
    </div>
  </div>
</template>
