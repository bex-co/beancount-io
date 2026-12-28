import { useReactiveVar } from "@apollo/client";
import { ledgerVar } from "@/common/vars";
import { LedgerGuard } from "@/components/ledger-guard";
import { OpenAccountScreenComponent } from "./open-account-screen";

export function OpenAccountScreen(): JSX.Element {
  // A link to another ledger's form opens it before that ledger is selected.
  // The form then starts over: it takes its currency as it opens.
  const ledgerId = useReactiveVar(ledgerVar);
  return (
    <LedgerGuard>
      <OpenAccountScreenComponent key={ledgerId} />
    </LedgerGuard>
  );
}
