<script setup lang="ts">
import { formatTimeAgo } from "@vueuse/core";
import { formatBytes } from "~/utils/helper";
import { useAssetDragDrop } from "~/composables/useAssetDragDrop";
import { isFolderItem } from "~~/shared/utils/folder-upload-target";
const props = withDefaults(
  defineProps<{
    file: IFile;
    dir: "row" | "col";
    selected: boolean;
    allowDeletedSelection?: boolean;
  }>(),
  {
    allowDeletedSelection: false,
  }
);
const emit = defineEmits(["select", "open", "delete", "dblclick"]);

const { startDrag, endDrag, canDropOn, isDropTargetActive, setDropTarget, dropOnFolder, isDragging } = useAssetDragDrop();

// Structure folders stay where Structure puts them.
const structureNodeType = computed(() => (props.file as any).hierarchyNodeType as string | undefined);
const STRUCTURE_LABEL: Record<string, string> = { vertical: "Vertical", company: "Company", project: "Project", dataset: "Dataset" };
const isDraggable = computed(() => !props.file.deletedAt && !structureNodeType.value);

const onDragStart = (event: DragEvent) => {
  if (!isDraggable.value) return;
  startDrag(props.file, event);
};
const onDragEnd = () => endDrag();

const isDropActive = computed(() => props.file.type === "folder" && isDropTargetActive(props.file.id));

const onDragOver = (event: DragEvent) => {
  if (props.file.type !== "folder" || !canDropOn(props.file)) return;
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
  setDropTarget(props.file.id);
};
const onDragLeave = (event: DragEvent) => {
  const rel = event.relatedTarget as HTMLElement | null;
  const cur = event.currentTarget as HTMLElement | null;
  if (cur && rel && cur.contains(rel)) return;
  if (isDropTargetActive(props.file.id)) setDropTarget(null);
};
const onDrop = (event: DragEvent) => {
  if (props.file.type !== "folder") return;
  event.preventDefault();
  if (!canDropOn(props.file)) return;
  dropOnFolder({ id: props.file.id, name: props.file.name });
};
const summary = computed(() => {
  let text = props.file.type;
  if (props.file.size) text += " / " + formatBytes(props.file.size as number);
  if (props.file.dimensions) text += " / " + props.file.dimensions;
  return text;
});

const isRagIndexed = computed(() => {
  const meta = (props.file?.assetMetadata as Record<string, any>) || {};
  return Boolean(
    meta.ragStatus === "processed" ||
    meta.ragProcessedAt
  );
});
const route = useRoute();

const handleCardClick = (event: MouseEvent) => {
  if (props.file.deletedAt && !props.allowDeletedSelection) return;
  const isMulti = event.ctrlKey || event.metaKey || event.shiftKey;
  emit("select", { id: props.file.id, multi: isMulti });
};

const handleCardDblClick = (event: MouseEvent) => {
  event.preventDefault();
  event.stopPropagation();
  if (props.file.deletedAt) return;
  emit("open", props.file);
};

