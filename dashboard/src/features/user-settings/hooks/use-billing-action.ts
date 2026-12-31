import { useState } from "react";
import { toast } from "sonner";
import { useTranslations } from "@/common/hooks/use-translations";
import { useErrorMessage } from "@/common/lib/errors/error-message";

/**
 * Runs a billing action that answers `success`, reports it by that answer, and
 * then reads the subscription again. A failed `reread` is not the action's
 * failure: the page that shows the subscription reports it (w31-routine/704).
 * After a failure it is read too, since perhaps only the answer was lost.
 *
 * `loading` covers both, so nothing is offered again before Billing shows what
 * the action has changed.
 */
export function useBillingAction(reread: () => Promise<unknown>) {
  const { t } = useTranslations();
  const formatError = useErrorMessage();
  const [loading, setLoading] = useState(false);

  /** Returns whether the action was done. */
  const run = async (
    send: () => Promise<
      { success: boolean; message?: string | null } | undefined
    >,
    { done, failed }: { done: string; failed: string },
  ): Promise<boolean> => {
    setLoading(true);
    let success = false;
    try {
      const result = await send();
      success = result?.success ?? false;
      if (success) toast.success(t(done));
      else toast.error(result?.message || t(failed));
    } catch (error) {
      toast.error(formatError(error));
    }
    try {
      await reread();
    } catch {
      // The page keeps what it shows and says that it is old.
    }
    setLoading(false);
    return success;
  };

  return { loading, run };
}
