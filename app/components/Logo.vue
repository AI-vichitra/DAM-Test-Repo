<script setup lang="ts">
import { computed } from "vue";

const props = defineProps<{
  to?: string;
}>();

const { loggedIn, user } = useUserSession();

const targetTo = computed(() => {
  if (props.to) return props.to;
  const u = user.value as any;
  if (loggedIn.value && u?.approvalStatus === "active" && u?.organizationId && u?.organizationStatus !== "suspended") {
    return "/";
  }
  return "/auth/signin";
});
</script>

<template>
  <NuxtLink
    :to="targetTo"
    aria-label="DAM home"
    class="group inline-flex h-[4.5rem] w-[4.5rem] shrink-0 items-center justify-center border-r border-[var(--dam-line)] bg-primary-500 transition-colors hover:bg-primary-600"
  >
    <svg
      viewBox="0 0 132 132"
      role="img"
      aria-label="DAM folder"
      class="size-9 min-w-9 transition-transform duration-300 group-hover:-rotate-6 group-hover:scale-105"
    >
      <path d="M11.88 36.96C11.88 31.1256 15.9558 26.4 20.988 26.4H46.035L52.866 34.32H93.852C98.8842 34.32 102.96 39.0456 102.96 44.88V95.04C102.96 100.874 98.8842 105.6 93.852 105.6H20.988C15.9558 105.6 11.88 100.874 11.88 95.04V36.96Z" fill="#ffffff" stroke="#0f172a" stroke-width="6" />
      <path d="M26.1307 54.853C27.6846 50.4582 31.8399 47.52 36.5014 47.52H110.22C115.052 47.52 118.43 52.2985 116.82 56.8535L103.277 95.156C100.98 100.98 99.1865 105.6 94.1369 105.6H21.0197C15.97 105.6 11.88 100.926 11.88 95.156L26.1307 54.853Z" fill="#ffffff" stroke="#0f172a" stroke-width="6" />
    </svg>
  </NuxtLink>
</template>