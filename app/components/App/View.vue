<script setup lang="ts">
const props = defineProps<{
  name: string;
  loading: boolean;
}>();
const gridLayout = {
  "grid-compact": "grid-cols-2 sm:grid-cols-4 md:grid-cols-5 xl:grid-cols-6 2xl:grid-cols-7 gap-3",
  grid: "grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6 gap-4",
  list: "grid-cols-1 gap-3",
  table: "grid-cols-1 lg:grid-cols-2 2xl:grid-cols-3 gap-4",
};
const layoutClass = computed(() => gridLayout[props.name as keyof typeof gridLayout] ?? gridLayout.grid);
const dir = computed(() =>
  ["list", "table"].includes(props.name) ? "row" : ("col" as "row" | "col")
);
</script>
<template>
  <div :data-layout="name" :class="['grid w-full items-start', layoutClass]">
    <template v-if="loading">
      <FileSkeleton v-for="i of 8" :key="i" :dir="dir" />
    </template>
    <template v-else>
      <slot :dir="dir" />
    </template>
  </div>
</template>