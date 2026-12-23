<script setup lang="ts">
import { useFolder } from "~/composables/useFolder";
import { useRole } from "~/composables/useRole";
import { useDamToast as useToast } from "~/composables/useToast";

const route = useRoute();
const { loggedIn } = useUserSession();
if (!loggedIn.value) {
  navigateTo("/auth/signin");
}
const { folder } = useFolder();
const { isAdmin, isDeptHead, canApproveUsers, canEditNomenclature } = useRole();
const sidebarWidth = useState<number>("dam-sidebar-width", () => 272);
const showsWorkspaceControls = computed(() => !!route.params.bucket || route.path.startsWith("/admin") || route.path.startsWith("/dept-head"));
const mainPaddingTop = computed(() => (showsWorkspaceControls.value ? "pt-24" : "pt-20"));

const isGovernanceDenied = computed(() => {
  const path = route.path;
  if (path.startsWith("/admin/governance")) {
    return !(isAdmin.value || isDeptHead.value || canApproveUsers.value || canEditNomenclature.value);
  }
  if (path === "/admin" || path === "/admin/") {
    return !canApproveUsers.value;
  }
  if (path.startsWith("/admin/nomenclature")) {
    return !canEditNomenclature.value;
  }
  if (path.startsWith("/dept-head")) {
    return !(isAdmin.value || isDeptHead.value);
  }
  if (path.startsWith("/admin/")) {
    return !isAdmin.value;
  }
  return false;
});

const { toasts, remove } = useToast();
</script>

<template>
  <div class="dam-authenticated-shell flex min-h-screen flex-col justify-start bg-[var(--dam-bg)] text-[var(--dam-ink)]" :style="{ '--dam-sidebar-width': `${sidebarWidth}px` }">
    <AppHeader />
    <div class="dam-authenticated-viewport relative flex h-screen overflow-auto bg-[var(--dam-bg)] text-[var(--dam-ink)] px-3 sm:px-6">
      <AppDirectoryTree v-if="showsWorkspaceControls" />
      <div
        :class="[
          'min-w-0 grow px-1 sm:px-2 pb-24 transition-all duration-150',
          showsWorkspaceControls ? 'dam-main-with-sidebar' : 'ml-0',
          mainPaddingTop,
        ]"
      >
        <main class="mx-auto w-full max-w-[1680px]">
          <div v-if="showsWorkspaceControls && !isGovernanceDenied" class="mb-4">
            <SmartSearch />
          </div>
          <AppAdminRequired v-if="isGovernanceDenied" />
          <slot v-else />
        </main>
      </div>
    </div>
    <AppFooter v-if="route.params?.bucket" />
  </div>
</template>
