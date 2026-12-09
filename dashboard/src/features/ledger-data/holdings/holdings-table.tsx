import { useQuery } from "@apollo/client/react";
import { QueryShellDocument } from "@/graphql/definitions";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/common/components/ui/table";
import { Skeleton } from "@/common/components/ui/skeleton";
import { Button } from "@/common/components/ui/button";
import { todayIsoDate } from "@/common/components/ui/date-picker-utils";
import { ChevronRight, Download } from "lucide-react";
import { downloadCSV } from "@/common/lib/utils/csv-export";
import React from "react";
import {
  tableToCSV,
  formatNumber,
  formatHoldingsInventory,
  UNREALIZED_PROFIT_PCT_COLUMN,
} from "./utils";
import { smoothScrollBehavior } from "@/common/lib/motion";
import { Link, useNavigate } from "@tanstack/react-router";
import { cn } from "@/common/lib/utils/utils";
import { decodeLedgerId } from "@/common/lib/utils/encode";
import { useTranslations } from "@/common/hooks/use-translations";
import { toast } from "sonner";
import { ReportErrorState } from "@/common/components/state-components";
import { useQueryRetry } from "@/common/hooks/use-query-retry";
import { getClickableRowProps } from "@/common/components/clickable-row";
import { AccountPath } from "@/common/components/account-name";
import { Amount } from "@/common/components/amount";
import { holdingsPricesStatement } from "./holdings-statement";
import type { HoldingsValuation, ValuedHoldings } from "./holdings-valuation";
import type en from "@/i18n/locales/en";

interface DatasetTableProps {
  query: string;
  ledgerId: string;
  ariaLabel: string;
  rowsFilter?: (rows: unknown[][]) => unknown[][];
  /**
   * Adds price, market value and gain to the statement's rows from the
   * ledger's `price` directives, read beside it (w5/1231).
   */
  valuation?: HoldingsValuation;
}

const renderObject = (
  obj: object,
  column?: string,
  recordedPlaces?: ReadonlyMap<string, number>,
) => {
  return formatHoldingsInventory(obj, column, recordedPlaces).map(
    ({ currency, amount }) => {
      return (
        <div key={currency} className="text-sm leading-relaxed">
          <Amount className="[word-spacing:-0.3em]">
            <span>{amount}</span>{" "}
            <span className="text-muted-foreground">{currency}</span>
          </Amount>
        </div>
      );
    },
  );
};

function isNumericCell(value: unknown): boolean {
  return (
    typeof value === "number" ||
    (typeof value === "string" &&
      /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(value.trim()))
  );
}

function isPercentColumn(headerName?: string): boolean {
  return Boolean(headerName && /pct|percent/i.test(headerName));
}

/**
 * The header each Holdings statement column shows, by its alias (w5/1229).
 * The aliases stay the CSV export's header row.
 */
const COLUMN_LABELS = {
  account: "common.accountColumn",
  units: "page.holdings.column.units",
  cost: "page.holdings.column.cost",
  price: "page.holdings.column.price",
  book_value: "page.holdings.column.bookValue",
  market_value: "page.holdings.column.marketValue",
  unrealized_profit_pct: "page.holdings.column.unrealizedProfitPct",
  acquisition_date: "page.holdings.column.acquisitionDate",
  average_cost: "page.holdings.column.averageCost",
} as const satisfies Record<string, keyof typeof en>;

const isLabeledColumn = (
  header: string,
): header is keyof typeof COLUMN_LABELS => Object.hasOwn(COLUMN_LABELS, header);

/** An alias with no label, in words: `gain_pct` → `Gain (%)`. */
function formatColumnHeader(header: string): string {
  return header
    .replace(/_pct$/i, " (%)")
    .replaceAll("_", " ")
    .replace(/(^|\s)\p{Ll}/gu, (initial) => initial.toUpperCase());
}

/**
 * A table wider than its space, with a Next button and a fade over the edge
 * where columns are cut off: the right left-to-right, the left right-to-left
 * (w5/1303).
 */
