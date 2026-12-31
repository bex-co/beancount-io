import { useState } from "react";
import { useDiscardDraftGuard } from "@/common/components/discard-draft-guard";

/**
 * Binds a `LedgerForm` to the dialog around it. Close, Escape, an outside
 * click, Cancel or Back ask before discarding what was typed, and an untouched
 * form closes at once (w2/134, after w2/123). While a save is in flight the
 * dialog holds all of them, so a late completion closes only the draft it was
 * sent from. A successful save closes the dialog through the returned `close`,
 * which asks nothing and lets the save go on to the ledger's page.
 *
 * Spread `formProps` onto the `LedgerForm`, pass `busy` to `DialogContent`,
 * and render `confirmation` inside it.
 */
export function useLedgerFormDialog(close: () => void) {
  const [dirty, setDirty] = useState(false);
  const [pending, setPending] = useState(false);
  const { requestLeave, release, confirmation } = useDiscardDraftGuard(dirty, {
    writing: pending,
    onLeft: close,
  });
  const leave = () => requestLeave(close);

  return {
    close: () => {
      release();
      close();
    },
    onOpenChange: (open: boolean) => {
      if (!open) leave();
    },
    busy: pending,
    formProps: {
      onCancel: leave,
      onDirtyChange: setDirty,
      onPendingChange: setPending,
    },
    confirmation,
  };
}
