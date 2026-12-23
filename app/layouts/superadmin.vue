<script setup lang="ts">
import { useDamToast as useToast } from "~/composables/useToast";

const { data, refresh } = useFetch("/api/superadmin/session");
const { data: stats, refresh: refreshStats } = useFetch<any>("/api/superadmin/stats", {
  key: "superadmin-stats",
});
const isSuperAdmin = computed(() => (data.value as any)?.authenticated === true);

// Watch for unauthenticated state
watchEffect(() => {
  if (process.client && data.value && !(data.value as any).authenticated) {
    navigateTo("/superadmin/login");
  }
});

const route = useRoute();

watch(
  () => route.path,
  () => {
    if (process.client && isSuperAdmin.value) {
      refreshStats();
    }
  }
);

const navItems = computed(() => [
  { label: "Dashboard", icon: "lucide:layout-dashboard", to: "/superadmin", exact: true, badge: 0 },
  { label: "Organizations", icon: "lucide:building-2", to: "/superadmin/organizations", badge: 0 },
  { label: "Users", icon: "lucide:users", to: "/superadmin/users", badge: 0 },
  {
    label: "Org Requests",
    icon: "lucide:clock",
    to: "/superadmin/org-requests",
    badge: Number(stats.value?.pendingOrgRequests ?? 0),
  },
  {
    label: "GDrive Requests",
    icon: "lucide:hard-drive",
    to: "/superadmin/gdrive-requests",
    badge: Number(stats.value?.pendingGDriveRequests ?? 0),
  },
]);

const handleLogout = async () => {
  await $fetch("/api/superadmin/logout", { method: "POST" });
  navigateTo("/superadmin/login");
};

const { toasts, remove } = useToast();
</script>

<template>
  <div class="superadmin-shell flex h-screen bg-[var(--dam-bg)] text-[var(--dam-ink)] overflow-hidden">
    <!-- Sidebar -->
    <aside class="w-72 flex-shrink-0 flex flex-col bg-[var(--dam-panel-solid)] border-r border-[var(--dam-line)]">
      <!-- Logo & Theme Toggle -->
      <div class="px-5 pt-5 pb-4 border-b border-[var(--dam-line)]">
        <div class="flex items-center justify-between gap-2">
          <div class="flex items-center gap-2.5 min-w-0">
            <div class="w-8 h-8 rounded-lg bg-gradient-to-br from-violet-500 to-indigo-600 flex items-center justify-center shadow-lg shadow-violet-500/30 shrink-0">
              <Icon name="lucide:shield" class="text-white w-4 h-4" />
            </div>
            <div class="min-w-0">
              <p class="text-[var(--dam-ink)] font-semibold text-sm tracking-wide truncate">Super Admin</p>
              <p class="text-[10px] text-violet-600 dark:text-violet-400/70 font-medium uppercase tracking-widest truncate">Control Center</p>
            </div>
          </div>
          <ColorMode />
        </div>
      </div>

      <!-- Nav items -->
      <nav class="flex-1 px-3 py-4 space-y-1">
        <NuxtLink
          v-for="item in navItems"
          :key="item.to"
          :to="item.to"
          class="flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-all duration-150 group"
          :class="(item.exact ? route.path === item.to : route.path.startsWith(item.to))
            ? 'bg-violet-500/15 text-violet-700 dark:text-violet-300 shadow-sm'
            : 'text-[var(--dam-muted)] hover:text-[var(--dam-ink)] hover:bg-[var(--dam-panel-raised)]'"
        >
          <Icon
            :name="item.icon"
            class="w-4 h-4 transition-colors"
            :class="(item.exact ? route.path === item.to : route.path.startsWith(item.to)) ? 'text-violet-600 dark:text-violet-400' : 'text-[var(--dam-muted)] group-hover:text-[var(--dam-ink)]'"
          />
          <span class="flex-1 truncate">{{ item.label }}</span>
          <span
            v-if="item.badge > 0"
            class="ml-auto inline-flex items-center justify-center min-w-[1.25rem] h-5 px-1.5 rounded-full text-[11px] font-bold bg-amber-500/20 text-amber-700 dark:text-amber-300 border border-amber-500/30"
          >
            {{ item.badge }}
          </span>
        </NuxtLink>
      </nav>

      <!-- Footer -->
      <div class="px-4 pb-5 border-t border-[var(--dam-line)] pt-4">
        <button
          @click="handleLogout"
          class="flex items-center gap-2 px-3 py-2 rounded-xl text-sm text-[var(--dam-muted)] hover:text-red-500 hover:bg-red-500/10 w-full transition-all cursor-pointer"
        >
          <Icon name="lucide:log-out" class="w-4 h-4" />
          Sign out
        </button>
      </div>
    </aside>

    <!-- Main content -->
    <main class="flex-1 overflow-y-auto">
      <slot />
    </main>
  </div>
