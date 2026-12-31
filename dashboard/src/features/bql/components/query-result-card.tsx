import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";
import { Alert, AlertDescription } from "@/common/components/ui/alert";
import { Button } from "@/common/components/ui/button";
import { ChevronRight, Trash2 } from "lucide-react";
import { List, useDynamicRowHeight, useListRef } from "react-window";
import { cn } from "@/common/lib/utils/utils";
import { Amount } from "@/common/components/amount";
import {
  formatInventoryEntries,
  formatInventoryLikeCell,
  isInventoryLikeDtype,
} from "@/common/lib/format/inventory-cell";
import { parseQueryChart } from "../lib/chart-utils";
import { QueryResultChart } from "./query-result-chart";
import { QueryResultExport } from "./query-result-export";
import type { QueryShellQuery } from "@/graphql/definitions";
import { isUnauthenticatedError } from "@/common/apollo/links/auth-error-link";
import { onRefusedReadsRepeat } from "@/common/apollo/refused-reads";
import { onCacheClear } from "@/common/hooks/use-apollo-cache";
import { usePendingAction } from "@/common/hooks/use-pending-action";
import { useRefreshFailedToast } from "@/common/hooks/use-refresh-failed-toast";
import { useTranslations } from "@/common/hooks/use-translations";
import { isRetryableQueryError } from "@/common/lib/errors/error-message";
import { getQueryErrorFeedback } from "../lib/query-error";
import {
  formatQueryDisplayDecimal,
  formatQueryPosition,
  queryColumnPrecisions,
} from "../lib/query-result-precision";
import {
  registerResultClipboard,
  resultRowsForClipboard,
} from "../lib/result-clipboard";

/** Height of an ordinary one-line row, and the starting guess for measurement. */
const ROW_HEIGHT = 36;
const CONTAINER_HEIGHT = 600;
/**
 * Results up to this size render every row, so a screen reader can reach all
 * of them; past it, virtualization keeps the page responsive, only the rows in
 * view exist in the DOM, and Download CSV holds the whole result.
 */
const FULLY_RENDERED_ROWS = 200;
const COLUMN_MIN_WIDTH_PX = 120;

/**
 * One definition of a result column, shared by the header and the body so a
 * presentation rule can never apply to only one of them. `whitespace-pre-wrap`
 * keeps a value's own line structure — a printed directive's newlines and the
 * indentation of its postings — and `break-words` wraps a line too long for
 * the column rather than clipping it.
 */
const COLUMN_CLASS =
  "min-w-[120px] flex-shrink-0 flex-1 px-2 sm:px-3 py-1.5 sm:py-2 text-sm whitespace-pre-wrap break-words";

interface QueryResultCardProps {
  query: string;
  result: QueryShellQuery["queryShell"] | null;
  error?: Error | null;
  loading?: boolean;
  /** `result` is from before a change of the ledger: it is being read again,
   * or that has failed. */
  outdated?: { error?: Error };
  isInitiallyOpen?: boolean;
  /** Runs this history query; a returned promise keeps its retry busy. */
  onExecute: (query: string) => void | Promise<unknown>;
  onDelete: (query: string) => void;
  /** The ledger has changed since `result` was read. `open`: it is on screen. */
  onOutdated?: (query: string, open: boolean) => void;
}

/** Result types whose values are plain signed numbers. */
const NUMERIC_DTYPES = new Set(["Decimal", "int", "float"]);

/**
 * What a result cell shows, as text: the copy a clipboard gets. The units of
 * an inventory are joined with ", ", not the CSV's line breaks.
 */
function queryCellText(cell: unknown, dtype: string | null | undefined) {
  const inventoryText = formatInventoryLikeCell(cell, dtype);
  if (inventoryText !== null) return inventoryText.replace(/\r\n/g, ", ");
  // Unrecognized object shapes stay readable without crashing.
  if (typeof cell === "object" && cell !== null) return JSON.stringify(cell);
  return String(cell ?? "");
}

