import { ref } from "vue";

export type MovePreview = {
  canMove: boolean;
  itemCount: number;
  targetPath: string;
  from?: string;
  to?: string;
  finalName?: string;
  renamedCount?: number;
  renames?: { oldName: string; newName: string }[];
  warnings: string[];
};

type Pending = { file: { id: string; name: string; type?: string }; targetName: string; preview: MovePreview; resolve: (ok: boolean) => void };
type LastMove = { token: string; bucket: string; name: string; targetName: string; renamed: number; error?: string };

// Shared by every move entry point (drag and drop, sidebar, breadcrumb, Move dialog).
const pending = ref<Pending | null>(null);
const lastMove = ref<LastMove | null>(null);
const undoing = ref(false);
let hideTimer: ReturnType<typeof setTimeout> | null = null;

export function useMoveConfirm() {
  const refreshTrigger = useState<number>("files-refresh-trigger", () => 0);

  const fetchPreview = (bucket: string, fileId: string, parentId: string) =>
    $fetch<MovePreview>(`/api/files/${encodeURIComponent(bucket)}/move-preview`, { method: "POST", body: { fileId, parentId } });

  /** Shows "Move … from … to …?" and resolves true only when the person confirms. */
  const ask = async (bucket: string, file: Pending["file"], target: { id: string; name?: string }) => {
    const preview = await fetchPreview(bucket, file.id, target.id);
    return new Promise<boolean>((resolve) => {
      pending.value = { file, targetName: target.name || preview.to || "the folder", preview, resolve };
    });
  };

  const answer = (ok: boolean) => {
    pending.value?.resolve(ok);
    pending.value = null;
  };

  const showUndo = (move: LastMove) => {
    lastMove.value = move;
    if (hideTimer) clearTimeout(hideTimer);
    hideTimer = setTimeout(() => { lastMove.value = null; }, 12000);
  };

  const undo = async () => {
    const move = lastMove.value;
    if (!move || undoing.value) return;
    undoing.value = true;
    try {
      await $fetch(`/api/files/${encodeURIComponent(move.bucket)}/move-undo`, { method: "POST", body: { token: move.token } });
      lastMove.value = null;
      refreshTrigger.value++;
    } catch (error: any) {
      lastMove.value = { ...move, token: "", error: error?.data?.message || "This move can no longer be undone." };
    } finally {
      undoing.value = false;
    }
  };

  const dismissUndo = () => { lastMove.value = null; };

  return { pending, lastMove, undoing, fetchPreview, ask, answer, showUndo, undo, dismissUndo };
}
