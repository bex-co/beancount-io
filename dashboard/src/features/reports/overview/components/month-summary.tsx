import { ChevronLeft, ChevronRight, History } from "lucide-react";
import { useHydrated } from "@tanstack/react-router";
import { Button } from "@/common/components/ui/button";
import { useTranslations } from "@/common/hooks/use-translations";
import { partSeparator } from "@/common/lib/format/part-separator";
import {
  type DataSeries,
  type IntervalDataSeries,
  formatPeriodMonth,
  formatTimeAgo,
  isLedgerDormant,
  isPeriodIncomplete,
} from "../lib/overview-utils";
import { MonthHeroChart } from "./month-hero-chart";

/**
 * The head of the page: which month the Overview is showing, stepped in
 * place, and how far the data reaches, then the year it sits in as one chart.
 *
 * It states facts only. A sentence reading the month ("you kept…", "net worth
 * rose, n months running") was tried and set aside: it judged a person's
 * savings, a company's cash-basis income and a public reference ledger with
 * one voice, and was wrong for most of them. The figures it drew on are in
 * the chart and the modules below.
 */
export function MonthSummary({
  dates,
  selectedDate,
  onSelectDate,
  dataThrough,
  income,
  expenses,
  netWorth,
  primaryCurrency,
  today,
  showChart = true,
}: {
  dates: string[];
  selectedDate: string;
  onSelectDate: (date: string) => void;
  /**
   * The ledger's last day with data, from its newest transaction with no
   * account, filter or time: a month past it is incomplete. A past Time
   * filter always ends long ago, so reading it off the filtered date calls
   * every filtered view of an active ledger dormant (w5/1149) and its last
   * month unfinished (w5/1255).
   */
  dataThrough: string;
  income: IntervalDataSeries;
  expenses: IntervalDataSeries;
  /** Net worth at market value, one point per month. */
  netWorth: DataSeries;
  primaryCurrency: string;
  today: string;
  showChart?: boolean;
}) {
  const { t, i18n } = useTranslations();
  const hydrated = useHydrated();
  const language = i18n.language;
  const monthStart = `${selectedDate.slice(0, 8)}01`;
  // Only a month the data reaches into but does not finish says so; one
  // wholly after the data simply has nothing in it.
  const incomplete =
    isPeriodIncomplete(selectedDate, dataThrough) && dataThrough >= monthStart;
  const dormant = isLedgerDormant(dataThrough, today);
  const throughLabel = incomplete
    ? t("page.overview.dataThrough", {
        // A ledger date, written as the ledger writes it, as every list
        // on these pages does.
        date: dataThrough,
      })
    : null;
  const lastEntry = dormant
    ? t("page.overview.lastEntry", {
        date: dataThrough,
        ago: formatTimeAgo(dataThrough, today, language),
      })
    : null;

  const index = dates.indexOf(selectedDate);
  const canGoPrevious = index > 0;
  const canGoNext = index >= 0 && index < dates.length - 1;

  return (
    <div className="grid gap-y-6">
      {/* Announced when the month changes: its name and how far its data
          reaches. */}
      <div aria-live="polite" className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          {/* The dateline is also the month's control. */}
          <div
            role="group"
            aria-label={t("page.overview.shownMonth")}
            className="flex items-center gap-2"
          >
            <Button
              type="button"
              variant="outline"
              size="icon"
              className="size-10 rounded-full text-muted-foreground aria-disabled:pointer-events-none aria-disabled:opacity-50 sm:size-8 pointer-coarse:size-11"
              aria-disabled={!canGoPrevious || undefined}
              disabled={!hydrated}
              onClick={() => {
                if (canGoPrevious) onSelectDate(dates[index - 1]);
              }}
              aria-label={t("common.previous")}
            >
              <ChevronLeft className="size-4 rtl:rotate-180" />
            </Button>
            <span
              key={selectedDate}
              className="min-w-[9.5rem] text-center text-sm font-semibold text-foreground"
              aria-hidden={!selectedDate || undefined}
            >
              <span>
                {selectedDate
                  ? formatPeriodMonth(selectedDate, language)
                  : t("page.overview.shownMonth")}
              </span>
              {throughLabel && !lastEntry && (
                // Persian's "، ": a middle dot after the year's digits read
                // as its zero `۰` (w23-routine/391).
                <span className="text-muted-foreground">{`${partSeparator(language)}${throughLabel}`}</span>
              )}
            </span>
            <Button
              type="button"
              variant="outline"
              size="icon"
              className="size-10 rounded-full text-muted-foreground aria-disabled:pointer-events-none aria-disabled:opacity-50 sm:size-8 pointer-coarse:size-11"
              aria-disabled={!canGoNext || undefined}
              disabled={!hydrated}
              onClick={() => {
                if (canGoNext) onSelectDate(dates[index + 1]);
              }}
              aria-label={t("common.next")}
            >
              <ChevronRight className="size-4 rtl:rotate-180" />
            </Button>
          </div>
          {lastEntry && (
            <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
              <History aria-hidden="true" className="size-3.5" />
              <span>{lastEntry}</span>
            </span>
          )}
        </div>
      </div>
      {showChart && (
        <MonthHeroChart
          dates={dates}
          selectedDate={selectedDate}
          onSelectDate={onSelectDate}
          dataThrough={dataThrough}
          income={income}
          expenses={expenses}
          netWorth={netWorth}
          primaryCurrency={primaryCurrency}
        />
      )}
    </div>
  );
}