function ScrollableTableFrame({
  ariaLabel,
  scrollNextLabel,
  children,
}: {
  ariaLabel: string;
  scrollNextLabel: string;
  /** The table's header and body. */
  children: React.ReactNode;
}) {
  const scrollerRef = React.useRef<HTMLDivElement>(null);
  const nextRef = React.useRef<HTMLButtonElement>(null);
  const [canScrollNext, setCanScrollNext] = React.useState(false);

  const updateScrollCue = React.useCallback(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    // scrollLeft runs from 0 toward the hidden columns: up left-to-right,
    // down right-to-left.
    const more =
      scroller.scrollWidth -
        scroller.clientWidth -
        Math.abs(scroller.scrollLeft) >
      2;
    // Next goes away at the last column. If it has focus then, the table's
    // box takes it, so the arrow keys scroll on from there instead of focus
    // dropping to the page.
    const next = nextRef.current;
    if (!more && next && next === document.activeElement) {
      scroller.focus({ preventScroll: true });
    }
    setCanScrollNext(more);
  }, []);

  React.useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    updateScrollCue();
    scroller.addEventListener("scroll", updateScrollCue, { passive: true });
    const table = scroller.querySelector("table");
    let ro: ResizeObserver | undefined;
    if (typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(updateScrollCue);
      ro.observe(scroller);
      if (table) ro.observe(table);
    }
    return () => {
      scroller.removeEventListener("scroll", updateScrollCue);
      ro?.disconnect();
    };
  }, [updateScrollCue, children]);

  const scrollNext = () => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const rtl = getComputedStyle(scroller).direction === "rtl";
    scroller.scrollBy({
      left: rtl ? -260 : 260,
      behavior: smoothScrollBehavior(),
    });
  };

  return (
    <div className="relative">
      <Table
        aria-label={ariaLabel}
        containerProps={{
          ref: scrollerRef,
          // Focused only from Next, never a Tab stop of its own. The card
          // clips anything outside the box, so its ring is drawn inside.
          tabIndex: -1,
          className: "focus-visible:-outline-offset-2",
        }}
      >
        {children}
      </Table>
      {canScrollNext && (
        <>
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 end-0 w-14 bg-gradient-to-l rtl:bg-gradient-to-r from-card via-card/85 to-transparent"
          />
          <button
            ref={nextRef}
            type="button"
            onClick={scrollNext}
            aria-label={scrollNextLabel}
            className="absolute end-1.5 top-1.5 z-10 inline-flex size-7 cursor-pointer items-center justify-center rounded-full border border-border bg-card/95 text-foreground shadow-sm backdrop-blur transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <ChevronRight
              className="h-4 w-4 rtl:rotate-180"
              aria-hidden="true"
            />
          </button>
        </>
      )}
    </div>
  );
}

