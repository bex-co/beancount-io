import "../../english";
import { useState } from "react";
import { useParams } from "@tanstack/react-router";
import { DraftSessionNotice } from "@/common/components/draft-session-notice";
import { PageDraftGuard } from "@/common/components/page-draft-guard";
import { PlaidOnboardingState } from "./components/plaid-onboarding-state";
import { PlaidManagementState } from "./components/plaid-management-state";
import { PlaidItemsView, PlaidPage } from "../../components/plaid-states";
import type { ReviewDraft } from "../../components/transaction-review-table";
import { createLedgerId } from "@/common/lib/utils/encode";

export function PlaidSettingsPage() {
  const { ledgerOwner, ledgerName } = useParams({
    from: "/ledger/$ledgerOwner/$ledgerName/link",
  });
  const ledgerId = createLedgerId(ledgerOwner, ledgerName);
  const [draft, setDraft] = useState<ReviewDraft>(null);

  return (
    <PlaidPage ledgerId={ledgerId}>
      <PageDraftGuard dirty={draft !== null} writing={draft === "saving"} />
      {draft && <DraftSessionNotice />}
      <PlaidItemsView ledgerId={ledgerId}>
        {(items, reading) =>
          items.length === 0 ? (
            <PlaidOnboardingState ledgerId={ledgerId} reading={reading} />
          ) : (
            <PlaidManagementState
              items={items}
              ledgerId={ledgerId}
              onDraftChange={setDraft}
            />
          )
        }
      </PlaidItemsView>
    </PlaidPage>
  );
}
