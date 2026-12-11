<script setup lang="ts">
import { computed, ref } from "vue";
import { parsePublicBooleanFlag } from "~~/shared/utils/public-feature-flags";

const { auth } = useAppConfig();
const runtimeConfig = useRuntimeConfig();
const { loggedIn, user, clear } = useUserSession();
const avatarError = ref(false);

const enableGDriveStorage = computed(() =>
  parsePublicBooleanFlag(runtimeConfig.public.enableGDriveStorage),
);

const approvalStatus = computed(() => (user.value as any)?.approvalStatus as string | undefined);
const organizationId = computed(() => (user.value as any)?.organizationId as string | null | undefined);
const organizationStatus = computed(() => (user.value as any)?.organizationStatus as string | undefined);

const primaryAction = computed(() => {
  if (organizationStatus.value === "suspended") {
    return { label: "Organization Suspended Details", to: "/auth/suspended", icon: "lucide:alert-circle" };
  }
  if (approvalStatus.value === "pending_org") {
    return { label: "View Organization Request", to: "/auth/org-pending", icon: "lucide:clock" };
  }
  if (approvalStatus.value === "pending") {
    return { label: "View Approval Status", to: "/auth/pending", icon: "lucide:hourglass" };
  }
  if (approvalStatus.value === "active" && organizationId.value) {
    return { label: "Enter Workspace", to: "/", icon: "lucide:arrow-right" };
  }
  return { label: "Continue to Organization Setup", to: "/auth/complete-profile", icon: "lucide:building-2" };
});

const userInitials = computed(() => {
  const name = ((user.value as any)?.name || (user.value as any)?.email || "U").trim();
  const parts = name.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return name.slice(0, 2).toUpperCase();
});

const handleSignOut = async () => {
  await clear();
};

defineProps<{
  title?: string;
  description?: string;
}>();
</script>

<template>
  <div class="w-full max-w-md mx-auto">
    <div class="relative overflow-hidden rounded-2xl border border-white/10 bg-[#0d0d12]/90 p-8 shadow-[0_24px_60px_rgba(0,0,0,0.8)] backdrop-blur-xl">
      <!-- Glow ambient behind card header -->
      <div class="pointer-events-none absolute -top-20 -left-20 size-48 rounded-full bg-indigo-500/15 blur-3xl" />
      <div class="pointer-events-none absolute -bottom-20 -right-20 size-48 rounded-full bg-violet-600/15 blur-3xl" />

      <div class="relative z-10 flex flex-col gap-6">
        <!-- Header -->
        <div class="text-left">
          <div class="inline-flex items-center gap-2 rounded-full border border-indigo-500/20 bg-indigo-500/10 px-3 py-1 text-xs font-medium text-indigo-300 mb-3">
            <span class="size-1.5 rounded-full bg-indigo-400 animate-pulse" />
            Workspace Access
          </div>
          <h3 class="text-2xl font-bold tracking-tight text-white">
            {{ title || "Sign In to DAM" }}
          </h3>
          <p class="mt-1 text-sm text-zinc-400">
            {{ description || "Access your digital asset library and collaborative tools." }}
          </p>
        </div>

        <div v-if="loggedIn && user" class="flex flex-col gap-4">
          <!-- Connected Account Summary -->
          <div class="flex items-center gap-3.5 rounded-xl border border-zinc-800 bg-zinc-900/80 p-3.5">
            <img
              v-if="(user as any).avatar && !avatarError"
              :src="(user as any).avatar"
              :alt="(user as any).name || 'Profile'"
              referrerpolicy="no-referrer"
              class="size-11 rounded-full object-cover border border-white/15 shrink-0"
              @error="avatarError = true"
            />
            <span
              v-else
              class="size-11 rounded-full bg-gradient-to-br from-indigo-500 to-purple-600 flex items-center justify-center text-sm font-bold text-white shrink-0"
            >
              {{ userInitials }}
            </span>
            <div class="min-w-0 flex-1">
              <p class="text-sm font-bold text-white truncate">{{ (user as any).name || 'Signed In User' }}</p>
              <p class="text-xs text-zinc-400 truncate">{{ (user as any).email }}</p>
            </div>
          </div>

          <NuxtLink
            :to="primaryAction.to"
            class="flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-indigo-600 to-violet-600 hover:from-indigo-500 hover:to-violet-500 px-4 py-3 text-sm font-semibold text-white shadow-lg shadow-indigo-500/25 transition-all"
          >
            <span>{{ primaryAction.label }}</span>
            <Icon :name="primaryAction.icon" class="size-4" />
          </NuxtLink>

          <div class="flex items-center justify-between gap-3 pt-1">
            <a
              href="/api/auth/google?prompt=select_account"
              class="flex-1 flex items-center justify-center gap-1.5 rounded-xl border border-zinc-800 bg-zinc-900/70 hover:bg-zinc-800 px-3 py-2 text-xs font-medium text-zinc-300 transition-colors"
            >
              <Icon name="lucide:refresh-cw" class="size-3.5" />
              <span>Switch Account</span>
            </a>
            <button
              type="button"
              @click="handleSignOut"
              class="flex items-center justify-center gap-1.5 rounded-xl border border-zinc-800 bg-zinc-900/70 hover:border-red-500/30 hover:bg-red-500/10 hover:text-red-300 px-3.5 py-2 text-xs font-medium text-zinc-400 transition-colors cursor-pointer"
            >
              <Icon name="lucide:log-out" class="size-3.5" />
              <span>Sign out</span>
            </button>
          </div>
        </div>

        <div v-else class="flex flex-col gap-4">
          <!-- OAuth Login -->
          <div class="flex flex-col gap-2.5">
            <AuthButton
              v-for="provider in auth.providers"
              :key="provider"
              :provider="provider"
              class="!bg-zinc-900/90 !border-zinc-800 !text-zinc-200 hover:!bg-zinc-800 hover:!border-zinc-700 !rounded-xl !py-3 font-medium transition-all duration-150"
            />

            <template v-if="enableGDriveStorage">
              <div class="relative flex items-center py-1">
                <div class="grow border-t border-zinc-800/80" />
                <span class="mx-3 text-[10px] font-semibold text-zinc-500 uppercase">External Storage</span>
                <div class="grow border-t border-zinc-800/80" />
              </div>
              <a
                href="/api/auth/google?gdrive=true"
                class="flex items-center justify-center gap-2.5 rounded-xl border border-zinc-800 bg-zinc-900/90 px-4 py-3 text-sm font-medium text-zinc-200 transition-all duration-150 hover:border-zinc-700 hover:bg-zinc-800"
              >
                <Icon name="logos:google-icon" class="size-5" />
                <span>Host Google Drive Folder</span>
              </a>
            </template>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