const handleCheckboxClick = (event: MouseEvent) => {
  event.stopPropagation();
  event.preventDefault();
  if (props.file.deletedAt && !props.allowDeletedSelection) return;
  emit("select", { id: props.file.id, multi: true });
};
</script>
<template>
  <FileMenu
    :file="file"
    open-mode="emit"
    @open="emit('open', props.file)"
    @delete="emit('delete')"
  >
    <div
      :draggable="isDraggable"
      :class="[
        'dam-asset-card group relative flex w-full cursor-pointer overflow-hidden rounded-2xl border border-[var(--dam-line)] bg-[var(--dam-panel)] transition-colors duration-150 hover:border-blue-400/60',
        selected && 'border-blue-500 ring-2 ring-blue-500',
        dir === 'row' ? 'flex-row' : 'flex-col',
        isDropActive && 'ring-2 ring-blue-500 border-blue-500',
      ]"
      @click.stop="handleCardClick"
      @dblclick.stop.prevent="handleCardDblClick"
      @dragstart="onDragStart"
      @dragend="onDragEnd"
      @dragover.prevent="file.type === 'folder' ? onDragOver($event) : undefined"
      @dragleave="file.type === 'folder' ? onDragLeave($event) : undefined"
      @drop.prevent="file.type === 'folder' ? onDrop($event) : undefined"
    >
      <!-- Clickable Multi-Selection Checkbox Box (Top-Right Corner) -->
      <button
        type="button"
        :class="[
          'absolute right-2.5 top-2.5 z-[12] flex size-6 items-center justify-center rounded-lg border transition-all duration-200 cursor-pointer',
          selected
            ? 'bg-blue-600 border-blue-400 text-white scale-100 opacity-100 ring-2 ring-blue-400/40'
            : 'bg-black/60 border-white/50 text-white/80 opacity-0 group-hover:opacity-100 hover:bg-blue-600/90 hover:border-blue-300 hover:text-white hover:scale-110 backdrop-blur-sm',
        ]"
        :title="selected ? 'Deselect item' : 'Select multiple items'"
        @click.stop.prevent="handleCheckboxClick"
      >
        <Icon v-if="selected" name="lucide:check" class="size-4 stroke-[3]" />
      </button>

      <div
        :class="[
          'dam-asset-media relative overflow-hidden',
          dir === 'row' ? 'aspect-auto min-h-24 w-36 shrink-0' : 'aspect-[16/10] min-h-[136px] w-full',
          selected ? 'bg-blue-50 dark:bg-blue-950/30' : 'bg-neutral-100 dark:bg-[#0b0c0e]',
        ]"
      >
        <Thumbnail :file="file" :layout="dir" />
        <!-- Drop-zone overlay shown when dragging over a folder -->
        <Transition name="fade">
          <div
            v-if="isDropActive"
            class="pointer-events-none absolute inset-0 z-[6] flex items-center justify-center bg-primary-500/25 backdrop-blur-[2px]"
          >
            <div class="flex flex-col items-center gap-1.5 rounded-xl bg-primary-600/95 px-5 py-3 shadow-lg text-white">
              <Icon name="lucide:folder-input" class="size-6" />
              <span class="text-xs font-bold tracking-wide">Move here</span>
            </div>
          </div>
        </Transition>
        <span
          v-if="file.duplicateOfId || (file as any).isDuplicate"
          class="pointer-events-none absolute left-2 top-2 z-[4] rounded-full bg-amber-500/95 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide text-white shadow"
          title="This asset reuses the content or name of an existing file"
        >
          Duplicate
        </span>
        <span
          v-if="isRagIndexed"
          class="pointer-events-none absolute left-2 top-9 z-[4] flex items-center gap-1 rounded-full bg-emerald-600/95 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white shadow-md backdrop-blur-sm ring-1 ring-emerald-400/40"
          title="Indexed in RAG Knowledge Base"
        >
          <Icon name="lucide:bot" class="size-3 text-emerald-100" />
          RAG
        </span>
        <div class="pointer-events-none absolute inset-x-0 top-0 flex items-center justify-between p-3 opacity-0 transition-opacity group-hover:opacity-100">
          <span class="bg-black/75 px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.14em] text-white rounded-md backdrop-blur">{{ file.type }}</span>
        </div>
      </div>
      <div
        :class="[
          'flex min-w-0 grow items-center gap-2.5 border-t border-[var(--dam-line)] p-3',
          selected ? 'bg-blue-600 text-white' : 'bg-[var(--dam-panel)] text-[var(--dam-ink)]',
        ]"
      >
        <div class="min-w-0 grow">
          <NuxtLink
            v-if="isFolderItem(file) && !file.deletedAt"
            :to="`/${route.params.bucket || 'org'}/${file.id}`"
            class="line-clamp-1 break-all text-xs font-bold tracking-[-0.01em] hover:underline"
            :title="file.name"
            @click.stop
          >
            {{ file.name || "Untitled folder" }}
          </NuxtLink>
          <span
            v-if="structureNodeType"
            class="mt-0.5 inline-block rounded bg-primary-500/10 px-1 py-px text-[9px] font-bold uppercase tracking-wide text-primary-500"
            :title="`${STRUCTURE_LABEL[structureNodeType] || structureNodeType} folder from the DAM structure`"
          >{{ STRUCTURE_LABEL[structureNodeType] || structureNodeType }}</span>
          <div v-else class="line-clamp-1 break-all text-xs font-bold tracking-[-0.01em]" :title="file.name">
            {{ file.name || "Untitled asset" }}
          </div>
          <div class="mt-0.5 line-clamp-1 break-all text-[10px] font-semibold uppercase tracking-[0.06em] opacity-60">{{ summary }}</div>
          <div v-if="file.deletedAt" class="mt-1 text-right text-[10px] uppercase opacity-70">{{ formatTimeAgo(new Date(file.deletedAt)) }}</div>
        </div>
        <template v-if="!file.deletedAt">
          <span
            v-if="isRagIndexed"
            class="inline-flex items-center gap-1 rounded-md bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-bold text-emerald-600 dark:text-emerald-400 border border-emerald-500/20 shrink-0"
            title="Indexed in RAG Knowledge Base"
          >
            <Icon name="lucide:bot" class="size-3" />
            RAG
          </span>
          <Icon v-if="file.isFavorite" name="lucide:star" class="size-4 shrink-0 fill-amber-400 text-amber-500" aria-label="Favorite" />
          <Icon v-if="file.sharedCount" name="lucide:users" class="mr-1 min-w-4 opacity-70" />
          <VisibilityIcon :visibility="file.visibility" />
        </template>
      </div>
    </div>
  </FileMenu>
</template>
