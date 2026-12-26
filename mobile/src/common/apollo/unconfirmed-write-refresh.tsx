import { useEffect } from "react";
import { useApolloClient, useReactiveVar } from "@apollo/client";
import { usePathname } from "expo-router";
import { ledgerRevisionVar } from "@/common/apollo/invalidate-ledger";
import { refreshOnForeground } from "@/common/apollo/refresh-on-foreground";
import {
  ledgerSettledBy,
  readUntilSettled,
  unconfirmedWritesVar,
} from "@/common/apollo/unconfirmed-writes";
import { hasUnsavedEdits } from "@/common/unsaved-edits-guard";
import { ledgerVar } from "@/common/vars/ledger";

/**
 * Keeps the screens up to date while the selected ledger has an unconfirmed
 * write (`unconfirmed-writes.ts`): from the moment the write ends, and afresh
 * on each screen the user goes to. A form that still holds its draft is left
 * alone, since Done there sends the same write again; leaving it reads.
 *
 * Reads as a return to the app does, so offline the rows stay. Renders nothing,
 * and is a component so that a navigation renders it and not the whole stack.
 */
export function UnconfirmedWriteRefresh(): null {
  const client = useApolloClient();
  const ledgerId = useReactiveVar(ledgerVar);
  const settledBy = ledgerSettledBy(
    useReactiveVar(unconfirmedWritesVar),
    ledgerId,
  );
  const pathname = usePathname();
  useEffect(() => {
    if (ledgerId === null || settledBy === null) return undefined;
    return readUntilSettled({
      ledgerId,
      settledBy,
      read: async () =>
        hasUnsavedEdits()
          ? []
          : refreshOnForeground(client, () =>
              ledgerRevisionVar(ledgerRevisionVar() + 1),
            ),
    });
  }, [client, ledgerId, settledBy, pathname]);
  return null;
}
