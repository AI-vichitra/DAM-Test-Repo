export function useFile() {
  const route = useRoute();
  const loading = useState<boolean>("file-loading", () => false);
  const file = useState<IFile | null>("file", () => null);

  const fetchFile = async () => {
    const bucket = route.params.bucket as string | undefined;
    const id = route.params.id as string | undefined;
    if (!bucket || !id || !route.path.includes("/file/")) {
      file.value = null;
      return;
    }
    if (loading.value) return;
    loading.value = true;
    try {
      const { data } = await useFetch<IFile>(
        `/api/files/${bucket}/file/${id}`
      );
      if (data.value && data.value.id) {
        file.value = data.value;
      }
    } catch (err) {
      console.error("Error fetching file:", err);
    } finally {
      loading.value = false;
    }
  };

  watch(
    () => route.params.id,
    () => {
      fetchFile();
    }
  );

  onMounted(() => {
    fetchFile();
  });
  return {
    file,
    loading,
  };
};
