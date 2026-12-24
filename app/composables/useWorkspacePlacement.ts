export type WorkspacePlacement = {
  enforced: boolean;
  hasStructure: boolean;
  level: "root" | "vertical" | "company" | "project" | "dataset" | "inside_dataset" | "unstructured";
  node: { id: string; name: string; nodeType: string; status: string | null } | null;
  dataset: { id: string; name: string; folderId: string | null; active: boolean } | null;
  trail: Array<{ id: string; name: string; nodeType: string; folderId: string | null }>;
  datasets: Array<{ id: string; name: string; folderId: string | null }>;
  canUpload: boolean;
  canCreateFolder: boolean;
  /** Company level: admins add the company's own data sets. */
  canCreateDataset?: boolean;
  /** Company level: standard data set names the company does not have yet. */
  suggestions?: Array<{ value: string; label: string }>;
  message: string | null;
};

/**
 * DAM structure placement of the folder open in All assets: which
 * vertical/company/project/dataset it belongs to and whether files or folders
 * can be added there (only inside a dataset).
 */
export function useWorkspacePlacement() {
  const route = useRoute();
  const { orgType } = useRole();
  const placement = useState<WorkspacePlacement | null>("workspace-placement", () => null);
  const placementFolderId = useState<string | null>("workspace-placement-folder", () => null);
  const loadingPlacement = useState<boolean>("workspace-placement-loading", () => false);

  const currentFolderId = computed(() => {
    const id = route.params.id;
    const raw = Array.isArray(id) ? id.filter(Boolean).join("/") : (typeof id === "string" ? id : "");
    return raw && !["favorites", "shared", "published", "recent", "trash"].includes(raw) ? raw : "root";
  });

  const loadPlacement = async (folderId = currentFolderId.value) => {
    if (orgType.value === "gdrive") {
      placement.value = null;
      placementFolderId.value = folderId;
      return null;
    }
    loadingPlacement.value = true;
    try {
      const bucket = (route.params.bucket as string) || "org";
      const result = await $fetch<WorkspacePlacement>(`/api/files/${bucket}/placement`, { query: { folderId } });
      placement.value = result;
      placementFolderId.value = folderId;
      return result;
    } catch {
      placement.value = null;
      return null;
    } finally {
      loadingPlacement.value = false;
    }
  };

  /** True unless the structure rules forbid adding files here. */
  const canAddHere = computed(() => !placement.value || !placement.value.enforced || placement.value.canUpload);

  return { placement, placementFolderId, loadingPlacement, currentFolderId, loadPlacement, canAddHere };
}
