type LocalUploadOptions = {
  file: File;
  bucket: string;
  parentId: string;
  departmentId?: string | null;
  datasetId?: string | null;
  relativePath?: string;
  dimensions?: string | null;
  signal?: AbortSignal;
  onProgress?: (progress: number) => void;
  /** Same-name handling: "ask" returns a naming_conflict decision instead of auto-renaming. */
  conflict?: "ask" | "new_version" | "keep_both";
  /** The caller can show warnings, so duplicate content returns a duplicate_warning decision. */
  interactive?: boolean;
  confirmDuplicate?: boolean;
  /** Chunked uploads held by the server after a 409: commit without re-sending bytes. */
  heldSessionKey?: string | null;
  /** DAM_V2 upload fields. */
  description?: string | null;
  tags?: string | null;
  sourceFileId?: string | null;
  /** Build the suggested file name from the description (single-file uploads). */
};

/** The server needs a user decision before the upload can be saved. */
export class UploadDecisionRequired extends Error {
  kind: "naming_conflict" | "duplicate_warning" | "nomenclature_warning";
  existing: { id: string; name: string; path: string; version?: number };
  sessionKey: string | null;
  suggestedName: string | null;
  errors: string[];
  constructor(data: any, message: string) {
    super(message);
    this.name = "UploadDecisionRequired";
    this.kind = data.status;
    this.existing = data.existing || { id: "", name: data.originalName || "", path: "" };
    this.sessionKey = data.sessionKey || null;
    this.suggestedName = data.suggestedName || null;
    this.errors = Array.isArray(data.errors) ? data.errors : [];
  }
}

const decisionFrom = (xhr: XMLHttpRequest) => {
  const data = xhr.response?.data;
  if (xhr.status === 409 && (data?.status === "naming_conflict" || data?.status === "duplicate_warning")) {
    return new UploadDecisionRequired(data, xhr.response?.message || "Upload needs a decision.");
  }
  if (xhr.status === 422 && data?.status === "nomenclature_warning") {
    return new UploadDecisionRequired(data, xhr.response?.message || "The file name does not follow the naming rule.");
  }
  return null;
};

const applyDecisionQuery = (query: URLSearchParams, options: LocalUploadOptions) => {
  if (options.conflict) query.set("conflict", options.conflict);
  if (options.interactive) query.set("interactive", "1");
  if (options.confirmDuplicate) query.set("confirmDuplicate", "1");
  if (options.description) query.set("description", options.description);
  if (options.tags) query.set("tags", options.tags);
  if (options.sourceFileId) query.set("sourceFileId", options.sourceFileId);
};

/** Throws away a chunked upload the server is holding after a 409. */
export async function discardHeldUpload(bucket: string, sessionKey: string, relativePath: string) {
  const query = new URLSearchParams({ sessionKey, relativePath, discard: "1" });
  await fetch(`/api/files/${encodeURIComponent(bucket)}/local-upload-chunk?${query.toString()}`, { method: "POST" }).catch(() => undefined);
}

const CHUNK_SIZE = 16 * 1024 * 1024; // 16 MB chunks for optimal network performance and memory efficiency

