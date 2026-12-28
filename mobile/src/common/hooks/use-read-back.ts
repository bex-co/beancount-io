import { useCallback } from "react";
import { useApolloClient } from "@apollo/client";
import { invalidateLedgerData } from "@/common/apollo/invalidate-ledger";
import { useIsHere } from "@/common/hooks/use-is-here";
import { useToast } from "@/common/hooks/use-toast";
import { waitForReadBack } from "@/common/settle-within";
import { ledgerVar } from "@/common/vars";
import { i18n } from "@/translations";

/** Long enough to read while the form closes under it. */
const TOAST_MS = 4000;

/**
 * Refreshes the ledger after one of its entries was written, and waits so that
 * the list the user returns to is already right (w21/193). Past the limit that
 * list may still be the old one, and a write missing from it gets entered twice
 * (w23-routine/550): a toast then says that it is saved. Not over a screen or a
 * ledger the user has gone to meanwhile.
 */
export function useReadBack(ledgerId: string): () => Promise<void> {
  const client = useApolloClient();
  const toast = useToast();
  const isHere = useIsHere();
  return useCallback(async () => {
    const ended = await waitForReadBack(
      invalidateLedgerData(client, "entries"),
    );
    if (ended || !isHere() || ledgerVar() !== ledgerId) return;
    toast.showToast({
      message: i18n.t("savedListUpdating"),
      type: "success",
      duration: TOAST_MS,
    });
  }, [client, isHere, ledgerId, toast]);
}
