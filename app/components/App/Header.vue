<script setup lang="ts">
// Single-row workspace topbar: brand logo, client workspace switcher, theme toggle, and profile menu.
</script>

<template>
  <header class="dam-workspace-header fixed inset-x-0 top-0 z-20 flex flex-col border-b border-[var(--dam-line)] bg-[var(--dam-panel-solid)] text-[var(--dam-ink)] shadow-[var(--dam-shadow-soft)]">
    <div class="flex h-[4.5rem] w-full items-center gap-2 pr-3 sm:gap-4 sm:pr-6">
      <Logo />

      <!-- Client Organization Switcher -->
      <AppOrgSwitcher />

      <div class="grow" />

      <!-- Top Right Actions -->
      <div class="flex items-center gap-2 sm:gap-3">
        <ColorMode />
        <ProfileMenu />
      </div>
    </div>
  </header>
</template>
