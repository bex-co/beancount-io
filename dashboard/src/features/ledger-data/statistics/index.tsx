import "./english";
import { LedgerPage, LedgerPageHeading } from "@/common/components/ledger-page";
import { RelatedLinks } from "@/common/components/related-links";
import { useParams } from "@tanstack/react-router";
import { PostingsPerAccount } from "./postings-per-account";
import { EntriesCountByType } from "./entries-count-by-type";
import { AccountLastEntries } from "./account-last-entries";
import { createLedgerId } from "@/common/lib/utils/encode";
import { useTranslations } from "@/common/hooks/use-translations";
import { useLedger } from "@/common/providers/ledger-provider";

/**
 * Ledger Statistics Page Component
 * Displays statistics about ledger entries and account information
 */
export default function LedgerStatisticsPage() {
  const { t } = useTranslations();
  const { ledgerOwner, ledgerName } = useParams({
    from: "/ledger/$ledgerOwner/$ledgerName/statistics",
  });
  const ledgerId = createLedgerId(ledgerOwner, ledgerName);
  const { ledgerName: ledgerDisplayName } = useLedger();

  return (
    <LedgerPage className="space-y-5 sm:space-y-6">
      <LedgerPageHeading
        title={t("page.statistics.statistics")}
        description={t("common.pageDescription.statistics", {
          ledgerName: ledgerDisplayName ?? ledgerName,
        })}
      />
      {/* Postings per Account, one row per account, runs down one column; the
          two shorter tables stack in the wider one, so Account Last Entries
          fits a name, its last date and its whole balance. In a third of the
          page its names broke four to six lines tall and the balances were
          cut off (w5/1241). */}
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-6">
        <PostingsPerAccount ledgerId={ledgerId} />
        <div className="space-y-6">
          <AccountLastEntries ledgerId={ledgerId} />
          <EntriesCountByType ledgerId={ledgerId} />
        </div>
      </div>

      <RelatedLinks
        links={[
          {
            label: t("common.relatedLinks.overview"),
            to: `/ledger/${ledgerOwner}/${ledgerName}`,
          },
          {
            label: t("common.relatedLinks.journal"),
            to: `/ledger/${ledgerOwner}/${ledgerName}/journal`,
          },
          {
            label: t("common.relatedLinks.errors"),
            to: `/ledger/${ledgerOwner}/${ledgerName}/errors`,
          },
        ]}
      />
    </LedgerPage>
  );
}
