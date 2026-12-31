import "../../english";
import { useParams } from "@tanstack/react-router";
import { PlaidOnboardingState } from "./components/plaid-onboarding-state";
import { PlaidManagementState } from "./components/plaid-management-state";
import { PlaidItemsView, PlaidPage } from "../../components/plaid-states";
import { createLedgerId } from "@/common/lib/utils/encode";

export function PlaidSettingsPage() {
  const { ledgerOwner, ledgerName } = useParams({
    from: "/ledger/$ledgerOwner/$ledgerName/link",
  });
  const ledgerId = createLedgerId(ledgerOwner, ledgerName);

  return (
    <PlaidPage ledgerId={ledgerId}>
      <PlaidItemsView ledgerId={ledgerId}>
        {(items, reading) =>
          items.length === 0 ? (
            <PlaidOnboardingState ledgerId={ledgerId} reading={reading} />
          ) : (
            <PlaidManagementState items={items} ledgerId={ledgerId} />
          )
        }
      </PlaidItemsView>
    </PlaidPage>
  );
}
