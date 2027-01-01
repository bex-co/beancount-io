import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/common/components/ui/card";
import { Button } from "@/common/components/ui/button";
import { Checkbox } from "@/common/components/ui/checkbox";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/common/components/ui/table";
import { Input } from "@/common/components/ui/input";
import { TransactionFilterStatus } from "@/common/components/transaction-filter-status";
import {
  Alert,
  AlertDescription,
  AlertTitle,
} from "@/common/components/ui/alert";
import { Skeleton } from "@/common/components/ui/skeleton";
import { ReadErrorAction } from "@/common/components/read-error-action";
import { ReportErrorState } from "@/common/components/state-components";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/common/components/ui/alert-dialog";
import {
  useUnsyncedTransactions,
  usePlaidAccountsForLedger,
  useSuggestPlaidCategories,
  useSubmitPlaidTransactions,
  useDeletePlaidTransactions,
} from "../hooks/use-plaid-accounts";
import { useReturnedFocus } from "@/common/hooks/use-returned-focus";
import {
  AccountCombobox,
  SourceFileCombobox,
} from "@/common/components/ledger-comboboxes";
import {
  ALL_FILTER,
  TransactionFilterSelect,
  TransactionMultiFilterSelect,
  type FilterOption,
} from "./transaction-filter-select";
import {
  Loader2,
  Upload,
  AlertCircle,
  CopyCheck,
  Sparkles,
  Search,
  Trash2,
} from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { useRouter } from "@tanstack/react-router";
import { useToast } from "@/common/hooks/use-toast";
import { useTranslations } from "@/common/hooks/use-translations";
import { usePendingAction } from "@/common/hooks/use-pending-action";
import { isDraftSessionError } from "@/common/apollo/links/auth-error-link";
import { useQueryRetry } from "@/common/hooks/use-query-retry";
import { useRefreshFailedToast } from "@/common/hooks/use-refresh-failed-toast";
import {
  getErrorMessageKey,
  mayHaveBeenWritten,
  useErrorMessage,
} from "@/common/lib/errors/error-message";
import { restoreFocusOnDialogClose } from "@/common/lib/focus/restore-focus-on-dialog-close";
import { ledgerDateFormat } from "@/common/lib/format/ledger-date";
import { useStaysOnPage } from "@/common/lib/router/leave-question";
import { decodeLedgerId } from "@/common/lib/utils/encode";
import { Amount } from "@/common/components/amount";
import { BulkTargetPopover } from "./bulk-target-popover";
import {
  readBankWriteRefusal,
  rowsGoneReason,
  type PossibleDuplicate,
  type RefusalNames,
} from "../utils/bank-write-refusal";

const SKELETON_ROWS = 5;

/** The least confidence AI Fill fills a target with, as Smart Import (w4/324). */
const MIN_AI_FILL_CONFIDENCE = 0.5;

/** The most rows a refusal names before it counts the rest. */
const MAX_NAMED_ROWS = 10;

/** How long a toast says why a write failed: a few sentences, on a page where
 * the reader is busy with something else. */
const LEFT_PAGE_TOAST_MS = 30_000;

/** What the page says of a write that failed. `open` follows the reason when
 * the write may have been made all the same. */
const SUBMIT_FAILURE = {
  title: "plaid.transactionReview.toast.submissionFailed",
  fallback: "plaid.transactionReview.toast.submissionFailedDescription",
  open: "plaid.transactionReview.toast.submissionUnconfirmed",
};
const DELETE_FAILURE: typeof SUBMIT_FAILURE = {
  title: "plaid.transactionReview.toast.deletionFailed",
  fallback: "plaid.transactionReview.toast.deletionFailedDescription",
  open: "plaid.transactionReview.toast.deletionUnconfirmed",
};

/**
 * Column sizing. The table fills its card and scrolls sideways only once the
 * columns reach these floors; `min-w-max` used to size every column to its
 * longest text instead, so one long bank description pushed the account
 * pickers off screen. The body's `overflow-wrap: anywhere` lets any wrapping
 * text shrink to a single letter, so each column states the width it must keep.
 */
const COLUMN = {
  select: "w-12 min-w-12",
  /** Merchant over the bank's description: the one column that gives way. */
  transaction: "min-w-40 max-w-80",
  account: "w-[220px] min-w-[220px]",
} as const;

/** What leaving would lose now: accounts the reader chose for rows still in the
 * list, those that stay if the Submit or Delete under way is refused, or the
 * suggestions that AI Fill is waiting for. */
export type ReviewDraft = "changed" | "saving" | "reading" | null;

interface TransactionReviewTableProps {
  /** Omit (or pass null) to review unsynced transactions across every mapped account in the ledger. */
  accountId?: string | null;
  ledgerId: string;
  /** Tells the page what it has to ask about before the reader leaves it. */
  onDraftChange?: (draft: ReviewDraft) => void;
  /** An action found the session ended. Brings the page's request to sign in
   * into view, unless the reader has gone on to something outside `around`. */
  onSignInAsked?: (around?: Element | null) => void;
}