</template>

<style>
html:not(.dark) .superadmin-shell :is([class*="bg-[#0d0d14]"]),
html:not(.dark) .superadmin-modal[class*="bg-[#0d0d14]"] {
  background-color: var(--dam-panel-solid) !important;
  box-shadow: var(--dam-shadow-soft);
}

html:not(.dark) .superadmin-shell :is([class*="bg-[#0a0a0f]"], [class*="bg-[#0a0a10]"], [class*="bg-[#141420]"], [class*="bg-[#12121a]"], [class*="bg-[#13131f]"]),
html:not(.dark) .superadmin-modal :is([class*="bg-[#0a0a10]"], [class*="bg-[#141420]"], [class*="bg-[#12121a]"]) {
  background-color: var(--dam-panel-raised) !important;
}

html:not(.dark) .superadmin-shell :is([class*="border-[#1e1e2e]"], [class*="border-[#252535]"], [class*="border-[#2e2e44]"], [class*="border-[#1a1a25]"], .border-zinc-800),
html:not(.dark) .superadmin-modal :is([class*="border-[#1e1e2e]"], [class*="border-[#252535]"], [class*="border-[#2e2e44]"], [class*="border-[#1a1a25]"], .border-zinc-800) {
  border-color: var(--dam-line) !important;
}

html:not(.dark) .superadmin-shell :is(h1, h2, h3, h4, p, td, th, span, div, input, select, textarea, label, a).text-white:not(.iconify):not([class*="bg-gradient-"]):not([class*="bg-violet-"]):not([class*="bg-indigo-"]):not([class*="bg-emerald-"]):not([class*="bg-red-"]):not([class*="bg-blue-"]):not([class*="bg-slate-"]),
html:not(.dark) .superadmin-modal :is(h1, h2, h3, h4, p, td, th, span, div, input, select, textarea, label, a).text-white:not(.iconify):not([class*="bg-gradient-"]):not([class*="bg-violet-"]):not([class*="bg-indigo-"]):not([class*="bg-emerald-"]):not([class*="bg-red-"]):not([class*="bg-blue-"]),
html:not(.dark) .superadmin-modal.text-white {
  color: var(--dam-ink) !important;
}

html:not(.dark) .superadmin-shell :is([class*="bg-gradient-"], button[class*="bg-violet-"], button[class*="bg-indigo-"], button[class*="bg-emerald-"], button[class*="bg-red-"], button[class*="bg-blue-"]) .text-white {
  color: #ffffff !important;
}

html:not(.dark) .superadmin-shell button.text-white:not([class*="bg-violet-"]):not([class*="bg-indigo-"]):not([class*="bg-emerald-"]):not([class*="bg-red-"]):not([class*="bg-blue-"]),
html:not(.dark) .superadmin-modal button.text-white:not([class*="bg-violet-"]):not([class*="bg-indigo-"]):not([class*="bg-emerald-"]):not([class*="bg-red-"]):not([class*="bg-blue-"]) {
  color: var(--dam-ink) !important;
}

html:not(.dark) .superadmin-shell :is(.text-slate-200, .text-slate-300, .text-zinc-200, .text-zinc-300),
html:not(.dark) .superadmin-modal :is(.text-slate-200, .text-slate-300, .text-zinc-200, .text-zinc-300) {
  color: var(--dam-ink) !important;
}

html:not(.dark) .superadmin-shell :is(.text-slate-400, .text-slate-500, .text-slate-600, .text-zinc-400, .text-zinc-500),
html:not(.dark) .superadmin-modal :is(.text-slate-400, .text-slate-500, .text-slate-600, .text-zinc-400, .text-zinc-500) {
  color: var(--dam-muted) !important;
}

html:not(.dark) .superadmin-shell .text-amber-300 {
  color: #b45309 !important;
}

html:not(.dark) .superadmin-shell .text-amber-400\/80 {
  color: #92400e !important;
}

html:not(.dark) .superadmin-shell .text-violet-300 {
  color: #6d28d9 !important;
}

html:not(.dark) .superadmin-shell .text-emerald-300 {
  color: #047857 !important;
}

html:not(.dark) .superadmin-shell .text-blue-300 {
  color: #1d4ed8 !important;
}
</style>
