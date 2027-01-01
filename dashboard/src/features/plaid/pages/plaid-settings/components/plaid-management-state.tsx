import { Loader2, RefreshCw, Settings } from "lucide-react";
import { Link, useNavigate } from "@tanstack/react-router";
import { Button } from "@/common/components/ui/button";
import { useTranslations } from "@/common/hooks/use-translations";
import { useToast } from "@/common/hooks/use-toast";
import {
  useRefreshBankLists,
  useSyncAllTransactions,
} from "../../../hooks/use-plaid-accounts";
import { useReturnedFocus } from "@/common/hooks/use-returned-focus";
import {
  TransactionReviewTable,
  type ReviewDraft,
} from "../../../components/transaction-review-table";
import { isDraftSessionError } from "@/common/apollo/links/auth-error-link";
import { useEffect, useRef, useState } from "react";
import type { PlaidItem } from "../../../types";
import {
  BANK_LINK_UNREADABLE_TOAST_MS,
  isBankConnectionEnded,
  isBankLinkUnreadable,
  isBankLoginRequired,
} from "../../../utils/bank-refusal-reason";
import { decodeLedgerId } from "@/common/lib/utils/encode";

interface PlaidManagementStateProps {
  items: PlaidItem[];
  ledgerId: string;
  /** This took the place of Get Started, which connected the first bank. */
  connected?: boolean;
  onDraftChange?: (draft: ReviewDraft) => void;
  /** An action found the session ended. Brings the page's request to sign in
   * into view, unless the reader has gone on to something outside `around`. */
  onSignInAsked?: (around?: Element | null) => void;
}

export function PlaidManagementState({
  items,
  ledgerId,
  connected,
  onDraftChange,
  onSignInAsked,
}: PlaidManagementStateProps) {
  const { t } = useTranslations();
  const { toast } = useToast();
  const navigate = useNavigate();
  const refreshBankLists = useRefreshBankLists();
  const { syncAllTransactions, loading: syncing } = useSyncAllTransactions();
  const [isSyncingAll, setIsSyncingAll] = useState(false);
  const syncButton = useRef<HTMLButtonElement>(null);
  useReturnedFocus(syncButton, isSyncingAll || syncing);
  const { ledgerOwner, ledgerName } = decodeLedgerId(ledgerId);

  // Get Started went away with the focus. No bank is named here: this link
  // leads to the new one, unless the reader has moved on (w31-routine/745).
  const manageLink = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    if (connected && document.activeElement === document.body)
      manageLink.current?.focus();
  }, [connected]);

  const handleSyncAll = async () => {
    setIsSyncingAll(true);
    try {
      const { transactionsAdded, institutionsSynced, skippedCount } =
        await syncAllTransactions(ledgerId, items);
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
      const stopped = items.filter(({ status }) => status === "disabled");
      if (skippedCount > stopped.length) {
        toast({
          title: t("plaid.management.toast.syncAllSkipped", {
            count: skippedCount - stopped.length,
          }),
          description: t("plaid.management.manageBanks"),
        });
      }
      if (stopped.length > 0) {
        toast({
          title: t("plaid.management.toast.syncAllStopped", {
            count: stopped.length,
          }),
          description: t("plaid.management.manageBanks"),
        });
      }
      // After the toasts, so that the one of a failed read is not under them.
      await refreshBankLists({ rows: true });
    } catch (error) {
      // A refused sync refreshes too: the server may have marked a bank for
      // Reconnect (its login expired), and the other banks may have synced.
      await refreshBankLists({ rows: true });
      // The page already asks the reader to sign in again.
      if (isDraftSessionError(error))
        return onSignInAsked?.(syncButton.current);
      const unreadable = isBankLinkUnreadable(error);
      const ended = isBankConnectionEnded(error);
      if (unreadable || ended || isBankLoginRequired(error)) {
        // Trying again cannot help: the bank on Manage Banks says what can, if
        // anything.
        toast({
          title: ended
            ? t("plaid.management.toast.syncAllStopped", { count: 1 })
            : t("plaid.management.toast.error"),
          description: unreadable
            ? t("plaid.bankLinkUnreadable")
            : ended
              ? // Why, in the server's words, with which the bank's card begins.
                (error as Error).message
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
      <div className="flex flex-wrap justify-end gap-2">
        <Button
          ref={syncButton}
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
            ref={manageLink}
            to="/ledger/$ledgerOwner/$ledgerName/plaid-connections"
            params={{ ledgerOwner, ledgerName }}
          >
            <Settings className="h-4 w-4" aria-hidden />
            {t("plaid.management.manageBanks")}
          </Link>
        </Button>
      </div>

      <TransactionReviewTable
        ledgerId={ledgerId}
        onDraftChange={onDraftChange}
        onSignInAsked={onSignInAsked}
      />
    </div>
  );
}
