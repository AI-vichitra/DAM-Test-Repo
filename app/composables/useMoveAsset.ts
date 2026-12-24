import { ref } from "vue";
import { isGoogleDriveAsset } from "~/utils/damModal";
import { useRole } from "./useRole";
import { useDamToast as useToast } from "./useToast";
import { useMoveConfirm } from "./useMoveConfirm";

export function useMoveAsset() {
  const route = useRoute();
  const { orgType } = useRole();
  const toast = useToast();
  const refreshTrigger = useState<number>("files-refresh-trigger", () => 0);
  const isMoving = ref(false);
  const { ask, showUndo } = useMoveConfirm();

  const moveAsset = async (
    file: { id: string; name: string; type?: string; parentId?: string; [key: string]: any },
    targetFolder: { id: string; name?: string; [key: string]: any },
    options: { confirmed?: boolean } = {}
  ) => {
    if (!file?.id || !targetFolder?.id) {
      return { success: false, message: "Invalid parameters" };
    }

    if (file.id === targetFolder.id) {
      toast.add({
        title: "Cannot move item",
        description: `Cannot move "${file.name}" into itself.`,
        color: "warning",
      });
      return { success: false, message: "Cannot move item into itself" };
    }

    const normalizedCurrentParent = file.parentId || "root";
    const normalizedTargetParent = targetFolder.id || "root";

    if (normalizedCurrentParent === normalizedTargetParent) {
      toast.add({
        title: "Already in folder",
        description: `"${file.name}" is already in "${targetFolder.name || 'this folder'}".`,
        color: "neutral",
      });
      return { success: false, message: "Already in destination folder" };
    }

    const isGDrive = isGoogleDriveAsset(file) || (
      (file.storage === "gdrive" || file.storageProvider === "gdrive" || (route.params.bucket as string)?.startsWith("gdrive_")) &&
      file.storage !== "local" &&
      file.storage !== "s3" &&
      file.bucketName !== "gdrive"
    );
    const bucket = (route.params.bucket as string) || "org";
    // Every move is confirmed first (the Move dialog shows the same details itself),
    // because moving into another data set renames the files to match it.
    if (!isGDrive && !options.confirmed) {
      try {
        if (!await ask(bucket, file, targetFolder)) return { success: false, cancelled: true };
      } catch (err: any) {
        return { success: false, message: err?.data?.message || "Could not check this move." };
      }
    }
    isMoving.value = true;

    try {
      if (isGDrive) {
        await $fetch("/api/gdrive/move", {
          method: "POST",
          body: { fileId: file.id, targetFolderId: targetFolder.id, currentParentId: file.parentId },
        });
      } else {
        const moved = await $fetch<{ undoToken?: string; name?: string; renamed?: number }>(`/api/files/${encodeURIComponent(bucket)}/move`, {
          method: "POST",
          body: {
            file: { id: file.id },
            parentId: targetFolder.id,
          },
        });
        if (moved?.undoToken) showUndo({ token: moved.undoToken, bucket, name: moved.name || file.name, targetName: targetFolder.name || "the folder", renamed: moved.renamed || 0 });
      }

      toast.add({
        title: "Item moved",
        description: `Successfully moved "${file.name}" to "${targetFolder.name || 'selected folder'}".`,
        color: "success",
      });

      refreshTrigger.value++;
      return { success: true };
    } catch (err: any) {
      const msg = err?.data?.message || err?.message || "Failed to move item.";
      console.error("[Move Asset Error]:", err);
      toast.add({
        title: "Move failed",
        description: msg,
        color: "error",
      });
      return { success: false, message: msg };
    } finally {
      isMoving.value = false;
    }
  };

  return {
    moveAsset,
    isMoving,
  };
}