export function TransactionReviewTable({
  accountId,
  ledgerId,
  onDraftChange,
  onSignInAsked,
}: TransactionReviewTableProps) {
  const { t, i18n } = useTranslations();
  const { transactions, hasList, loading, error, refetch } =
    useUnsyncedTransactions(ledgerId, accountId);
  // Filter options come from the ledger's persisted accounts, not the fetched
  // rows, so an account with nothing left to review still appears. Backed by
  // the same query that feeds the rows themselves, so the two cannot drift.
  const {
    accounts: ledgerAccounts,
    hasList: hasAccounts,
    loading: accountsLoading,
    error: accountsError,
    refetch: refetchAccounts,
  } = usePlaidAccountsForLedger(ledgerId);
  const rowsRead = useQueryRetry(
    error,
    refetch,
    JSON.stringify([ledgerId, accountId]),
  );
  const accountsRead = useQueryRetry(accountsError, refetchAccounts, ledgerId);
  /** One Try Again for both reads: a dropped connection fails them together. */
  const retryFailedReads = () => {
    if (rowsRead.failure) rowsRead.retry();
    if (accountsRead.failure) accountsRead.retry();
  };
  // An empty list too: the rows a failed read missed would look like none.
  useRefreshFailedToast(
    (hasList ? error : undefined) ?? (hasAccounts ? accountsError : undefined),
    retryFailedReads,
    { reading: (loading && hasList) || (accountsLoading && hasAccounts) },
  );
  // Try Again on the accounts, whose error has no link to sign in.
  const accountsSignedOut =
    !hasAccounts && isDraftSessionError(accountsError) ? accountsError : null;
  const askAfterAccounts = useEffectEvent(() =>
    onSignInAsked?.(cardRef.current),
  );
  useEffect(() => {
    if (accountsSignedOut) askAfterAccounts();
  }, [accountsSignedOut]);
  const { suggestCategories, loading: aiLoading } = useSuggestPlaidCategories();
  const aiFillButton = useRef<HTMLButtonElement>(null);
  useReturnedFocus(aiFillButton, aiLoading);
  const staysOnPage = useStaysOnPage();
  const { submitTransactions, refreshLedger } = useSubmitPlaidTransactions();
  const { deleteTransactions } = useDeletePlaidTransactions();
  // One write at a time, each handing focus back to the control that started
  // it when it fails. While either runs nothing in the table can change, so
  // the accounts sent are the accounts shown (w5/1412).
  const submitAction = usePendingAction();
  const deleteAction = usePendingAction();
  const submitting = submitAction.pending;
  const deleting = deleteAction.pending;
  const writing = submitting || deleting;
  /** The last refused Submit's reason, shown beside Submit until the next try. */
  const [submitFailure, setSubmitFailure] = useState<string | null>(null);
  /** The Delete confirmation stays open, busy, until its request settles. */
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteFailure, setDeleteFailure] = useState<string | null>(null);
  /** The rows that the server has asked about, by `transactionId`, each with the
   * entry it looks like, if the ledger was checked (w31-routine/779). Nothing is
   * asked again of a row that the reader sends all the same. */
  const [lookalikes, setLookalikes] = useState<
    ReadonlyMap<string, PossibleDuplicate>
  >(new Map());
  const cardRef = useRef<HTMLDivElement>(null);
  const deleteTriggerRef = useRef<HTMLButtonElement>(null);

  const [selection, setSelectedIds] = useState<Set<string>>(new Set());
  // A row that left the list is no longer selected: nothing on screen could
  // clear it, and Submit would keep asking for its accounts (w31-routine/684).
  const selectedIds = new Set(
    transactions.flatMap(({ id }) => (selection.has(id) ? [id] : [])),
  );
  const [targetAccounts, setTargetAccounts] = useState<Map<string, string>>(
    new Map(),
  );
  /** The targets AI Fill last filled in, which one click brings back. */
  const [suggestedTargets, setSuggestedTargets] = useState<
    ReadonlyMap<string, string>
  >(new Map());
  const [sourceAccountOverrides, setSourceAccountOverrides] = useState<
    Map<string, string>
  >(new Map());
  const [searchQuery, setSearchQuery] = useState("");
  /** Plaid item id of the bank the table is narrowed to; ALL_FILTER means no
   * filter. An item id, not an institution name — two banks can share a name.
   * Never a ledger account. */
  const [bankFilter, setBankFilter] = useState(ALL_FILTER);
  /** Bank accounts (Plaid account ids) the table is narrowed to. Several can be
   * active at once; empty means no filter. */
  const [accountFilters, setAccountFilters] = useState<string[]>([]);
  /** Empty lets the ledger's own options route each row by its date. */
  const [targetFile, setTargetFile] = useState("");
  const { toast } = useToast();
  const router = useRouter({ warn: false });
  const formatError = useErrorMessage();
  /** Whether this table can still show why a write failed. */
  const onScreen = useRef(true);
  useEffect(() => {
    onScreen.current = true;
    return () => {
      onScreen.current = false;
    };
  }, []);
  // The targets as last rendered, for an AI answer that arrives after the
  // reader changed some (w4/323).
  const targetAccountsRef = useRef(targetAccounts);
  useEffect(() => {
    targetAccountsRef.current = targetAccounts;
  });

  // Ticked rows, suggestions left as they are, the filters and the file cost a
  // click to get back: only accounts the reader chose are asked about, also
  // those of rows that a filter hides (w31-routine/700). Suggestions still on
  // their way would be lost for good (w31-routine/746).
  const hasChosenAccounts = transactions.some(({ id, ledgerAccount }) => {
    const target = targetAccounts.get(id);
    const source = sourceAccountOverrides.get(id);
    return (
      Boolean(target && target !== suggestedTargets.get(id)) ||
      Boolean(source && source !== ledgerAccount)
    );
  });
  const draft: ReviewDraft =
    hasChosenAccounts && writing
      ? "saving"
      : aiLoading
        ? "reading"
        : hasChosenAccounts
          ? "changed"
          : null;
  useEffect(() => {
    onDraftChange?.(draft);
    return () => onDraftChange?.(null);
  }, [draft, onDraftChange]);

  /** After a write took these rows. The others stay as they are, also selected. */
  const clearWrittenRows = (written: ReadonlySet<string>) => {
    const withoutWritten = (accounts: Map<string, string>) =>
      new Map([...accounts].filter(([id]) => !written.has(id)));
    setSelectedIds(new Set([...selectedIds].filter((id) => !written.has(id))));
    setTargetAccounts(withoutWritten);
    setSourceAccountOverrides(withoutWritten);
  };

  const rowName = (tx: (typeof transactions)[number]) =>
    `${tx.merchantName || tx.name} (${formatDate(tx.date)})`;

  const refusalNames: RefusalNames = {
    row: (transactionId) => {
      const tx = transactions.find(
        (row) => row.transactionId === transactionId,
      );
      return tx && rowName(tx);
    },
    account: (plaidAccountId) =>
      ledgerAccounts.find((account) => account.id === plaidAccountId)
        ?.accountName,
    list: (rows, every) => {
      const rest = every ? 0 : rows.length - MAX_NAMED_ROWS;
      return new Intl.ListFormat(i18n.language).format(
        rest > 0
          ? [
              ...rows.slice(0, MAX_NAMED_ROWS),
              t("plaid.transactionReview.refusal.moreRows", { count: rest }),
            ]
          : rows,
      );
    },
  };

  /**
   * Why a Submit or Delete of the selected rows failed, naming the rows or the
   * account it is about. When some of the rows have left the server's list, it
   * is read again first: they go, everything else stays as the reader set it,
   * and the next try goes through (w31-routine/684). `selectionGone` when that
   * left nothing selected.
   */
  const explainWriteFailure = async (
    err: unknown,
    { fallback, open }: typeof SUBMIT_FAILURE,
  ) => {
    const refusal = readBankWriteRefusal(err, refusalNames);
    if (!refusal) {
      const reason = formatError(err, fallback);
      return {
        message: mayHaveBeenWritten(err) ? `${reason}\n${t(open)}` : reason,
        selectionGone: false,
        possibleDuplicates: [],
      };
    }
    const { reasons, possibleDuplicates = [] } = refusal;
    let selectionGone = false;
    if (refusal.listOutdated) {
      const listed = await refetch()
        .then(({ data }) => data?.getUnsyncedPlaidTransactions)
        .catch(() => undefined);
      const sent = transactions.filter((tx) => selectedIds.has(tx.id));
      const gone = listed
        ? sent.filter((tx) => !listed.some(({ id }) => id === tx.id))
        : [];
      if (gone.length > 0) {
        if (reasons.length === 0)
          reasons.push(rowsGoneReason(gone.map(rowName), refusalNames));
        selectionGone = gone.length === sent.length;
        if (!selectionGone && onScreen.current)
          reasons.push({
            key: "plaid.transactionReview.refusal.othersKept",
            values: {},
          });
      }
    }
    return {
      message:
        reasons.map(({ key, values }) => t(key, values)).join("\n") ||
        // The list could not be read, which the next try does again.
        (possibleDuplicates.length > 0 ? "" : t(fallback)),
      selectionGone,
      possibleDuplicates,
    };
  };

  /**
   * Says why a write failed once the page was left, where no table or dialog
   * can. The button names the page that the words are about, and leads back
   * to it (w31-routine/712).
   */
  const reportAfterLeaving = (title: string, message: string) => {
    const { ledgerOwner, ledgerName } = decodeLedgerId(ledgerId);
    toast({
      title: t(title),
      description: message,
      variant: "destructive",
      duration: LEFT_PAGE_TOAST_MS,
      action: {
        label: t("plaid.sidebar.label"),
        onClick: () =>
          void router?.navigate({
            to: "/ledger/$ledgerOwner/$ledgerName/link",
            params: { ledgerOwner, ledgerName },
          }),
      },
    });
  };

  const getSourceAccount = (transaction: {
    id: string;
    ledgerAccount?: string | null;
  }) =>
    sourceAccountOverrides.get(transaction.id) ??
    transaction.ledgerAccount ??
    "";

  /** Only ever adds or removes the rows currently on screen — selections hidden
   * by a filter keep their state (and their assigned accounts). */
  const handleSelectAll = (checked: boolean) => {
    const newSelected = new Set(selectedIds);
    filteredTransactions.forEach((transaction) => {
      if (checked) {
        newSelected.add(transaction.id);
      } else {
        newSelected.delete(transaction.id);
      }
    });
    setSelectedIds(newSelected);
  };

  const handleBankFilterChange = (value: string) => {
    setBankFilter(value);
    // Account options are scoped to the bank, so the old picks can't survive.
    setAccountFilters([]);
  };

  const clearFilters = () => {
    setSearchQuery("");
    setBankFilter(ALL_FILTER);
    setAccountFilters([]);
  };

  const handleSelectOne = (id: string, checked: boolean) => {
    const newSelected = new Set(selectedIds);
    if (checked) {
      newSelected.add(id);
    } else {
      newSelected.delete(id);
    }
    setSelectedIds(newSelected);
  };

  const handleAICategorize = async () => {
    const stays = staysOnPage();
    // Targets as AI Fill found them. A target the reader picks, or applies
    // with Set for selected, while the suggestions are pending is theirs: a
    // suggestion fills only a row still holding what it held then (w4/323).
    const requested = targetAccounts;
    // The server names each suggestion's row by its transactionId; a position
    // would point into the queue as the server read it, which can hold rows
    // this page has not loaded (w5/1411).
    const rowIdByTransactionId = new Map(
      transactions.map((tx) => [tx.transactionId, tx.id]),
    );
    try {
      const suggestions = await suggestCategories(ledgerId, accountId);

      const current = targetAccountsRef.current;
      const filled = new Map<string, string>();
      for (const suggestion of suggestions) {
        const rowId =
          suggestion.transactionId &&
          rowIdByTransactionId.get(suggestion.transactionId);
        if (
          !rowId ||
          suggestion.confidence < MIN_AI_FILL_CONFIDENCE ||
          (current.get(rowId) ?? "") !== (requested.get(rowId) ?? "")
        )
          continue;
        filled.set(rowId, suggestion.targetAccount);
      }
      if (filled.size > 0) {
        setTargetAccounts(new Map([...current, ...filled]));
        setSuggestedTargets((earlier) => new Map([...earlier, ...filled]));
      }

      if (!(await stays())) return;
      // The rows actually filled, as Smart Import reports them (w4/324).
      toast({
        title: t("plaid.transactionReview.toast.categorizationComplete"),
        description:
          filled.size > 0
            ? t(
                "plaid.transactionReview.toast.categorizationCompleteDescription",
                { count: filled.size },
              )
            : t("plaid.transactionReview.toast.categorizationNoneApplied"),
      });
    } catch (err) {
      // Leaving ended it.
      if (!(await stays())) return;
      // The page already asks the reader to sign in again.
      if (isDraftSessionError(err))
        return onSignInAsked?.(aiFillButton.current);
      toast({
        title: t("plaid.transactionReview.toast.categorizationFailed"),
        // A spent AI allowance or an unconfigured model answers the same way
        // every time, so say why instead of asking for another try.
        description: formatError(
          err,
          "plaid.transactionReview.toast.categorizationFailedDescription",
        ),
        variant: "destructive",
      });
    }
  };

  /** What to do about rows that may be in the ledger: compare them, or submit
   * again where the ledger could not be checked (w31-routine/781). */
  const duplicatesAdvice = (rows: readonly PossibleDuplicate[]) => [
    ...(rows.some(({ notChecked }) => !notChecked)
      ? [t("plaid.transactionReview.duplicates.description")]
      : []),
    ...(rows.some(({ notChecked }) => notChecked)
      ? [t("plaid.transactionReview.duplicates.notCheckedDescription")]
      : []),
  ];

  /** Submits the selected rows, or `only` some of them. `allowDuplicates`: also
   * those that look like an entry, as far as the reader has been shown which. */
  const handleSubmit = ({
    only = selectedIds,
    allowDuplicates = false,
  }: { only?: ReadonlySet<string>; allowDuplicates?: boolean } = {}) => {
    if (selectedIds.size === 0) {
      toast({
        title: t("plaid.transactionReview.toast.noTransactionsSelected"),
        description: t(
          "plaid.transactionReview.toast.noTransactionsSelectedDescription",
        ),
        variant: "destructive",
      });
      return;
    }

    // Validate selected transactions have both a source and a target account.
    // Filters only hide rows — everything selected is submitted, visible or not.
    const selectedTransactions = transactions
      .filter((tx) => only.has(tx.id))
      .map((transaction) => ({
        transactionId: transaction.transactionId,
        targetAccount: targetAccounts.get(transaction.id) || "",
        sourceAccount: getSourceAccount(transaction),
        ...(allowDuplicates &&
          lookalikes.has(transaction.transactionId) && {
            allowDuplicate: true as const,
          }),
      }))
      .filter((tx) => tx.targetAccount !== "" && tx.sourceAccount !== "");

    // Check for missing accounts
    const missingCount = only.size - selectedTransactions.length;
    if (missingCount > 0) {
      toast({
        title: t("plaid.transactionReview.toast.missingTargetAccounts"),
        description: t(
          "plaid.transactionReview.toast.missingTargetAccountsDescription",
          { count: missingCount },
        ),
        variant: "destructive",
      });
      return;
    }

    setSubmitFailure(null);
    void submitAction.run(async () => {
      try {
        const result = await submitTransactions(
          ledgerId,
          selectedTransactions,
          targetFile || undefined,
        );
        toast({
          title: t("plaid.transactionReview.toast.transactionsSubmitted"),
          description: t(
            "plaid.transactionReview.toast.transactionsSubmittedDescription",
            { count: result?.addedCount || 0 },
          ),
        });

        clearWrittenRows(only);
        setTargetFile("");
        void refetch();
        return true;
      } catch (err) {
        // The page already asks the reader to sign in again.
        if (onScreen.current && isDraftSessionError(err)) {
          onSignInAsked?.(cardRef.current);
          return false;
        }
        const { message, possibleDuplicates } = await explainWriteFailure(
          err,
          SUBMIT_FAILURE,
        );
        if (onScreen.current) {
          // Every selection and account stays as it was, so the reader fixes
          // the rows the refusal names and submits again.
          setSubmitFailure(message || null);
          const sent = new Set(
            selectedTransactions.map(({ transactionId }) => transactionId),
          );
          setLookalikes(
            (earlier) =>
              new Map([
                ...[...earlier].filter(([id]) => !sent.has(id)),
                ...possibleDuplicates.map(
                  (one) => [one.transactionId, one] as const,
                ),
              ]),
          );
        } else {
          // The Journal, where the message sends the reader, may be on screen
          // from before the write.
          if (mayHaveBeenWritten(err)) refreshLedger();
          const question = possibleDuplicates.length > 0 && [
            t("plaid.transactionReview.duplicates.title", {
              count: possibleDuplicates.length,
            }),
            ...duplicatesAdvice(possibleDuplicates),
          ];
          reportAfterLeaving(
            SUBMIT_FAILURE.title,
            [message, question || []].flat().filter(Boolean).join("\n"),
          );
        }
        return false;
      }
    });
  };

  const handleDelete = () => {
    // Like submit, this covers every selected row, including ones the filters
    // currently hide.
    const idsToDelete = Array.from(selectedIds)
      .map((id) => transactions.find((tx) => tx.id === id)?.transactionId)
      .filter((transactionId): transactionId is string =>
        Boolean(transactionId),
      );

    setDeleteFailure(null);
    void deleteAction.run(async () => {
      try {
        const result = await deleteTransactions(ledgerId, idsToDelete);
        setDeleteOpen(false);
        toast({
          title: t("plaid.transactionReview.toast.transactionsDeleted"),
          description: t(
            "plaid.transactionReview.toast.transactionsDeletedDescription",
            { count: result?.deletedCount || 0 },
          ),
        });

        clearWrittenRows(selectedIds);
        void refetch();
        return true;
      } catch (err) {
        if (onScreen.current && isDraftSessionError(err)) {
          // The page asks the reader to sign in again, under this dialog.
          setDeleteOpen(false);
          onSignInAsked?.();
          return false;
        }
        const { message, selectionGone } = await explainWriteFailure(
          err,
          DELETE_FAILURE,
        );
        if (!onScreen.current) {
          reportAfterLeaving(DELETE_FAILURE.title, message);
        } else if (selectionGone) {
          // Nothing is left to confirm.
          setDeleteOpen(false);
          toast({
            title: t(DELETE_FAILURE.title),
            description: message,
            variant: "destructive",
          });
        } else {
          // The confirmation stays open on the rows still there, saying why.
          setDeleteFailure(message);
        }
        return false;
      }
    });
  };

  /** Each account's mapped currency, the one booking writes the row in. */
  const currencyByAccountId = new Map(
    ledgerAccounts.map((account) => [account.id, account.currency]),
  );

  // The units booking will write: two decimals in the mapped currency. The
  // number stands alone while that currency is unknown (w31-routine/691).
  const formatAmount = (amount: string, plaidAccountId: string) => {
    const number = Math.abs(parseFloat(amount)).toFixed(2);
    const currency = currencyByAccountId.get(plaidAccountId);
    return currency ? `${number} ${currency}` : number;
  };

  // Booking keeps the UTC calendar day, so read it back in UTC.
  const transactionDateFormat = ledgerDateFormat(i18n.language, {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
  const formatDate = (dateString: string) => {
    const date = new Date(dateString);
    return Number.isNaN(date.getTime())
      ? date.toString()
      : transactionDateFormat.format(date);
  };

  /** Which bank each account belongs to, so rows can be matched on item id
   * rather than on the institution name they happen to carry. */
  const itemIdByAccountId = new Map(
    ledgerAccounts.map((account) => [account.id, account.plaidItemId]),
  );

  // Keyed by plaidItemId, never by institutionName: two connections can carry
  // the same bank name, and merging them would mix their rows.
  const bankOptions: FilterOption[] = Array.from(
    ledgerAccounts
      .reduce((byItemId, account) => {
        if (!byItemId.has(account.plaidItemId)) {
          byItemId.set(account.plaidItemId, account.institutionName);
        }
        return byItemId;
      }, new Map<string, string>())
      .entries(),
    ([value, label]) => ({ value, label }),
  ).sort((a, b) => a.label.localeCompare(b.label));

  /** A filter value that no longer exists — say the account was removed through
   * Manage accounts while this page was open — has to stop filtering rather
   * than hide everything. */
  const activeBank = bankOptions.some((option) => option.value === bankFilter)
    ? bankFilter
    : ALL_FILTER;

  const accountOptions: FilterOption[] = ledgerAccounts
    .filter(
      (account) =>
        activeBank === ALL_FILTER || account.plaidItemId === activeBank,
    )
    .map((account) => {
      // The mask disambiguates two accounts a bank labelled the same way.
      const name = account.accountName;
      return {
        value: account.id,
        label:
          activeBank === ALL_FILTER
            ? `${account.institutionName} · ${name}`
            : name,
      };
    })
    .sort((a, b) => a.label.localeCompare(b.label));

  /** Same staleness guard, per picked account. */
  const activeAccounts = accountFilters.filter((accountId) =>
    accountOptions.some((option) => option.value === accountId),
  );

  const accountFilterLabel =
    activeAccounts.length === 0
      ? t("plaid.transactionReview.allAccounts")
      : activeAccounts.length === 1
        ? (accountOptions.find((option) => option.value === activeAccounts[0])
            ?.label ?? "")
        : t("plaid.transactionReview.accountsSelected", {
            count: activeAccounts.length,
          });

  // Filter transactions by bank, bank account(s), and search query
  const searchTerm = searchQuery.trim().toLowerCase();
  const filteredTransactions = transactions.filter((tx) => {
    if (
      activeBank !== ALL_FILTER &&
      // A row whose account is missing from the account list — the two queries
      // caught mid-update — can't be attributed to a bank, so it doesn't match.
      // Self-heals on the next refetch.
      itemIdByAccountId.get(tx.plaidAccountId) !== activeBank
    ) {
      return false;
    }
    if (
      activeAccounts.length > 0 &&
      !activeAccounts.includes(tx.plaidAccountId)
    ) {
      return false;
    }
    if (!searchTerm) return true;
    return (
      tx.name.toLowerCase().includes(searchTerm) ||
      Boolean(tx.merchantName?.toLowerCase().includes(searchTerm))
    );
  });

  const hasActiveFilters =
    searchTerm !== "" || activeBank !== ALL_FILTER || activeAccounts.length > 0;

  /** Filters only change what's on screen: submit and delete still act on every
   * selected row, so hidden selections are counted and flagged, not dropped. */
  const visibleSelectedCount = filteredTransactions.filter((tx) =>
    selectedIds.has(tx.id),
  ).length;
  const hiddenSelectedCount = selectedIds.size - visibleSelectedCount;

  /** The selected rows that look like an entry, and the others. */
  const selectedLookalikes = transactions.filter(
    (tx) => selectedIds.has(tx.id) && lookalikes.has(tx.transactionId),
  );
  const selectedOthers = new Set(
    transactions.flatMap((tx) =>
      selectedIds.has(tx.id) && !lookalikes.has(tx.transactionId)
        ? [tx.id]
        : [],
    ),
  );

  // Count selected transactions missing a source and/or target account
  const missingTargetAccountsCount = transactions.filter(
    (tx) =>
      selectedIds.has(tx.id) &&
      ((targetAccounts.get(tx.id) || "") === "" || getSourceAccount(tx) === ""),
  ).length;

  // Before the loading view, so that Try Again stays in place while it reads.
  if (rowsRead.failure && !hasList) {
    return (
      <ReportErrorState
        error={rowsRead.failure}
        onRetry={retryFailedReads}
        retrying={rowsRead.retrying}
      />
    );
  }

  if (loading) {
    return (
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <div className="space-y-2">
              <Skeleton className="h-5 w-40" />
              <Skeleton className="h-4 w-56" />
            </div>
            <div className="flex items-center gap-2">
              <Skeleton className="h-10 w-[280px]" />
              <Skeleton className="h-9 w-32" />
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <div className="flex flex-wrap items-center gap-3 mb-4">
            <Skeleton className="h-9 min-w-56 flex-1" />
            <Skeleton className="h-9 w-45" />
            <Skeleton className="h-9 w-45" />
          </div>

          <div className="rounded-md border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className={COLUMN.select}>
                    <Skeleton className="h-4 w-4" />
                  </TableHead>
                  <TableHead>
                    <Skeleton className="h-4 w-16" />
                  </TableHead>
                  <TableHead>
                    <Skeleton className="h-4 w-16" />
                  </TableHead>
                  <TableHead className={COLUMN.transaction}>
                    <Skeleton className="h-4 w-24" />
                  </TableHead>
                  <TableHead className="text-end">
                    <Skeleton className="h-4 w-16 ml-auto" />
                  </TableHead>
                  <TableHead className={COLUMN.account}>
                    <Skeleton className="h-4 w-28" />
                  </TableHead>
                  <TableHead className={COLUMN.account}>
                    <Skeleton className="h-4 w-28" />
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {Array.from({ length: SKELETON_ROWS }).map((_, i) => (
                  <TableRow key={i}>
                    <TableCell>
                      <Skeleton className="h-4 w-4" />
                    </TableCell>
                    <TableCell>
                      <Skeleton className="h-4 w-20" />
                    </TableCell>
                    <TableCell>
                      <Skeleton className="h-4 w-24" />
                    </TableCell>
                    <TableCell>
                      <Skeleton className="h-4 w-32" />
                      <Skeleton className="mt-1 h-3 w-36" />
                    </TableCell>
                    <TableCell className="text-end">
                      <Skeleton className="h-4 w-16 ml-auto" />
                    </TableCell>
                    <TableCell>
                      <Skeleton className="h-8 w-full" />
                    </TableCell>
                    <TableCell>
                      <Skeleton className="h-8 w-full" />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>
    );
  }

  /** The ledger's answer to the last Submit, until the next attempt. */
  const submitFailureAlert = submitFailure && (
    <Alert variant="destructive" role="alert" className="mb-4">
      <AlertCircle className="h-4 w-4" />
      <AlertTitle>
        {t("plaid.transactionReview.toast.submissionFailed")}
      </AlertTitle>
      <AlertDescription className="whitespace-pre-line">
        {submitFailure}
      </AlertDescription>
    </Alert>
  );

  if (transactions.length === 0) {
    return (
      <Card>
        <CardContent className="pt-6">
          {submitFailureAlert}
          <div className="flex flex-col items-center justify-center py-8 text-center">
            <AlertCircle className="h-12 w-12 text-muted-foreground mb-4" />
            <h3 className="text-lg font-semibold mb-2">
              {t("plaid.transactionReview.noPendingTitle")}
            </h3>
            <p className="text-sm text-muted-foreground">
              {t("plaid.transactionReview.noPendingDescription")}
            </p>
          </div>
        </CardContent>
      </Card>
    );
  }

  const allSelected =
    visibleSelectedCount === filteredTransactions.length &&
    filteredTransactions.length > 0;
  const someSelected =
    visibleSelectedCount > 0 &&
    visibleSelectedCount < filteredTransactions.length;

  return (
    // Focusable, so a write's disabled button parks focus here, not on the
    // page, and a landed write leaves it on the table (usePendingAction).
    <Card ref={cardRef} tabIndex={-1} className="outline-none">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <CardTitle>
              <h2>{t("plaid.transactionReview.title")}</h2>
            </CardTitle>
            <CardDescription>
              {t("plaid.transactionReview.description", {
                count: transactions.length,
              })}
            </CardDescription>
          </div>
          <div className="flex w-full min-w-0 flex-wrap items-center gap-2 sm:w-auto">
            {/* The placeholder carries the field's purpose — it doubles as the
                accessible name, since Combobox takes no aria-label. */}
            <div className="w-full min-w-0 sm:w-70">
              <SourceFileCombobox
                ledgerId={ledgerId}
                value={targetFile}
                onValueChange={setTargetFile}
                placeholder={t("plaid.transactionReview.selectFilePlaceholder")}
                disabled={writing}
              />
            </div>
            <AlertDialog
              open={deleteOpen}
              onOpenChange={(open) => {
                // Escape and Cancel wait for a pending delete to settle.
                if (deleting) return;
                setDeleteOpen(open);
                if (open) setDeleteFailure(null);
              }}
            >
              <AlertDialogTrigger asChild>
                <Button
                  ref={deleteTriggerRef}
                  variant="outline"
                  disabled={selectedIds.size === 0 || writing}
                >
                  {deleting ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      {t("plaid.transactionReview.deleting")}
                    </>
                  ) : (
                    <>
                      <Trash2 className="h-4 w-4" />
                      {t("plaid.transactionReview.delete")}
                    </>
                  )}
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent
                onCloseAutoFocus={(event) => {
                  // A landed delete clears the selection, which disables the
                  // Delete that opened this: focus goes to the table instead.
                  const opener = deleteTriggerRef.current;
                  restoreFocusOnDialogClose(
                    event,
                    opener?.disabled ? null : opener,
                    cardRef.current,
                  );
                }}
              >
                <AlertDialogHeader>
                  <AlertDialogTitle>
                    {t("plaid.transactionReview.deleteConfirmTitle")}
                  </AlertDialogTitle>
                  <AlertDialogDescription>
                    {t("plaid.transactionReview.deleteConfirmDescription", {
                      count: selectedIds.size,
                    })}
                  </AlertDialogDescription>
                </AlertDialogHeader>
                {deleteFailure && (
                  <Alert variant="destructive" role="alert">
                    <AlertCircle className="h-4 w-4" />
                    <AlertTitle>
                      {t("plaid.transactionReview.toast.deletionFailed")}
                    </AlertTitle>
                    <AlertDescription className="whitespace-pre-line">
                      {deleteFailure}
                    </AlertDescription>
                  </Alert>
                )}
                <AlertDialogFooter>
                  <AlertDialogCancel disabled={deleting}>
                    {t("common.cancel")}
                  </AlertDialogCancel>
                  <Button
                    variant="destructive"
                    onClick={handleDelete}
                    disabled={selectedIds.size === 0 || deleting}
                  >
                    {deleting ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        {t("plaid.transactionReview.deleting")}
                      </>
                    ) : (
                      t("plaid.transactionReview.delete")
                    )}
                  </Button>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
            <Button
              onClick={() => handleSubmit()}
              disabled={selectedIds.size === 0 || writing}
            >
              {submitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  {t("plaid.transactionReview.submitting")}
                </>
              ) : (
                <>
                  <Upload className="h-4 w-4" />
                  {t("plaid.transactionReview.submit")}
                </>
              )}
            </Button>
          </div>
        </div>
      </CardHeader>
      <CardContent>
        {accountsRead.failure && !hasAccounts && (
          <Alert variant="destructive" className="mb-4">
            <AlertCircle className="h-4 w-4" />
            <AlertDescription>
              <p>{t("plaid.transactionReview.accountsUnread")}</p>
              <p>{t(getErrorMessageKey(accountsRead.failure))}</p>
              <ReadErrorAction
                error={accountsRead.failure}
                onRetry={retryFailedReads}
                retrying={accountsRead.retrying}
                className="mt-1"
              />
            </AlertDescription>
          </Alert>
        )}

        {/* Search and filter UI. Each dropdown renders only when it offers a
            real choice — the common case is a single connected bank. */}
        <div className="flex flex-wrap items-center gap-3 mb-4">
          {/* On a phone the dropdowns drop below the search box rather than
              squeezing it down to its first word. */}
          <div className="relative min-w-56 flex-1">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input
              type="search"
              aria-label={t("plaid.transactionReview.searchPlaceholder")}
              placeholder={t("plaid.transactionReview.searchPlaceholder")}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="pl-9 text-ellipsis"
            />
          </div>
          {bankOptions.length > 1 && (
            <TransactionFilterSelect
              value={activeBank}
              onValueChange={handleBankFilterChange}
              options={bankOptions}
              allLabel={t("plaid.transactionReview.allBanks")}
              ariaLabel={t("plaid.transactionReview.filterByBank")}
            />
          )}
          {accountOptions.length > 1 && (
            <TransactionMultiFilterSelect
              values={activeAccounts}
              onValuesChange={setAccountFilters}
              options={accountOptions}
              allLabel={t("plaid.transactionReview.allAccounts")}
              triggerLabel={accountFilterLabel}
              ariaLabel={t("plaid.transactionReview.filterByAccount")}
            />
          )}
        </div>

        <TransactionFilterStatus
          shown={filteredTransactions.length}
          total={transactions.length}
          emptyMessage={t("plaid.transactionReview.noMatchingTransactions")}
        />

        {/* Filters only hide rows; hidden selections are still submitted and
            deleted, so say so rather than letting it surprise anyone. */}
        <p
          className={
            hiddenSelectedCount > 0
              ? "flex flex-wrap items-center gap-x-2 gap-y-1 mb-4 text-sm text-muted-foreground"
              : undefined
          }
        >
          <span aria-live="polite" aria-atomic="true">
            {hiddenSelectedCount > 0 &&
              t("plaid.transactionReview.hiddenSelectedNotice", {
                count: hiddenSelectedCount,
              })}
          </span>
          {hiddenSelectedCount > 0 && (
            <Button
              variant="link"
              size="sm"
              className="h-auto p-0"
              onClick={clearFilters}
            >
              {t("plaid.transactionReview.clearFilters")}
            </Button>
          )}
        </p>

        {submitFailureAlert}

        {/* Stays as long as such a row is selected, so that Delete, which acts
            on the selection, is the next step for the rows that are the same. */}
        {selectedLookalikes.length > 0 && (
          <Alert className="mb-4">
            <CopyCheck className="h-4 w-4" />
            <AlertTitle className="line-clamp-none">
              {t("plaid.transactionReview.duplicates.title", {
                count: selectedLookalikes.length,
              })}
            </AlertTitle>
            <AlertDescription>
              {duplicatesAdvice(
                selectedLookalikes.flatMap(
                  (tx) => lookalikes.get(tx.transactionId) ?? [],
                ),
              ).map((advice) => (
                <p key={advice}>{advice}</p>
              ))}
              <div className="mt-2 flex flex-wrap gap-2">
                {selectedOthers.size > 0 && (
                  <Button
                    size="sm"
                    onClick={() => handleSubmit({ only: selectedOthers })}
                    disabled={writing}
                  >
                    {t("plaid.transactionReview.duplicates.submitOthers", {
                      count: selectedOthers.size,
                    })}
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => handleSubmit({ allowDuplicates: true })}
                  disabled={writing}
                >
                  {t("plaid.transactionReview.duplicates.submitAnyway")}
                </Button>
              </div>
            </AlertDescription>
          </Alert>
        )}

        {/* Validation alert */}
        {selectedIds.size > 0 && missingTargetAccountsCount > 0 && (
          <Alert variant="destructive" className="mb-4">
            <AlertCircle className="h-4 w-4" />
            <AlertDescription>
              {t("plaid.transactionReview.missingAccountsAlert", {
                count: missingTargetAccountsCount,
              })}
            </AlertDescription>
          </Alert>
        )}

        <div className="rounded-md border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className={COLUMN.select}>
                  {/* A partial selection reads as mixed, as Smart Import's
                      (w3-routine/136). */}
                  <Checkbox
                    checked={someSelected ? "indeterminate" : allSelected}
                    onCheckedChange={(checked) =>
                      handleSelectAll(checked === true)
                    }
                    disabled={filteredTransactions.length === 0 || writing}
                    aria-label={t("plaid.transactionReview.selectAll")}
                  />
                </TableHead>
                <TableHead className="whitespace-nowrap">
                  {t("plaid.transactionReview.date")}
                </TableHead>
                <TableHead className="whitespace-nowrap">
                  {t("plaid.transactionReview.source")}
                </TableHead>
                {/* Laid out like its cells: the merchant, then the bank's
                    own description beneath it. */}
                <TableHead className={COLUMN.transaction}>
                  <span className="block">
                    {t("plaid.transactionReview.merchant")}
                  </span>
                  <span className="block text-xs font-normal text-muted-foreground">
                    {t("plaid.transactionReview.descriptionColumn")}
                  </span>
                </TableHead>
                <TableHead className="text-end whitespace-nowrap">
                  {t("plaid.transactionReview.amount")}
                </TableHead>
                <TableHead className={COLUMN.account}>
                  {t("plaid.transactionReview.sourceAccount")}
                </TableHead>
                <TableHead className={COLUMN.account}>
                  {/* The label keeps its words whole and the bulk actions drop
                      below it when the column is too narrow for both. */}
                  <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                    <span className="whitespace-nowrap">
                      {t("plaid.transactionReview.targetAccount")}
                    </span>
                    <div className="flex items-center gap-1">
                      <BulkTargetPopover
                        ledgerId={ledgerId}
                        selectedIds={selectedIds}
                        targetAccounts={targetAccounts}
                        hiddenSelectedCount={hiddenSelectedCount}
                        onApply={setTargetAccounts}
                        disabled={writing}
                      />
                      <Button
                        ref={aiFillButton}
                        onClick={handleAICategorize}
                        disabled={
                          aiLoading || transactions.length === 0 || writing
                        }
                        variant="ghost"
                        size="sm"
                        className="h-7 px-2 text-xs"
                      >
                        {aiLoading ? (
                          <>
                            <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                            {t("plaid.transactionReview.aiProcessing")}
                          </>
                        ) : (
                          <>
                            <Sparkles className="mr-1 h-3 w-3" />
                            {t("plaid.transactionReview.aiFill")}
                          </>
                        )}
                      </Button>
                    </div>
                  </div>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filteredTransactions.length === 0 && (
                <TableRow>
                  <TableCell colSpan={7} className="py-8 text-center">
                    <div className="flex flex-col items-center gap-2 text-muted-foreground">
                      <span>
                        {t("plaid.transactionReview.noMatchingTransactions")}
                      </span>
                      {hasActiveFilters && (
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={clearFilters}
                        >
                          {t("plaid.transactionReview.clearFilters")}
                        </Button>
                      )}
                    </div>
                  </TableCell>
                </TableRow>
              )}
              {filteredTransactions.map((transaction) => {
                const isSelected = selectedIds.has(transaction.id);
                const amount = parseFloat(transaction.amount);
                const isExpense = amount > 0;
                const targetAccount = targetAccounts.get(transaction.id) || "";
                const sourceAccount = getSourceAccount(transaction);
                const merchant = transaction.merchantName || transaction.name;
                const lookalike = lookalikes.get(transaction.transactionId);
                const isMissingAccount =
                  isSelected && (!targetAccount || !sourceAccount);

                return (
                  <TableRow
                    key={transaction.id}
                    className={isSelected ? "bg-accent" : ""}
                  >
                    <TableCell>
                      <Checkbox
                        checked={isSelected}
                        onCheckedChange={(checked) =>
                          handleSelectOne(transaction.id, checked as boolean)
                        }
                        disabled={writing}
                        aria-label={t(
                          "plaid.transactionReview.selectTransaction",
                          {
                            transaction: transaction.name,
                          },
                        )}
                      />
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      {formatDate(transaction.date)}
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-sm text-muted-foreground">
                      {transaction.institutionName}
                      {transaction.accountName && (
                        <span className="block text-xs">
                          {transaction.accountName}
                        </span>
                      )}
                    </TableCell>
                    <TableCell className={COLUMN.transaction}>
                      {/* Two lines each at most; the title holds the rest. A
                          bank that names no merchant gets its description
                          once, not twice. */}
                      <div
                        dir="auto"
                        title={merchant}
                        className="line-clamp-2 w-fit max-w-full font-medium"
                      >
                        {merchant}
                      </div>
                      {merchant !== transaction.name && (
                        <div
                          dir="auto"
                          title={transaction.name}
                          className="line-clamp-2 w-fit max-w-full text-xs text-muted-foreground"
                        >
                          {transaction.name}
                        </div>
                      )}
                      {lookalike && (
                        <div className="text-xs text-amber-700 dark:text-amber-400">
                          {lookalike.notChecked
                            ? t("plaid.transactionReview.duplicates.notChecked")
                            : t("plaid.transactionReview.duplicates.like", {
                                transaction: `${lookalike.name ?? merchant} (${formatDate(lookalike.date)})`,
                              })}
                        </div>
                      )}
                    </TableCell>
                    <TableCell className="text-end font-mono whitespace-nowrap">
                      <Amount>
                        {isExpense ? "-" : "+"}
                        {formatAmount(
                          transaction.amount,
                          transaction.plaidAccountId,
                        )}
                      </Amount>
                    </TableCell>
                    <TableCell>
                      <AccountCombobox
                        ledgerId={ledgerId}
                        value={sourceAccount}
                        onValueChange={(value) => {
                          const newOverrides = new Map(sourceAccountOverrides);
                          newOverrides.set(transaction.id, value);
                          setSourceAccountOverrides(newOverrides);
                        }}
                        placeholder={t(
                          "plaid.transactionReview.selectAccountPlaceholder",
                        )}
                        disabled={!isSelected || writing}
                        className={
                          isSelected && !sourceAccount
                            ? "border-destructive"
                            : ""
                        }
                      />
                    </TableCell>
                    <TableCell>
                      <AccountCombobox
                        ledgerId={ledgerId}
                        value={targetAccount}
                        onValueChange={(value) => {
                          const newTargetAccounts = new Map(targetAccounts);
                          newTargetAccounts.set(transaction.id, value);
                          setTargetAccounts(newTargetAccounts);
                        }}
                        placeholder={t(
                          "plaid.transactionReview.selectAccountPlaceholder",
                        )}
                        disabled={!isSelected || writing}
                        className={isMissingAccount ? "border-destructive" : ""}
                      />
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      </CardContent>
    </Card>
  );
}
