<script setup lang="ts">
const route = useRoute();
definePageMeta({
  validate: async (route) => {
    const reserved = ["admin", "superadmin", "auth", "dept-head", "gdrive"];
    const bucket = route.params.bucket;
    return typeof bucket === "string" && !reserved.includes(bucket);
  },
});
</script>

<template>
  <SharedManagement :bucket="String(route.params.bucket)" />
</template>