/**
 * One result cell. Numbers and every amount run read left to right inside an
 * RTL page, so a Persian result keeps "-1.25" rather than "1.25-" (w4/1052);
 * text, accounts and dates keep the page's direction.
 */
function renderQueryCell(
  cell: unknown,
  dtype: string | null | undefined,
  precisions: ReadonlyMap<string, number> | undefined,
): ReactNode {
  if (
    cell &&
    typeof cell === "object" &&
    !Array.isArray(cell) &&
    isInventoryLikeDtype(dtype)
  ) {
    const entries = formatInventoryEntries(cell);
    if (entries.length === 0) return "";
    if (entries.length === 1) {
      const [{ currency, amount }] = entries;
      const displayed = formatQueryDisplayDecimal(amount, currency, precisions);
      return <Amount>{`${displayed} ${currency}`}</Amount>;
    }
    const amounts = entries.map(({ currency, amount }) => (
      <Amount key={currency}>
        {formatQueryDisplayDecimal(amount, currency, precisions)} {currency}
      </Amount>
    ));
    // One element per unit, as Holdings renders the same data.
    return (
      <span className="inline-flex flex-col leading-tight">{amounts}</span>
    );
  }
  const text = queryCellText(cell, dtype);
  if (text === "" || (cell !== null && typeof cell === "object")) return text;
  if (dtype === "Position")
    return <Amount>{formatQueryPosition(text, precisions)}</Amount>;
  if (dtype === "Decimal" && typeof cell === "string") {
    return <Amount>{formatQueryDisplayDecimal(text, "", precisions)}</Amount>;
  }
  return dtype != null && NUMERIC_DTYPES.has(dtype) ? (
    <Amount>{text}</Amount>
  ) : (
    text
  );
}

type ResultTable = NonNullable<
  NonNullable<QueryShellQuery["queryShell"]>["table"]
>;

type ResultRowProps = {
  rows: ResultTable["rows"];
  dtypes: string[];
  headers: string[];
  columnPrecisions: ReturnType<typeof queryColumnPrecisions>;
};

/**
 * Module-level so react-window keeps one memoized row type: an inline
 * component would be a new element type on every measurement pass and remount
 * every rendered row.
 */
function ResultRow({
  index,
  style,
  rows,
  dtypes,
  headers,
  columnPrecisions,
}: ResultRowProps & { index: number; style?: CSSProperties }) {
  return (
    <div
      role="row"
      aria-rowindex={index + 2}
      style={style}
      className="flex border-b last:border-b-0 print:break-inside-avoid"
    >
      {rows[index].map((cell, cellIndex) => (
        <div
          key={cellIndex}
          role="cell"
          translate={
            /^(account|currency|commodity|payee)$/iu.test(
              headers[cellIndex] ?? "",
            )
              ? "no"
              : undefined
          }
          className={COLUMN_CLASS}
        >
          {renderQueryCell(
            cell,
            dtypes[cellIndex],
            columnPrecisions[cellIndex],
          )}
        </div>
      ))}
    </div>
  );
}

function scrollToBottom(element: HTMLElement | null | undefined) {
  if (element) element.scrollTop = element.scrollHeight;
}

/**
 * The virtualized result table.
 *
 * Owns the row-height measurement, so a card showing an error, a text result
 * or nothing at all allocates no observer, and a row measurement re-renders
 * this table rather than the whole card (its summary, export button and
 * chart).
 */