export function uploadFileToLocalStorage(options: LocalUploadOptions): Promise<any> {
  const file = options.file;

  if (options.signal?.aborted) {
    return Promise.reject(new Error("Local upload was cancelled."));
  }

  // Single-request upload for small files (<= 16 MB)
  if (file.size <= CHUNK_SIZE) {
    return new Promise<any>((resolve, reject) => {
      const query = new URLSearchParams({
        parentId: options.parentId || "root",
        relativePath: options.relativePath || file.name,
      });
      if (options.departmentId) query.set("departmentId", options.departmentId);
      if (options.datasetId) query.set("datasetId", options.datasetId);
      applyDecisionQuery(query, options);

      const xhr = new XMLHttpRequest();
      const onAbort = () => {
        try { xhr.abort(); } catch {}
      };
      if (options.signal) {
        options.signal.addEventListener("abort", onAbort, { once: true });
      }

      xhr.open("POST", `/api/files/${encodeURIComponent(options.bucket)}/local-upload?${query.toString()}`);
      xhr.responseType = "json";
      xhr.timeout = 2 * 60 * 60 * 1000;
      xhr.setRequestHeader("Content-Type", file.type || "application/octet-stream");
      if (options.dimensions) xhr.setRequestHeader("x-dam-dimensions", options.dimensions);

      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable) {
          options.onProgress?.(Math.round((event.loaded / event.total) * 100));
        }
      };

      xhr.onload = () => {
        if (options.signal) options.signal.removeEventListener("abort", onAbort);
        if (xhr.status >= 200 && xhr.status < 300 && xhr.response?.success === true) {
          options.onProgress?.(100);
          resolve(xhr.response);
          return;
        }
        const decision = decisionFrom(xhr);
        if (decision) { reject(decision); return; }
        const message = xhr.response?.message
          || xhr.response?.statusMessage
          || (xhr.status >= 200 && xhr.status < 300
            ? "The server did not confirm that the file was stored."
            : `Upload failed (${xhr.status})`);
        reject(new Error(message));
      };
      xhr.onerror = () => {
        if (options.signal) options.signal.removeEventListener("abort", onAbort);
        reject(new Error("Local upload failed because the server connection was interrupted."));
      };
      xhr.ontimeout = () => {
        if (options.signal) options.signal.removeEventListener("abort", onAbort);
        reject(new Error("Local upload timed out. Please retry the file."));
      };
      xhr.onabort = () => {
        if (options.signal) options.signal.removeEventListener("abort", onAbort);
        reject(new Error("Local upload was cancelled."));
      };
      xhr.send(file);
    });
  }

  // Resumable chunked upload for multi-megabyte / multi-gigabyte files (> 16 MB)
  return (async () => {
    const sessionKey = options.heldSessionKey || `upload_${Date.now()}_${Math.random().toString(36).slice(2)}`;
    const totalSize = file.size;
    const totalChunks = Math.ceil(totalSize / CHUNK_SIZE);
    let finalResult: any = null;
    // A held upload only needs one empty final request carrying the decision.
    const firstChunk = options.heldSessionKey ? totalChunks - 1 : 0;

    for (let chunkIndex = firstChunk; chunkIndex < totalChunks; chunkIndex++) {
      if (options.signal?.aborted) {
        throw new Error("Local upload was cancelled.");
      }

      const rangeStart = chunkIndex * CHUNK_SIZE;
      const rangeEnd = Math.min(rangeStart + CHUNK_SIZE - 1, totalSize - 1);
      const chunk = file.slice(rangeStart, rangeEnd + 1);
      const isFinalChunk = chunkIndex === totalChunks - 1;

      let chunkResult: any = null;
      let lastError: any = null;

      for (let attempt = 1; attempt <= 3; attempt++) {
        if (options.signal?.aborted) {
          throw new Error("Local upload was cancelled.");
        }

        try {
          chunkResult = await new Promise<any>((resolve, reject) => {
            const query = new URLSearchParams({
              sessionKey,
              rangeStart: String(rangeStart),
              rangeEnd: String(rangeEnd),
              totalSize: String(totalSize),
              parentId: options.parentId || "root",
              relativePath: options.relativePath || file.name,
              isFinalChunk: isFinalChunk ? "1" : "0",
            });
            if (options.departmentId) query.set("departmentId", options.departmentId);
            if (options.datasetId) query.set("datasetId", options.datasetId);
            applyDecisionQuery(query, options);
            if (options.heldSessionKey) query.set("commit", "1");

            const xhr = new XMLHttpRequest();
            const onAbort = () => {
              try { xhr.abort(); } catch {}
            };
            if (options.signal) {
              options.signal.addEventListener("abort", onAbort, { once: true });
            }

            xhr.open("POST", `/api/files/${encodeURIComponent(options.bucket)}/local-upload-chunk?${query.toString()}`);
            xhr.responseType = "json";
            xhr.timeout = 10 * 60 * 1000; // 10 min per chunk

            xhr.upload.onprogress = (ev) => {
              if (ev.lengthComputable) {
                const chunkFraction = (chunkIndex + ev.loaded / ev.total) / totalChunks;
                const pct = Math.min(100, Math.round(chunkFraction * 100));
                options.onProgress?.(pct);
              }
            };

            xhr.onload = () => {
              if (options.signal) options.signal.removeEventListener("abort", onAbort);
              if (xhr.status >= 200 && xhr.status < 300) {
                resolve(xhr.response);
              } else if (decisionFrom(xhr)) {
                reject(decisionFrom(xhr));
              } else {
                const errMsg = xhr.response?.message || xhr.response?.statusMessage || `Chunk ${chunkIndex + 1}/${totalChunks} failed (${xhr.status})`;
                reject(new Error(errMsg));
              }
            };
            xhr.onerror = () => {
              if (options.signal) options.signal.removeEventListener("abort", onAbort);
              reject(new Error("Connection to server lost during chunk upload."));
            };
            xhr.ontimeout = () => {
              if (options.signal) options.signal.removeEventListener("abort", onAbort);
              reject(new Error(`Chunk ${chunkIndex + 1} timed out while processing.`));
            };
            xhr.onabort = () => {
              if (options.signal) options.signal.removeEventListener("abort", onAbort);
              reject(new Error("Local upload was cancelled."));
            };

            xhr.setRequestHeader("Content-Type", "application/octet-stream");
            if (options.dimensions) xhr.setRequestHeader("x-dam-dimensions", options.dimensions);

            xhr.send(options.heldSessionKey ? new Blob([]) : chunk);
          });

          break; // Chunk succeeded
        } catch (err: any) {
          lastError = err;
          if (options.signal?.aborted || err instanceof UploadDecisionRequired) {
            throw err;
          }
          if (attempt < 3) {
            await new Promise((r) => setTimeout(r, attempt * 1500));
          }
        }
      }

      if (!chunkResult) {
        throw lastError || new Error(`Chunk ${chunkIndex + 1}/${totalChunks} failed after 3 attempts.`);
      }

      if (chunkResult.done) {
        finalResult = chunkResult;
      }
    }

    options.onProgress?.(100);
    return finalResult || { success: true };
  })();
}
