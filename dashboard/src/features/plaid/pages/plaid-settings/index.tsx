import "../../english";
import { useState } from "react";
import { useParams } from "@tanstack/react-router";
import { AiReadingGuard } from "@/common/components/ai-reading-guard";
import { DraftSessionNotice } from "@/common/components/draft-session-notice";
import { PageDraftGuard } from "@/common/components/page-draft-guard";
import { PlaidOnboardingState } from "./components/plaid-onboarding-state";
import { PlaidManagementState } from "./components/plaid-management-state";
import { PlaidItemsView, PlaidPage } from "../../components/plaid-states";
import { useRevealedNotice } from "../../hooks/use-revealed-notice";
import type { ReviewDraft } from "../../components/transaction-review-table";
import { createLedgerId } from "@/common/lib/utils/encode";

export function PlaidSettingsPage() {
  const { ledgerOwner, ledgerName } = useParams({
    from: "/ledger/$ledgerOwner/$ledgerName/link",
  });
  const ledgerId = createLedgerId(ledgerOwner, ledgerName);
  const [draft, setDraft] = useState<ReviewDraft>(null);
  /** The ledger whose first bank Get Started has connected. */
  const [connected, setConnected] = useState<string>();
  const { noticeRef, reveal } = useRevealedNotice();
  const aiReading = draft === "reading";

  return (
    <PlaidPage ledgerId={ledgerId}>
      <PageDraftGuard
        dirty={draft !== null && !aiReading}
        writing={draft === "saving"}
      />
      <div ref={noticeRef} className="empty:hidden">
        {draft && !aiReading && <DraftSessionNotice />}
        <AiReadingGuard reading={aiReading} />
      </div>
      <PlaidItemsView ledgerId={ledgerId}>
        {(items, reading) =>
          items.length === 0 ? (
            <PlaidOnboardingState
              ledgerId={ledgerId}
              reading={reading}
              onConnected={() => setConnected(ledgerId)}
            />
          ) : (
            <PlaidManagementState
              // What runs for one ledger ends with it, as on any other page.
              key={ledgerId}
              items={items}
              ledgerId={ledgerId}
              connected={connected === ledgerId}
              onDraftChange={setDraft}
              onSignInAsked={reveal}
            />
          )
        }
      </PlaidItemsView>
    </PlaidPage>
  );
}
