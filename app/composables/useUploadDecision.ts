import type { UploadDecisionRequired } from "~/composables/useLocalUpload";

export type UploadDecisionAction = "new_version" | "keep_both" | "upload_anyway" | "use_suggested" | "skip";

type PendingDecision = {
  kind: UploadDecisionRequired["kind"];
  fileName: string;
  existing: UploadDecisionRequired["existing"];
  remaining: number;
  suggestedName?: string | null;
  errors?: string[];
};

let resolver: ((value: { action: UploadDecisionAction; applyToAll: boolean }) => void) | null = null;

/**
 * Promise-based dialog state: the upload loop awaits `ask()` and the
 * UploadDecisionDialog component resolves it with the user's choice.
 */
export function useUploadDecision() {
  const pending = useState<PendingDecision | null>("upload-decision-pending", () => null);

  const ask = (input: PendingDecision) => new Promise<{ action: UploadDecisionAction; applyToAll: boolean }>((resolve) => {
    pending.value = input;
    resolver = resolve;
  });

  const answer = (action: UploadDecisionAction, applyToAll = false) => {
    pending.value = null;
    const done = resolver;
    resolver = null;
    done?.({ action, applyToAll });
  };

  return { pending, ask, answer };
}
