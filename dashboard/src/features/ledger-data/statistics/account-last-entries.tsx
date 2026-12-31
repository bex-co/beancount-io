import { useQuery } from "@apollo/client/react";
import {
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/common/components/ui/table";
import { Skeleton } from "@/common/components/ui/skeleton";
import { Activity, ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import {
  GetLedgerAccountLastEntriesDocument,
  type GetLedgerAccountLastEntriesQuery,
  type GetLedgerAccountLastEntriesQueryVariables,
} from "@/graphql/definitions";
import { formatDateISO } from "@/common/lib/format/format-date-iso";
import { Link, useParams } from "@tanstack/react-router";
import { useLedgerSearchParams } from "@/common/providers/ledger-search-params-provider";
import { useTranslations } from "@/common/hooks/use-translations";
import { useErrorMessage } from "@/common/lib/errors/error-message";
import { useReadFailure } from "@/common/hooks/use-read-failure";
import { formatInventoryEntries } from "@/common/lib/format/inventory-cell";
import { formatDerivedIsoDecimal } from "@/common/lib/format/format-derived-decimal";
import {
  ACCOUNT_CELL_CLASS,
  StatisticsErrorState,
  StatisticsSection,
} from "./statistics-section";
import { AccountPath } from "@/common/components/account-name";
import { LedgerAmount } from "@/common/components/ledger-amount";
import { useFormatLedgerNumber } from "@/common/hooks/use-format-ledger-number";
import { useHydrated } from "@/common/hooks/use-hydrated";
import { useUrlView } from "@/common/hooks/use-url-view";
import { DEFAULT_LAST_ENTRY_SORT, LAST_ENTRY_SORTS } from "./search";

const ACCOUNT_HEADER_CLASS =
  "whitespace-nowrap px-2 sm:px-3 py-1.5 sm:py-2 text-muted-foreground text-xs sm:text-sm";

// On phones the dates set the column width, and the translated header wraps.
const DATE_HEADER_CLASS =
  "whitespace-normal sm:whitespace-nowrap max-sm:w-px px-2 sm:px-3 py-1.5 sm:py-2 text-muted-foreground text-xs sm:text-sm";

/**
 * A balance map as the reader sees it.
 *
 * Keep the source digits of unit quantities such as 4.00995 ETH. Apply the
 * Journal's ISO quotient rule to a balance calculated from an expression.
 * An empty balance is zero in the reader's digits (Persian `۰`, w5/1220); an
 * absent one is the dashboard's `—`, not an English "N/A".
 */
function Balance({ balance }: { balance: Record<string, unknown> | null }) {
  const formatNumber = useFormatLedgerNumber();
  if (!balance) return "—";

  const entries = formatInventoryEntries(balance);
  if (entries.length === 0) return formatNumber(0);

  return entries.map(({ currency, amount }) => (
    <span key={currency} className="block">
      <LedgerAmount
        number={formatDerivedIsoDecimal(amount, currency)}
        currency={currency}
      />
    </span>
  ));
}

/**
 * Loading state component for account last entries table
 */
function AccountLastEntriesLoadingState() {
  const { t } = useTranslations();
  return (
    <StatisticsSection
      icon={Activity}
      title={t("page.statistics.accountLastEntries")}
      description={t("common.loadingData")}
    >
      <TableHeader>
        <TableRow className="bg-muted/50">
          <TableHead className={ACCOUNT_HEADER_CLASS}>
            {t("component.searchControls.account")}
          </TableHead>
          <TableHead className={DATE_HEADER_CLASS}>
            {t("page.statistics.lastEntryDate")}
          </TableHead>
          <TableHead className="text-end whitespace-nowrap px-2 sm:px-3 py-1.5 sm:py-2 text-muted-foreground text-xs sm:text-sm">
            {t("journal.balance")}
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {Array.from({ length: 8 }).map((_, i) => (
          <TableRow key={i}>
            <TableCell>
              <Skeleton className="h-3 sm:h-4 w-32 sm:w-48" />
            </TableCell>
            <TableCell>
              <Skeleton className="h-3 sm:h-4 w-20 sm:w-24" />
            </TableCell>
            <TableCell>
              <Skeleton className="h-3 sm:h-4 w-20 sm:w-24 ml-auto" />
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </StatisticsSection>
  );
}

const LINK_CLASS =
  "text-primary hover:text-primary/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm";

function SortableHeader({
  label,
  order,
  onSort,
  className,
}: {
  label: string;
  order: "ascending" | "descending" | undefined;
  onSort: () => void;
  className: string;
}) {
  const hydrated = useHydrated();
  const Icon =
    order === "ascending"
      ? ArrowUp
      : order === "descending"
        ? ArrowDown
        : ArrowUpDown;
  return (
    <TableHead aria-sort={order} className={className}>
      <button
        type="button"
        disabled={!hydrated}
        onClick={onSort}
        className="inline-flex min-h-6 items-center gap-1 rounded-sm text-start hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
      >
        {label}
        <Icon aria-hidden="true" className="size-3 shrink-0" />
      </button>
    </TableHead>
  );
}

/**
 * Account last entries table component
 */
function AccountLastEntriesTable({
  data,
}: {
  data: GetLedgerAccountLastEntriesQuery;
}) {
  const { t, i18n } = useTranslations();
  // Time, Account and Filter changes can unmount the page while its loader runs.
  const [sort, setSort] = useUrlView(
    "/ledger/$ledgerOwner/$ledgerName/statistics",
    LAST_ENTRY_SORTS,
    DEFAULT_LAST_ENTRY_SORT,
    "lastEntrySort",
  );
  const sortByDate = sort === "date-asc" || sort === "date-desc";
  const order =
    sort === "account-desc" || sort === "date-desc"
      ? "descending"
      : "ascending";
  const { ledgerOwner, ledgerName } = useParams({
    from: "/ledger/$ledgerOwner/$ledgerName/statistics",
  });
  const collator = new Intl.Collator(i18n.language);
  const entries = data.getLedgerAccountLastEntries
    .map((entry) => ({ ...entry, date: formatDateISO(entry.date) }))
    .sort((a, b) => {
      if (sortByDate && a.date !== b.date) {
        // Undated rows follow real dates in both directions.
        if (!a.date || !b.date) return a.date ? -1 : 1;
        return order === "ascending"
          ? a.date.localeCompare(b.date)
          : b.date.localeCompare(a.date);
      }
      return sort === "account-desc"
        ? collator.compare(b.account, a.account)
        : collator.compare(a.account, b.account);
    });

  return (
    <StatisticsSection
      icon={Activity}
      title={t("page.statistics.accountLastEntries")}
      description={t("page.statistics.accountLastEntriesDescription", {
        count: entries.length,
      })}
    >
      <TableHeader>
        <TableRow className="bg-muted/50">
          <SortableHeader
            label={t("component.searchControls.account")}
            order={sortByDate ? undefined : order}
            onSort={() =>
              setSort(sort === "account-asc" ? "account-desc" : "account-asc")
            }
            className={ACCOUNT_HEADER_CLASS}
          />
          <SortableHeader
            label={t("page.statistics.lastEntryDate")}
            order={sortByDate ? order : undefined}
            onSort={() =>
              setSort(sort === "date-asc" ? "date-desc" : "date-asc")
            }
            className={DATE_HEADER_CLASS}
          />
          <TableHead className="text-end whitespace-nowrap px-2 sm:px-3 py-1.5 sm:py-2 text-muted-foreground text-xs sm:text-sm">
            {t("journal.balance")}
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {entries.map((entry) => {
          const date = entry.date;
          return (
            <TableRow key={entry.account}>
              <TableCell className={ACCOUNT_CELL_CLASS}>
                <Link
                  to="/ledger/$ledgerOwner/$ledgerName/account/$accountName"
                  params={{
                    ledgerOwner,
                    ledgerName,
                    accountName: entry.account,
                  }}
                  className={LINK_CLASS}
                >
                  <AccountPath account={entry.account} />
                </Link>
              </TableCell>
              <TableCell className="text-muted-foreground text-xs sm:text-sm whitespace-nowrap px-2 sm:px-3 py-1.5 sm:py-2">
                {/* Fava links the date to that entry; an older API sends no hash. */}
                {date && entry.entryHash ? (
                  <Link
                    to="/ledger/$ledgerOwner/$ledgerName/entry/$entryHash"
                    params={{
                      ledgerOwner,
                      ledgerName,
                      entryHash: entry.entryHash,
                    }}
                    className={LINK_CLASS}
                  >
                    {date}
                  </Link>
                ) : (
                  date || "—"
                )}
              </TableCell>
              <TableCell className="text-end font-mono text-xs sm:text-sm whitespace-nowrap px-2 sm:px-3 py-1.5 sm:py-2">
                <Balance balance={entry.balance} />
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </StatisticsSection>
  );
}

/**
 * Account Last Entries Component
 * Self-contained component that fetches and displays account last entry information
 */
export function AccountLastEntries({ ledgerId }: { ledgerId: string }) {
  const { t } = useTranslations();
  const ledgerFilters = useLedgerSearchParams();
  const formatError = useErrorMessage();

  const read = useQuery<
    GetLedgerAccountLastEntriesQuery,
    GetLedgerAccountLastEntriesQueryVariables
  >(GetLedgerAccountLastEntriesDocument, {
    variables: {
      ledgerId: ledgerId,
      time: ledgerFilters.searchParams.time,
      filter: ledgerFilters.searchParams.filter,
      account: ledgerFilters.searchParams.account,
    },
    skip: !ledgerId,
  });

  const { data, loading } = read;
  const { failure, retrying, retry } = useReadFailure([read], {
    empty: data?.getLedgerAccountLastEntries.length === 0,
  });

  if (failure) {
    return (
      <StatisticsErrorState
        error={failure}
        description={t("page.statistics.failedToLoadAccountEntries")}
        message={formatError(failure)}
        onRetry={retry}
        retrying={retrying}
      />
    );
  }
  if (loading && !data) {
    return <AccountLastEntriesLoadingState />;
  }

  if (!data) {
    return null;
  }

  return <AccountLastEntriesTable data={data} />;
}
