import { Loader2, RefreshCw, Settings } from "lucide-react";
import { Link, useNavigate } from "@tanstack/react-router";
import { Button } from "@/common/components/ui/button";
import { useTranslations } from "@/common/hooks/use-translations";
import { useToast } from "@/common/hooks/use-toast";
import {
  usePlaidItems,
  useUnsyncedTransactions,
  useSyncAllTransactions,
} from "../../../hooks/use-plaid-accounts";
import { TransactionReviewTable } from "../../../components/transaction-review-table";
import { useState } from "react";
import type { PlaidItem } from "../../../types";
import {
  BANK_LINK_UNREADABLE_TOAST_MS,
  isBankLinkUnreadable,
  isBankLoginRequired,
} from "../../../utils/bank-refusal-reason";
import { decodeLedgerId } from "@/common/lib/utils/encode";

interface PlaidManagementStateProps {
  items: PlaidItem[];
  ledgerId: string;
}

export function PlaidManagementState({
  items,
  ledgerId,
}: PlaidManagementStateProps) {
  const { t } = useTranslations();
  const { toast } = useToast();
  const navigate = useNavigate();
  const { refetch: refetchItems } = usePlaidItems(ledgerId);
  const { refetch: refetchTransactions } = useUnsyncedTransactions(ledgerId);
  const { syncAllTransactions, loading: syncing } = useSyncAllTransactions();
  const [isSyncingAll, setIsSyncingAll] = useState(false);
  const { ledgerOwner, ledgerName } = decodeLedgerId(ledgerId);

  const handleSyncAll = async () => {
    try {
      setIsSyncingAll(true);
      let synced: Awaited<ReturnType<typeof syncAllTransactions>>;
      try {
        synced = await syncAllTransactions(ledgerId, items);
      } finally {
        // A refused sync refreshes too: the server may have marked a bank for
        // Reconnect (its login expired), and the other banks may have synced.
        await Promise.all([refetchItems(), refetchTransactions()]);
      }
      const { transactionsAdded, institutionsSynced, skippedCount } = synced;
      // Two independent counts: each fragment takes its own plural form, and
      // the sentence around them stays free to order them per language.
      const transactions = t("plaid.management.toast.syncAllTransactionsPart", {
        count: transactionsAdded,
      });
      const banks = t("plaid.management.toast.syncAllBanksPart", {
        count: institutionsSynced,
      });
      toast({
        title: t("plaid.management.toast.syncAllComplete"),
        description: t("plaid.management.toast.syncAllCompleteDescription", {
          transactions,
          banks,
        }),
      });
      if (skippedCount > 0) {
        toast({
          title: t("plaid.management.toast.syncAllSkipped", {
            count: skippedCount,
          }),
          description: t("plaid.management.manageBanks"),
        });
      }
    } catch (error) {
      const unreadable = isBankLinkUnreadable(error);
      if (unreadable || isBankLoginRequired(error)) {
        // Trying again cannot help: only Disconnect or Reconnect Bank on
        // Manage Banks can.
        toast({
          title: t("plaid.management.toast.error"),
          description: unreadable
            ? t("plaid.bankLinkUnreadable")
            : t("plaid.management.toast.syncLoginRequiredDescription"),
          variant: "destructive",
          duration: unreadable ? BANK_LINK_UNREADABLE_TOAST_MS : undefined,
          action: {
            label: t("plaid.management.manageBanks"),
            onClick: () =>
              void navigate({
                to: "/ledger/$ledgerOwner/$ledgerName/plaid-connections",
                params: { ledgerOwner, ledgerName },
              }),
          },
        });
      } else {
        toast({
          title: t("plaid.management.toast.error"),
          description: t("plaid.management.toast.syncAllFailedDescription"),
          variant: "destructive",
        });
      }
    } finally {
      setIsSyncingAll(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex justify-end gap-2">
        <Button
          variant="outline"
          size="sm"
          onClick={() => void handleSyncAll()}
          disabled={isSyncingAll || syncing || items.length === 0}
        >
          {isSyncingAll || syncing ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              {t("plaid.management.syncing")}
            </>
          ) : (
            <>
              <RefreshCw className="h-4 w-4" />
              {t("plaid.management.sync")}
            </>
          )}
        </Button>
        <Button asChild variant="outline" size="sm">
          <Link
            to="/ledger/$ledgerOwner/$ledgerName/plaid-connections"
            params={{ ledgerOwner, ledgerName }}
          >
            <Settings className="h-4 w-4" aria-hidden />
            {t("plaid.management.manageBanks")}
          </Link>
        </Button>
      </div>

      <TransactionReviewTable ledgerId={ledgerId} />
    </div>
  );
}