function QueryResultTable({ table }: { table: ResultTable }) {
  const { t } = useTranslations();
  const headers = useMemo(
    () => table.types?.map((type) => type.name) ?? [],
    [table.types],
  );
  const dtypes = useMemo(
    () => table.types?.map((type) => type.dtype) ?? [],
    [table.types],
  );
  const rows = useMemo(() => table.rows ?? [], [table.rows]);

  // Rows are measured rather than fixed at ROW_HEIGHT: a multi-unit Inventory
  // cell renders one line per unit, and a 36px row hid every unit past the
  // first. Re-keying on the row count drops heights that no longer describe
  // the rows at those indexes.
  const rowHeight = useDynamicRowHeight({
    defaultRowHeight: ROW_HEIGHT,
    key: rows.length,
  });

  // Stable identity: react-window rebuilds its cached row bounds whenever this
  // changes, which would otherwise happen on every measurement pass.
  const rowProps = useMemo(
    () => ({
      rows,
      dtypes,
      headers,
      columnPrecisions: queryColumnPrecisions(rows, dtypes),
    }),
    [rows, dtypes, headers],
  );

  // End jumps to the bottom of the extent the browser knows at that moment,
  // but the rows it brings into view are measured afterwards: multi-line
  // inventory cells grow the extent and left the final row just below the
  // viewport. So End pins the scroll to the bottom until the reader does
  // anything else, and each measurement pass (which re-renders this table)
  // re-applies it.
  const listRef = useListRef(null);
  const pinnedToEnd = useRef(false);
  useLayoutEffect(() => {
    if (pinnedToEnd.current) scrollToBottom(listRef.current?.element);
  });
  const releaseEnd = () => {
    pinnedToEnd.current = false;
  };

  const trackEnd = (event: KeyboardEvent<HTMLDivElement>) => {
    pinnedToEnd.current = event.key === "End";
    if (pinnedToEnd.current) {
      // After the browser's own End scroll, so the first measurement pass
      // it triggers finds the pin set.
      requestAnimationFrame(() => {
        if (pinnedToEnd.current) scrollToBottom(listRef.current?.element);
      });
    }
  };

  const tableRef = useRef<HTMLDivElement>(null);
  const [printing, setPrinting] = useState(false);
  useEffect(() => {
    const beforePrint = () => {
      if (!tableRef.current?.closest("details")?.open) return;
      // The print snapshot can start as soon as this event returns.
      flushSync(() => setPrinting(true));
    };
    const afterPrint = () => setPrinting(false);
    window.addEventListener("beforeprint", beforePrint);
    window.addEventListener("afterprint", afterPrint);
    return () => {
      window.removeEventListener("beforeprint", beforePrint);
      window.removeEventListener("afterprint", afterPrint);
    };
  }, []);

  useEffect(() => {
    const element = tableRef.current;
    if (!element) return;
    return registerResultClipboard(element, (selected) => {
      // Rows carry aria-rowindex: 1 for the header, then index + 2.
      const indexes = selected.map(
        (row) => Number(row.getAttribute("aria-rowindex")) - 2,
      );
      return resultRowsForClipboard(
        indexes[0] < 0 ? headers : null,
        indexes
          .filter((index) => index >= 0)
          .map((index) =>
            rows[index].map((cell, column) =>
              queryCellText(cell, dtypes[column]),
            ),
          ),
      );
    });
  }, [headers, rows, dtypes]);

  if (rows.length === 0) {
    return (
      <div className="text-center py-8 text-muted-foreground">
        {t("page.bql.noDataReturnedFromQuery")}
      </div>
    );
  }

  const contentMinWidth = Math.max(
    headers.length * COLUMN_MIN_WIDTH_PX,
    COLUMN_MIN_WIDTH_PX,
  );

  return (
    <div>
      <div className="mb-2 text-sm text-muted-foreground">
        {t("bql.rowCount", { count: rows.length })}
      </div>
      {rows.length > FULLY_RENDERED_ROWS && (
        <p className="sr-only print:hidden">
          {t("page.bql.largeResultHint", { count: rows.length })}
        </p>
      )}
      {/* One horizontal scroll owner wraps header + body so columns stay aligned. */}
      <div className="query-result-table-scroll overflow-x-auto border rounded-lg">
        <div
          ref={tableRef}
          role="table"
          aria-label={t("page.bql.queryResult")}
          aria-rowcount={rows.length + 1}
          style={{ minWidth: contentMinWidth }}
        >
          <div
            role="row"
            aria-rowindex={1}
            className="flex border-b bg-muted/50 font-medium text-sm print:break-after-avoid"
          >
            {headers.map((header) => (
              <div key={header} role="columnheader" className={COLUMN_CLASS}>
                {header}
              </div>
            ))}
          </div>
          <List<ResultRowProps>
            role="rowgroup"
            // An explicit, named stop: Safari does not focus scrollers on its
            // own, and keyboard scrolling (End above) needs the focus here.
            tabIndex={0}
            aria-label={t("page.bql.queryResult")}
            className={cn(
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              printing && "print:hidden",
            )}
            overscanCount={
              rows.length <= FULLY_RENDERED_ROWS ? rows.length : undefined
            }
            listRef={listRef}
            onKeyDown={trackEnd}
            onWheel={releaseEnd}
            onTouchStart={releaseEnd}
            onPointerDown={releaseEnd}
            rowCount={rows.length}
            rowHeight={rowHeight}
            rowProps={rowProps}
            // Declared from the same measurements the rows use: every row of a
            // result this short is rendered, so their average times their count
            // is the exact total, and anything taller is capped here anyway.
            style={{
              height: Math.min(
                rows.length * rowHeight.getAverageRowHeight(),
                CONTAINER_HEIGHT,
              ),
              width: "100%",
              // The wrapper above is the one horizontal scroll owner; a second
              // one here would slide the body out from under the header.
              overflowX: "hidden",
            }}
            rowComponent={ResultRow}
          />
          {printing && (
            <div role="rowgroup" className="hidden print:block">
              {rows.map((_, index) => (
                <ResultRow key={index} index={index} {...rowProps} />
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function QueryResultCard({
  query,
  result,
  error,
  loading,
  outdated,
  isInitiallyOpen = false,
  onExecute,
  onDelete,
  onOutdated,
}: QueryResultCardProps) {
  const { t } = useTranslations();
  const detailsRef = useRef<HTMLDetailsElement>(null);
  // One retry at a time; a failed one hands focus back to Try Again.
  const { run: runRetry, pending: retrying } = usePendingAction();
  const errorFeedback = error ? getQueryErrorFeedback(error, query) : null;

  // The newest card opens when it first appears and whenever its query runs.
  // Reaching the top because the card above was deleted is not a run: the
  // reader's collapsed choice stands (w4/994).
  const mounted = useRef(false);
  useEffect(() => {
    const appeared = !mounted.current;
    mounted.current = true;
    if (detailsRef.current && isInitiallyOpen && (appeared || loading)) {
      detailsRef.current.open = true;
    }
  }, [isInitiallyOpen, loading]);

  // An error, and a run that has no answer yet, stay as they are.
  const tellOutdated = () => {
    if (result && !loading) {
      onOutdated?.(query, Boolean(detailsRef.current?.open));
    }
  };
  const rereading = Boolean(outdated && !outdated.error);
  const figures = useRefreshFailedToast(outdated?.error, tellOutdated, {
    reading: rereading,
  });
  // A Refresh of the page or a write. Apollo does not watch these results.
  const onLedgerChange = useEffectEvent(tellOutdated);
  const onSignedInAgain = useEffectEvent(() => {
    if (isUnauthenticatedError(outdated?.error)) tellOutdated();
  });
  useEffect(() => {
    const stopClears = onCacheClear(() => onLedgerChange());
    const stopRepeats = onRefusedReadsRepeat(() => onSignedInAgain());
    return () => {
      stopClears();
      stopRepeats();
    };
  }, []);

  const handleToggle = () => {
    const isOpen = detailsRef.current?.open || false;
    // If opening and no result yet, execute the query
    if (isOpen && !result && !error && !loading) {
      void onExecute(query);
    }
  };

  const renderTableData = () => {
    if (!result?.table) return null;
    return <QueryResultTable table={result.table} />;
  };

  const renderTextData = () => {
    if (!result?.text) return null;

    return (
      <div className="space-y-2">
        <h4 className="font-medium">{t("page.bql.queryResult")}:</h4>
        <pre className="bg-muted p-4 rounded-md overflow-auto text-sm max-h-96">
          {result.text.contents}
        </pre>
      </div>
    );
  };

  const chartConfig = result?.table ? parseQueryChart(result.table) : null;

  return (
    // The actions sit beside the disclosure, not inside its <summary>, so the
    // disclosure is named by the query alone and holds nothing interactive.
    <div
      className={cn(
        "query-result-card grid min-w-0 overflow-hidden rounded-lg border",
        error && "border-destructive",
      )}
    >
      <details
        ref={detailsRef}
        onToggle={handleToggle}
        className="group min-w-0"
      >
        <summary className="flex min-w-0 cursor-pointer list-none items-start gap-2 p-3 transition-colors hover:bg-muted/50">
          <ChevronRight
            aria-hidden="true"
            className="mt-0.5 size-5 shrink-0 transition-transform group-open:rotate-90 rtl:rotate-180 rtl:group-open:rotate-90"
          />
          {/* `min-w-0` lets this flex item shrink below the SQL's intrinsic
            width, so a long account name wraps instead of running under the
            actions beside it. */}
          <div className="min-w-0 flex-1">
            <pre
              dir="ltr"
              className="font-mono text-sm whitespace-pre-wrap break-words"
            >
              {query}
            </pre>
          </div>
        </summary>

        <div className="border-t p-4 space-y-4">
          {loading && (
            <div className="text-center py-8 text-muted-foreground">
              {t("bql.executing")}...
            </div>
          )}

          {errorFeedback && (
            <Alert variant="destructive">
              <AlertDescription className="flex flex-wrap items-center gap-2">
                <span>{t(errorFeedback.key, errorFeedback.params)}</span>
                {/* Re-runs this card's own query, not the editor's (w4/995).
                    A query the engine refused fails the same way again, so
                    only a network or service failure offers it (w2/111). */}
                {isRetryableQueryError(error) && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      runRetry(async () => {
                        await onExecute(query);
                      })
                    }
                    loading={retrying}
                  >
                    {t("common.tryAgain")}
                  </Button>
                )}
              </AlertDescription>
            </Alert>
          )}

          {result && !loading && (
            <>
              {chartConfig && (
                <div className="mb-4">
                  <QueryResultChart chartConfig={chartConfig} />
                </div>
              )}

              {result.resultType === "table" && renderTableData()}
              {result.resultType === "text" && renderTextData()}
              {result.resultType !== "table" &&
                result.resultType !== "text" && (
                  <div className="text-center py-8 text-muted-foreground">
                    {t("page.bql.unknownResultType")}: {result.resultType}
                  </div>
                )}
            </>
          )}
        </div>
      </details>
      <div className="query-result-actions flex items-center gap-1 self-start justify-self-end py-2 pe-3">
        {/* The result stays while it is read again for a changed ledger, which
            a slow query takes a while to do. */}
        {rereading && !loading && (
          <span
            role="img"
            aria-label={t("bql.executing")}
            title={t("bql.executing")}
            className="size-4 shrink-0 animate-spin rounded-full border-2 border-current/30 border-t-current text-muted-foreground"
          />
        )}
        {/* Same gate as the result body: while this query runs again its
            previous table is hidden, so it must not download unlabelled as
            the current result (w4/297). */}
        {result?.table && !loading && (
          <QueryResultExport
            result={result.table}
            queryString={query}
            figures={figures}
          />
        )}
        <Button
          variant="ghost"
          size="sm"
          onClick={() => onDelete(query)}
          className="gap-2"
          title={t("bql.deleteQuery")}
          aria-label={t("bql.deleteQuery")}
        >
          <Trash2 className="h-4 w-4" />
        </Button>
      </div>
    </div>
  );
}
