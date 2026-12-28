import { makeVar, useReactiveVar } from "@apollo/client";
import { ledgerVar } from "@/common/vars";
import { useRouteParams } from "@/common/hooks/use-route-params";
import { isSameLedger } from "@/common/route-ledger";

/**
 * The ledger an app link is opening, as the link spells it: set before the
 * link's page opens, cleared once the link has opened or been refused
 * (`useAppLinkHandler`). The ledger is selected only after the server says it
 * can be read, and the page is up by then.
 */
export const openingLedgerVar = makeVar<string | null>(null);

/**
 * Whether this page waits for a link's ledger to be selected. Until then the
 * selected ledger is still the previous one: a page that names the link's
 * ledger read as belonging to a ledger that isn't available, and one that names
 * none showed the previous ledger's figures (w23-routine/464). A page that
 * names any other ledger does not wait.
 */
export function useAwaitsLedger(): boolean {
  const opening = useReactiveVar(openingLedgerVar);
  const selected = useReactiveVar(ledgerVar);
  // Edit Transaction calls its param `ledgerId`.
  const { ledger, ledgerId } = useRouteParams<{
    ledger?: string;
    ledgerId?: string;
  }>();
  const named = ledger || ledgerId;
  if (!opening || (selected && isSameLedger(opening, selected))) return false;
  return !named || isSameLedger(named, opening);
}
