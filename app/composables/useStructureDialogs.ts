import { shallowRef } from "vue";

export type DestinationDataset = { id: string; name: string; folderId: string };
export type DestinationContainer = {
  id: string;
  nodeType: "company" | "project";
  name: string;
  label: string;
  verticalId: string;
  verticalName: string;
  companyId: string;
  projectId: string | null;
  restricted: boolean;
  datasets: DestinationDataset[];
};
export type UploadDestinations = {
  enforced: boolean;
  hasStructure: boolean;
  containers: DestinationContainer[];
  canCreateDataset?: boolean;
  current: {
    level: string;
    verticalId: string | null;
    containerId: string | null;
    datasetId: string | null;
    folder: { id: string; name: string; datasetId: string } | null;
    companyWithoutDatasets?: { id: string; name: string } | null;
  };
};

// Files dropped on the page before the dialog opens (client-only, never serialized).
const pendingFiles = shallowRef<File[]>([]);

/**
 * DAM_V2 "Upload file" and "New folder" dialogs, available at every level of
 * All assets. Both resolve to a dataset folder (Option A).
 */
export function useStructureDialogs() {
  const uploadOpen = useState<boolean>("structure-upload-open", () => false);
  const folderOpen = useState<boolean>("structure-folder-open", () => false);

  const openUpload = (files: File[] = []) => {
    pendingFiles.value = files;
    uploadOpen.value = true;
  };
  const takePendingFiles = () => {
    const files = pendingFiles.value;
    pendingFiles.value = [];
    return files;
  };
  const openNewFolder = () => {
    folderOpen.value = true;
  };

  return { uploadOpen, folderOpen, openUpload, openNewFolder, takePendingFiles };
}

/** Adds a data set to a company: a suggested standard name, or a name of the admin's own. */
export async function createCompanyDataset(bucket: string, body: { companyId: string; vocabularyValue?: string; name?: string }) {
  return $fetch<{ id: string; name: string; folderId: string | null; companyId: string }>(`/api/files/${encodeURIComponent(bucket)}/structure-datasets`, { method: "POST", body });
}

/** Loads the destination list for the folder that is open. */
export async function fetchUploadDestinations(bucket: string, folderId: string) {
  return $fetch<UploadDestinations>(`/api/files/${encodeURIComponent(bucket)}/upload-destinations`, { query: { folderId } });
}
