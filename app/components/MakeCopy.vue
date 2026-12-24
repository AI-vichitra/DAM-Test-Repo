<script setup lang="ts">
import { damModalUi } from "~/utils/damModal";
const props = defineProps<{
  file: IFile;
  loading: boolean;
  error: string;
}>();
const route = useRoute();
const name = ref<string>("duplicate-" + props.file.name);
const example = ref<string | null>(null);
// Inside a data set the copy gets a name that follows its naming rule.
onMounted(async () => {
  try {
    const res = await $fetch<{ suggestedName: string | null; example: string | null }>(`/api/files/${encodeURIComponent(String(route.params.bucket || "org"))}/copy-name`, { method: "POST", body: { fileId: props.file.id } });
    if (res?.suggestedName) name.value = res.suggestedName;
    example.value = res?.example || null;
  } catch { /* keep the default name */ }
});
const emit = defineEmits(["submit"]);
const onSubmit = () => {
  emit("submit", name.value);
};
</script>
<template>
  <UModal
    :open="true"
    :title="`Copy ${file.name}`"
    :description="`Create a duplicate of this ${file.type}`"
    :ui="damModalUi"
  >
    <template #body>
      <UAlert
        v-if="error"
        title="Error"
        :description="error"
        color="error"
        variant="soft"
        icon="lucide:message-circle-warning"
        class="mb-4"
      />
      <UFormField :label="`New ${file.type} name`" :help="example ? `Format: ${example}` : undefined" class="w-full">
        <UInput v-model="name" class="w-full" data-testid="copy-name" />
      </UFormField>
    </template>
    <template #footer>
      <UButton
        @click="onSubmit"
        :loading="loading"
        color="primary"
        variant="solid"
        >Make Copy</UButton
      >
    </template>
  </UModal>
</template>