export const DatasetTable = React.memo(
  ({
    query,
    ledgerId,
    ariaLabel,
    rowsFilter,
    valuation,
  }: DatasetTableProps) => {
    const { t } = useTranslations();
    const navigate = useNavigate();

    const { data, loading, error, refetch } = useQuery(QueryShellDocument, {
      variables: {
        ledgerId: ledgerId,
        query,
      },
      fetchPolicy: "cache-first",
    });
    // The prices a valued statement is valued at: one read for every
    // grouping, as each asks the same of the ledger.
    const prices = useQuery(QueryShellDocument, {
      variables: { ledgerId, query: holdingsPricesStatement },
      fetchPolicy: "cache-first",
      skip: !valuation,
    });
    const pricesError = valuation ? prices.error : undefined;
    // A failed read offers Try Again on this grouping's own query, and keeps
    // its error view while that retry runs (w4/337, as w4/m50). Only the
    // reads that failed are sent again.
    const { failure, retrying, retry } = useQueryRetry(
      error ?? pricesError,
      () =>
        Promise.all([
          error ? refetch() : undefined,
          pricesError ? prices.refetch() : undefined,
        ]),
    );

    const priceRows = prices.data?.queryShell?.table?.rows;
    const pricesLoading = Boolean(valuation) && prices.loading;
    // The rows as shown: valued, then filtered.
    const table = React.useMemo((): ValuedHoldings | null => {
      const read = data?.queryShell?.table;
      if (!read || (!priceRows && pricesLoading)) return null;
      const statement = {
        headers: read.types?.map((type) => type.name) || [],
        rows: read.rows || [],
      };
      const valued = valuation
        ? valuation(statement, priceRows ?? [])
        : { ...statement, missingPrices: [] };
      return rowsFilter ? { ...valued, rows: rowsFilter(valued.rows) } : valued;
    }, [data, valuation, priceRows, pricesLoading, rowsFilter]);

    const handleExportCSV = React.useCallback(() => {
      if (!table) return;

      const { headers, rows } = table;
      if (rows.length === 0) return;

      const csvContent = tableToCSV(headers, rows, table.recordedPlaces);
      const filename = `holdings-export-${todayIsoDate()}.csv`;
      // A refused download is reported here, with the table kept for another
      // try (w4/329).
      try {
        downloadCSV(csvContent, filename);
      } catch (error) {
        console.error("Failed to download holdings:", error);
        toast.error(t("common.downloadFailed"));
      }
    }, [table, t]);

    const renderTableData = React.useMemo(() => {
      if (!table) return null;
      const { ledgerOwner, ledgerName } = decodeLedgerId(ledgerId);

      const { headers, rows, missingPrices } = table;
      const accountColumnIndex = headers.findIndex(
        (header) => header.toLowerCase() === "account",
      );
      const numericColumns = headers.map(
        (header, index) =>
          header.toLowerCase() !== "account" &&
          (header === UNREALIZED_PROFIT_PCT_COLUMN ||
            rows.some(
              (row) =>
                isNumericCell(row[index]) ||
                (typeof row[index] === "object" && row[index] !== null),
            )),
      );

      if (rows.length === 0) {
        return (
          <div className="text-center py-12">
            <div className="text-muted-foreground text-sm font-medium">
              {t("page.holdings.noDataReturnedFromQuery")}
            </div>
          </div>
        );
      }

      return (
        <div className="overflow-clip rounded-xl border bg-card shadow-sm">
          <div className="flex flex-col gap-3 border-b bg-muted/20 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-2.5">
              <div className="text-sm font-medium text-foreground">
                {t("common.results")}
              </div>
              <div className="rounded-md bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground tabular-nums">
                {t("page.holdings.rowCount", { count: rows.length })}
              </div>
            </div>
            <Button
              onClick={handleExportCSV}
              size="sm"
              variant="outline"
              className="flex items-center gap-2 w-full sm:w-fit pointer-coarse:min-h-11"
            >
              <Download className="h-4 w-4" />
              <span>{t("page.holdings.exportCsv")}</span>
            </Button>
          </div>
          {missingPrices.length > 0 && (
            <p className="border-b px-4 py-2.5 text-xs text-muted-foreground sm:text-sm">
              {t("page.holdings.missingPrices", {
                pairs: missingPrices.join(", "),
              })}
            </p>
          )}
          <ScrollableTableFrame
            ariaLabel={ariaLabel}
            scrollNextLabel={t("common.next")}
          >
            <TableHeader>
              <TableRow className="bg-muted/40">
                {headers.map((header, index) => (
                  <TableHead
                    key={header}
                    className={cn(
                      "text-xs font-medium text-muted-foreground whitespace-nowrap px-2.5 lg:px-3 py-2.5 lg:whitespace-normal lg:[overflow-wrap:normal]",
                      numericColumns[index] && "text-end",
                    )}
                  >
                    {isLabeledColumn(header)
                      ? t(COLUMN_LABELS[header])
                      : formatColumnHeader(header)}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row, rowIndex) => {
                const accountCell = row[accountColumnIndex];
                const accountName =
                  accountColumnIndex >= 0
                    ? typeof accountCell === "string"
                      ? accountCell
                      : String(accountCell)
                    : null;
                const rowProps = accountName
                  ? getClickableRowProps<HTMLTableRowElement>(
                      () => {
                        void navigate({
                          to: "/ledger/$ledgerOwner/$ledgerName/account/$accountName",
                          params: {
                            ledgerOwner,
                            ledgerName,
                            accountName,
                          },
                        });
                      },
                      {
                        className: "hover:bg-muted/30 transition-colors",
                        preserveTableSemantics: true,
                      },
                    )
                  : { className: "hover:bg-muted/30 transition-colors" };

                return (
                  <TableRow key={rowIndex} {...rowProps}>
                    {row.map((cell, cellIndex) => {
                      const headerName = headers[cellIndex];
                      const isAccountColumn =
                        headerName?.toLowerCase() === "account";
                      const pct = isPercentColumn(headerName);
                      const num = isNumericCell(cell) ? Number(cell) : null;
                      const notApplicable =
                        headerName === UNREALIZED_PROFIT_PCT_COLUMN &&
                        cell === null;
                      const cellValue =
                        typeof cell === "object" && cell !== null ? (
                          renderObject(cell, headerName, table.recordedPlaces)
                        ) : !isAccountColumn && isNumericCell(cell) ? (
                          <Amount>{formatNumber(cell, headerName)}</Amount>
                        ) : (
                          formatNumber(
                            cell ?? (notApplicable ? "—" : ""),
                            headerName,
                          )
                        );

                      return (
                        <TableCell
                          key={cellIndex}
                          aria-label={
                            notApplicable
                              ? t("page.holdings.percentageNotApplicable")
                              : undefined
                          }
                          className={cn(
                            "text-xs sm:text-sm font-mono whitespace-nowrap px-2.5 lg:px-3 py-2 tabular-nums",
                            isAccountColumn &&
                              "font-medium text-primary lg:max-w-72 lg:wrap-anywhere lg:whitespace-normal",
                            numericColumns[cellIndex] && "text-end",
                            pct && num !== null && num > 0 && "text-gain",
                            pct && num !== null && num < 0 && "text-loss",
                          )}
                        >
                          {isAccountColumn && accountName ? (
                            <Link
                              to="/ledger/$ledgerOwner/$ledgerName/account/$accountName"
                              params={{
                                ledgerOwner,
                                ledgerName,
                                accountName,
                              }}
                              aria-label={accountName}
                              className="inline-flex min-h-6 items-center text-start font-medium text-primary hover:text-primary/80 underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:inline-block lg:max-w-72 lg:align-middle"
                              onClick={(event) => event.stopPropagation()}
                            >
                              <AccountPath
                                account={accountName}
                                className="max-lg:[&_wbr]:hidden"
                              />
                            </Link>
                          ) : (
                            cellValue
                          )}
                        </TableCell>
                      );
                    })}
                  </TableRow>
                );
              })}
            </TableBody>
          </ScrollableTableFrame>
        </div>
      );
    }, [table, handleExportCSV, ledgerId, navigate, t, ariaLabel]);

    const renderTextData = React.useMemo(() => {
      if (!data?.queryShell?.text) return null;

      return (
        <div className="space-y-4">
          <div className="flex items-center gap-2">
            <h4 className="text-sm font-semibold text-foreground">
              {t("page.holdings.queryResult")}
            </h4>
          </div>
          <div className="bg-muted/50 border rounded-lg overflow-hidden">
            <pre className="p-4 overflow-auto text-sm font-mono leading-relaxed text-foreground">
              {data.queryShell.text.contents}
            </pre>
          </div>
        </div>
      );
    }, [data, t]);

    if (failure) {
      return (
        <ReportErrorState error={failure} onRetry={retry} retrying={retrying} />
      );
    }

    if (loading || pricesLoading) {
      return (
        <div className="min-h-[75vh] overflow-clip rounded-xl border bg-card shadow-sm">
          <div className="flex flex-col gap-3 border-b bg-muted/20 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
            <Skeleton className="h-5 w-28" />
            <Skeleton className="h-8 w-full sm:w-32" />
          </div>
          <div className="divide-y divide-border">
            {Array.from({ length: 12 }).map((_, i) => (
              <div
                key={i}
                className="flex items-center justify-between px-4 py-3"
              >
                <Skeleton className="h-4 w-48" />
                <Skeleton className="h-4 w-24" />
              </div>
            ))}
          </div>
        </div>
      );
    }

    if (!data?.queryShell) {
      return (
        <div>
          <div className="text-center py-12">
            <div className="text-muted-foreground text-sm font-medium">
              {t("page.holdings.noQueryResultsAvailable")}
            </div>
          </div>
        </div>
      );
    }

    return (
      <div>
        {data.queryShell.resultType === "table" && renderTableData}
        {data.queryShell.resultType === "text" && renderTextData}
        {data.queryShell.resultType !== "table" &&
          data.queryShell.resultType !== "text" && (
            <div className="text-center py-12">
              <div className="text-muted-foreground text-sm font-medium">
                {t("page.holdings.unknownResultType")}:{" "}
                {data.queryShell.resultType}
              </div>
            </div>
          )}
      </div>
    );
  },
);

DatasetTable.displayName = "DatasetTable";
