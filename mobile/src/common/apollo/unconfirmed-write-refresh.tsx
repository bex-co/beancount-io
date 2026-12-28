import { useEffect } from "react";
import { useApolloClient, useReactiveVar } from "@apollo/client";
import { usePathname } from "expo-router";
import { ledgerRevisionVar } from "@/common/apollo/invalidate-ledger";
import { refreshOnForeground } from "@/common/apollo/refresh-on-foreground";
import {
  ledgerSettledBy,
  NEW_LEDGER,
  readUntilSettled,
  unconfirmedWritesVar,
} from "@/common/apollo/unconfirmed-writes";
import { useOptionalLedgerDirectory } from "@/common/ledger-directory/ledger-directory-provider";
import { hasUnsavedEdits } from "@/common/unsaved-edits-guard";
import { ledgerVar } from "@/common/vars/ledger";

/**
 * Keeps the screens up to date while the selected ledger has an unconfirmed
 * write (`unconfirmed-writes.ts`): from the moment the write ends, and afresh
 * on each screen the user goes to. A form that still holds its draft is left
 * alone, since Done there sends the same write again; leaving it reads.
 *
 * An unconfirmed creation has the list of ledgers read instead, whichever ledger
 * is selected (w23-routine/566): the new one was missing from the drawer. That
 * read touches no draft, so New ledger's own does not hold it back.
 *
 * Reads as a return to the app does, so offline the rows stay. Renders nothing,
 * and is a component so that a navigation renders it and not the whole stack.
 */
export function UnconfirmedWriteRefresh(): null {
  const client = useApolloClient();
  const ledgerId = useReactiveVar(ledgerVar);
  const directory = useOptionalLedgerDirectory();
  const writes = useReactiveVar(unconfirmedWritesVar);
  const settledBy = ledgerSettledBy(writes, ledgerId);
  const createdBy = ledgerSettledBy(writes, NEW_LEDGER);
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
  useEffect(() => {
    if (directory === null || createdBy === null) return undefined;
    return readUntilSettled({
      ledgerId: NEW_LEDGER,
      settledBy: createdBy,
      read: async () => [await directory.revalidate().catch(() => false)],
    });
  }, [directory, createdBy, pathname]);
  return null;
}
