<script setup lang="ts">
import { ref, computed, onMounted, onBeforeUnmount } from "vue";

defineProps<{
  showStatus?: boolean;
}>();

const { loggedIn, user, clear } = useUserSession();
const route = useRoute();
const menuOpen = ref(false);
const menuRef = ref<HTMLElement | null>(null);
const avatarError = ref(false);
const hasOrgRequest = ref(false);
const orgRequestStatus = ref<string | null>(null);

const approvalStatus = computed(() => (user.value as any)?.approvalStatus as string | undefined);
const organizationId = computed(() => (user.value as any)?.organizationId as string | null | undefined);
const organizationStatus = computed(() => (user.value as any)?.organizationStatus as string | undefined);
const organizationName = computed(() => (user.value as any)?.organizationName as string | undefined);

const isWorkspaceReady = computed(
  () => loggedIn.value && approvalStatus.value === "active" && !!organizationId.value && organizationStatus.value !== "suspended"
);

const statusInfo = computed(() => {
  if (organizationStatus.value === "suspended") {
    return { label: "Suspended", pillClass: "bg-red-500/15 text-red-300 border-red-500/30" };
  }
  if (hasOrgRequest.value && orgRequestStatus.value === "rejected" && !organizationId.value) {
    return { label: "Org Rejected", pillClass: "bg-red-500/15 text-red-300 border-red-500/30" };
  }
  if ((hasOrgRequest.value && orgRequestStatus.value === "pending") || (approvalStatus.value === "pending_org" && !hasOrgRequest.value)) {
    return { label: "Org Pending", pillClass: "bg-amber-500/15 text-amber-300 border-amber-500/30" };
  }
  if (approvalStatus.value === "pending") {
    return { label: "Pending Approval", pillClass: "bg-blue-500/15 text-blue-300 border-blue-500/30" };
  }
  if (isWorkspaceReady.value) {
    return { label: organizationName.value || "Workspace Active", pillClass: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30" };
  }
  return { label: "No Organization", pillClass: "bg-indigo-500/15 text-indigo-300 border-indigo-500/30" };
});

const userInitials = computed(() => {
  const name = ((user.value as any)?.name || (user.value as any)?.email || "U").trim();
  const parts = name.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return name.slice(0, 2).toUpperCase();
});

const closeMenu = () => {
  menuOpen.value = false;
};

const toggleMenu = (event: MouseEvent) => {
  event.stopPropagation();
  menuOpen.value = !menuOpen.value;
};

const goTo = async (path: string) => {
  closeMenu();
  await navigateTo(path);
};

const signOut = async () => {
  closeMenu();
  await clear();
  await navigateTo("/auth/signin");
};

const onDocumentClick = (event: MouseEvent) => {
  if (menuRef.value && !menuRef.value.contains(event.target as Node)) {
    closeMenu();
  }
};

const onDocumentKeydown = (event: KeyboardEvent) => {
  if (event.key === "Escape") closeMenu();
};

onMounted(async () => {
  document.addEventListener("click", onDocumentClick);
  document.addEventListener("keydown", onDocumentKeydown);

  if (loggedIn.value && !organizationId.value) {
    try {
      const req = await $fetch<any>("/api/auth/org-request-status");
      hasOrgRequest.value = !!req?.hasRequest;
      orgRequestStatus.value = req?.status ?? null;
    } catch {}
  }
});

onBeforeUnmount(() => {
  document.removeEventListener("click", onDocumentClick);
  document.removeEventListener("keydown", onDocumentKeydown);
});
</script>

<template>
  <header class="w-full border-b border-white/10 bg-black/60 backdrop-blur-md px-5 py-3.5 sm:px-10 flex items-center justify-between gap-4 z-30 relative">
    <!-- Left: Brand (clicks to Landing / Home) -->
    <div class="flex items-center gap-3 min-w-0">
      <NuxtLink to="/auth/signin" class="flex items-center gap-3 group min-w-0" aria-label="Home">
        <div class="size-8 rounded-lg bg-gradient-to-br from-indigo-500 to-purple-600 flex items-center justify-center shadow-lg shadow-indigo-500/30 shrink-0 group-hover:scale-105 transition-transform">
          <UIcon name="lucide:database" class="size-4.5 text-white" />
        </div>
        <span class="font-bold text-base sm:text-lg tracking-tight text-white flex items-center gap-2 truncate">
          <span class="truncate">DIGITAL ASSET MANAGEMENT</span>
        </span>
      </NuxtLink>
    </div>

    <!-- Right: Connected Profile -->
    <div class="flex items-center gap-3 shrink-0">

      <!-- Connected User Profile (shown whenever logged in, even without an org) -->
      <div v-if="loggedIn && user" ref="menuRef" class="relative">
        <button
          type="button"
          class="flex items-center gap-2.5 rounded-full border border-zinc-800 bg-zinc-900/90 hover:bg-zinc-800/90 hover:border-zinc-700 pl-1.5 pr-3 py-1 transition-all cursor-pointer"
          :aria-expanded="menuOpen"
          aria-haspopup="menu"
          @click="toggleMenu"
        >
          <img
            v-if="(user as any).avatar && !avatarError"
            :src="(user as any).avatar"
            :alt="(user as any).name || 'Profile'"
            referrerpolicy="no-referrer"
            class="size-7 rounded-full object-cover border border-white/15 shrink-0"
            @error="avatarError = true"
          />
          <span
            v-else
            class="size-7 rounded-full bg-gradient-to-br from-indigo-500 to-purple-600 flex items-center justify-center text-[11px] font-bold text-white shrink-0"
          >
            {{ userInitials }}
          </span>

          <div class="hidden sm:flex flex-col items-start text-left leading-tight max-w-40">
            <span class="text-xs font-semibold text-white truncate w-full">{{ (user as any).name || (user as any).email }}</span>
            <span class="text-[10px] text-zinc-400 truncate w-full">{{ (user as any).email }}</span>
          </div>

          <Icon name="lucide:chevron-down" :class="['size-3.5 text-zinc-400 transition-transform', menuOpen && 'rotate-180']" />
        </button>

        <Transition name="guest-profile-menu">
          <div
            v-if="menuOpen"
            class="absolute right-0 top-[calc(100%+0.5rem)] w-72 rounded-2xl border border-zinc-800 bg-[#111118]/95 backdrop-blur-xl p-2 shadow-2xl z-50"
            role="menu"
            @click.stop
          >
            <!-- Profile Details -->
            <div class="flex items-center gap-3 rounded-xl bg-zinc-900/90 border border-zinc-800/80 p-3 mb-2">
              <img
                v-if="(user as any).avatar && !avatarError"
                :src="(user as any).avatar"
                :alt="(user as any).name || 'Profile'"
                referrerpolicy="no-referrer"
                class="size-10 rounded-full object-cover border border-white/15 shrink-0"
                @error="avatarError = true"
              />
              <span
                v-else
                class="size-10 rounded-full bg-gradient-to-br from-indigo-500 to-purple-600 flex items-center justify-center text-sm font-bold text-white shrink-0"
              >
                {{ userInitials }}
              </span>
              <div class="min-w-0 flex-1">
                <p class="text-sm font-bold text-white truncate">{{ (user as any).name || 'Account' }}</p>
                <p class="text-xs text-zinc-400 truncate">{{ (user as any).email }}</p>
              </div>
            </div>

            <!-- Navigation Links -->
            <div class="space-y-1">
              <button
                v-if="route.path !== '/auth/signin'"
                type="button"
                class="guest-menu-item"
                role="menuitem"
                @click="goTo('/auth/signin')"
              >
                <Icon name="lucide:home" class="size-4 text-zinc-400" />
                <span>Landing Page</span>
              </button>

              <button
                v-if="isWorkspaceReady"
                type="button"
                class="guest-menu-item text-emerald-300"
                role="menuitem"
                @click="goTo('/')"
              >
                <Icon name="lucide:layout-dashboard" class="size-4 text-emerald-400" />
                <span>Enter Workspace</span>
              </button>

              <button
                v-if="!isWorkspaceReady && route.path !== '/auth/complete-profile'"
                type="button"
                class="guest-menu-item text-indigo-300"
                role="menuitem"
                @click="goTo('/auth/complete-profile')"
              >
                <Icon name="lucide:building-2" class="size-4 text-indigo-400" />
                <span>Organization Setup</span>
              </button>

              <button
                v-if="(approvalStatus === 'pending_org' || hasOrgRequest) && route.path !== '/auth/org-pending'"
                type="button"
                class="guest-menu-item"
                role="menuitem"
                @click="goTo('/auth/org-pending')"
              >
                <Icon name="lucide:clock" class="size-4 text-amber-400" />
                <span>View Org Request Status</span>
              </button>

              <button
                v-if="approvalStatus === 'pending' && route.path !== '/auth/pending'"
                type="button"
                class="guest-menu-item"
                role="menuitem"
                @click="goTo('/auth/pending')"
              >
                <Icon name="lucide:hourglass" class="size-4 text-blue-400" />
                <span>View Approval Status</span>
              </button>

              <a
                href="/api/auth/google?prompt=select_account"
                class="guest-menu-item"
                role="menuitem"
              >
                <Icon name="lucide:refresh-cw" class="size-4 text-zinc-400" />
                <span>Switch Account</span>
              </a>
            </div>

            <div class="border-t border-zinc-800 mt-2 pt-2">
              <button
                type="button"
                class="guest-menu-item text-red-400 hover:bg-red-500/10"
                role="menuitem"
                @click="signOut"
              >
                <Icon name="lucide:log-out" class="size-4" />
                <span>Sign out</span>
              </button>
            </div>
          </div>
        </Transition>
      </div>
    </div>
  </header>
</template>

<style scoped>
.guest-menu-item {
  display: flex;
  width: 100%;
  align-items: center;
  gap: 0.65rem;
  border-radius: 0.75rem;
  padding: 0.55rem 0.75rem;
  font-size: 0.8125rem;
  font-weight: 500;
  color: rgb(228 228 231);
  transition: background-color 150ms ease;
  cursor: pointer;
}
.guest-menu-item:hover {
  background-color: rgba(255, 255, 255, 0.06);
}
.guest-profile-menu-enter-active,
.guest-profile-menu-leave-active {
  transition: opacity 140ms ease, transform 140ms ease;
}
.guest-profile-menu-enter-from,
.guest-profile-menu-leave-to {
  opacity: 0;
  transform: translateY(-6px) scale(0.98);
}
</style>
