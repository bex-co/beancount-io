import { Card, CardContent } from "@/common/components/ui/card";
import { LedgerPage } from "@/common/components/ledger-page";
import {
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { Button } from "@/common/components/ui/button";
import { Alert, AlertDescription } from "@/common/components/ui/alert";
import { AlertTriangle, ArrowRight, FileUp, Filter } from "lucide-react";
import { formatLedgerDate } from "@/common/lib/format/ledger-date";
import { useQuery } from "@apollo/client/react";
import { isPendingReportRead } from "../lib/select-settled-report-data";
import {
  GetLedgerNetWorthOnDayDocument,
  GetLedgerOverviewDocument,
  GetLedgerOverviewValuationDocument,
} from "@/graphql/definitions";
import {
  Link,
  useHydrated,
  useLoaderData,
  useParams,
} from "@tanstack/react-router";
import { useLedgerSearchParams } from "@/common/providers/ledger-search-params-provider";
import { createLedgerId } from "@/common/lib/utils/encode";
import { useLedger } from "@/common/providers/ledger-provider";
import { RelatedLinks } from "@/common/components/related-links";
import { ErrorBoundary } from "@/common/components/error-boundary";
import { useTranslations } from "@/common/hooks/use-translations";
import { getErrorMessageKey } from "@/common/lib/errors/error-message";
import { overviewQueryDefaults } from "./constants";
import { ReadmeCard } from "@/common/components/readme-card";
import { useLedgerReadme } from "@/common/hooks/use-ledger-readme";
import { resolveLedgerPresentation } from "@/common/lib/seo/ledger-presentation";
import { getInvertIncomeLiabilitiesEquity } from "@/common/lib/fava-options";
import { StarButton } from "./components/star-button";
import { useLedgerPermission } from "@/common/hooks/use-ledger-permission";
import { QuickAskInput } from "@/features/ai-agent/components/quick-ask-input";
import { LedgerWritePermission } from "@/common/components/ledger-permission/write";
import { NetWorthCard } from "./components/net-worth-card";
import { AccountBalancesCard } from "./components/account-balances-card";
import { MoneyMovementSection } from "./components/money-movement-section";
import { RecentActivityCard } from "./components/recent-activity-card";
import {
  CustomizeButton,
  DashboardCustomizer,
} from "./components/dashboard-customizer";
import {
  type DashboardWidgetId,
  useDashboardLayout,
} from "./hooks/use-dashboard-layout";
import { useAccountMeta } from "./hooks/use-account-meta";
import {
  ReportEmptyState,
  ReportErrorState,
} from "@/common/components/state-components";
import { useQueryRetry } from "@/common/hooks/use-query-retry";
import { ReadErrorAction } from "@/common/components/read-error-action";
import { hasOverviewActivity, toLocalISODate } from "./lib/overview-utils";
import {
  describeLatestNetWorth,
  throughCurrentMonth,
} from "./lib/net-worth-valuation";
import { EmptyLedgerSetup } from "./components/empty-ledger-setup";
import { MonthSummary } from "./components/month-summary";
import { MonthCashFlow } from "./components/month-cash-flow";
import { useDataThrough, useOverviewMonth } from "./hooks/use-overview-month";
import { financialPositionPeriod } from "./lib/overview-month";
import { netWorthThrough, valuationThrough } from "./lib/net-worth-on-day";
import { dayApart } from "../lib/reader-day";

function PublicLedgerIntroduction({
  content,
  name,
  description,
  readmeVisible,
}: {
  content: string | null;
  name: string;
  description?: string | null;
  readmeVisible: boolean;
}) {
  const { t } = useTranslations();
  const presentation = resolveLedgerPresentation({
    name,
    description,
    readme: content,
    fallbackDescription: t("common.pageDescription.overview", {
      ledgerName: name,
    }),
  });
  return (
    <p className="mt-1 max-w-2xl text-sm leading-relaxed text-muted-foreground">
      {presentation.description}
      {readmeVisible && content && (
        <>
          {" "}
          <a
            href="#overview-ledger-notes"
            className="whitespace-nowrap text-foreground underline underline-offset-4"
          >
            {t("page.overview.ledgerNotes")}
          </a>
        </>
      )}
    </p>
  );
}

/**
 * One heading per section, and no sentence under it explaining what the
 * section is: the content says that. A card inside a section does not repeat
 * the heading either.
 */
function SectionHeading({
  id,
  title,
  meta,
}: {
  id: string;
  title: string;
  /** What the section is as of, quieter beside its title. */
  meta?: string;
}) {
  return (
    <h2
      id={id}
      className="flex flex-wrap items-baseline gap-x-2 text-xl font-semibold tracking-tight"
    >
      {title}
      {meta && (
        <span className="text-base font-normal tracking-normal text-muted-foreground tabular-nums">
          {meta}
        </span>
      )}
    </h2>
  );
}

/** Sections rise in one after another, unless the reader asked for less motion. */
const SECTION_ENTRANCE =
  "animate-in fade-in slide-in-from-bottom-2 duration-500 motion-reduce:animate-none";
const sectionDelay = (index: number) =>
  ({
    "--tw-animation-delay": `${Math.min(index, 6) * 70}ms`,
    "--tw-animation-fill-mode": "backwards",
  }) as CSSProperties;

const NO_INTERVALS: never[] = [];

/**
 * Overview page component
 * This page shows ledger overview information
 */
export default function LedgerOverviewPage() {
  const { t, i18n } = useTranslations();
  const { ledgerOwner, ledgerName } = useParams({
    from: "/ledger/$ledgerOwner/$ledgerName/",
  });
  const loaderData = useLoaderData({
    from: "/ledger/$ledgerOwner/$ledgerName/",
  });
  const initialReadme = loaderData?.readme;

  const ledgerId = createLedgerId(ledgerOwner, ledgerName);
  const readme = useLedgerReadme(ledgerId, initialReadme);
  const {
    primaryCurrency,
    ledgerName: ledgerDisplayName,
    ledgerData,
  } = useLedger();
  const { isAdmin, canWrite } = useLedgerPermission();
  const publicReader = !ledgerData.private && !canWrite;
  const { layout, setVisible, move, reset } = useDashboardLayout(ledgerId);
  // One customization panel for both entry points; see DashboardCustomizer.
  const [customizing, setCustomizing] = useState(false);
  const customizeOpener = useRef<HTMLElement | null>(null);
  const overviewHeading = useRef<HTMLHeadingElement>(null);
  const ledgerFilters = useLedgerSearchParams();
  const { account, filter, time } = ledgerFilters.searchParams;
  const invertIncomeLiabilitiesEquity =
    getInvertIncomeLiabilitiesEquity(ledgerData);

  // Flows (money movement, income vs expenses, cash flow) at cost.
  const overviewQuery = useQuery(GetLedgerOverviewDocument, {
    variables: {
      ledgerId,
      account,
      filter,
      time,
      ...overviewQueryDefaults,
    },
    fetchPolicy: "cache-first",
  });
  const { data, error, refetch: refetchOverview } = overviewQuery;
  // Hydrate with the day the loader used, then read the browser's current
  // day. If the server had no saved timezone, its reads stand in until the
  // browser-day reads arrive (w5/1217).
  const hydrated = useHydrated();
  const loadedToday = loaderData?.today;
  const today =
    !hydrated && loadedToday ? loadedToday : toLocalISODate(new Date());
  const fiscalYearEnd = ledgerData.favaOptions?.fiscalYearEnd;
  const day = dayApart({
    today,
    time,
    interval: overviewQueryDefaults.interval,
    fiscalYearEnd,
  });
  const { data: dayRead, refetch: refetchDay } = useQuery(
    GetLedgerNetWorthOnDayDocument,
    {
      variables: { ledgerId, account, filter, day: day ?? "" },
      skip: !day,
      fetchPolicy: "cache-first",
    },
  );
  const netWorthOnDay = useMemo(
    () => ({ day, read: dayRead, fiscalYearEnd }),
    [day, dayRead, fiscalYearEnd],
  );
  // Balances (net worth, account balances, distribution) at market value.
  const valuationQuery = useQuery(GetLedgerOverviewValuationDocument, {
    variables: {
      ledgerId,
      account,
      filter,
      time,
      interval: overviewQueryDefaults.interval,
    },
    fetchPolicy: "cache-first",
  });
  const { error: valuationError, refetch: refetchValuation } = valuationQuery;
  const valuationData = useMemo(
    () => valuationThrough(valuationQuery.data, netWorthOnDay),
    [valuationQuery.data, netWorthOnDay],
  );
  const overviewScope = JSON.stringify([ledgerId, account, filter, time]);
  const { failure, retrying, retry } = useQueryRetry(
    error,
    async () => {
      if (day) void refetchDay().catch(() => undefined);
      // Keep the retry busy until both primary reads settle, even if one
      // fails while the other is still pending.
      const results = await Promise.allSettled([
        refetchOverview(),
        refetchValuation(),
      ]);
      const rejected = results.find((result) => result.status === "rejected");
      if (rejected) throw rejected.reason;
    },
    overviewScope,
  );
  const valuationRetry = useQueryRetry(
    valuationError,
    refetchValuation,
    overviewScope,
  );

  const { accountMeta, pending: accountMetaPending } = useAccountMeta(ledgerId);

  // The ledger's own last day with data, whatever the filters: dormancy, the
  // month the page opens on, which months are incomplete and the day
  // Financial position names all read it (w5/1149, w5/1255).
  const dataThrough = useDataThrough({ ledgerId, today, loadedToday });
  // One month for the whole page: the summary, the money cards, their
  // history and the cash-flow diagram all answer for it.
  const month = useOverviewMonth({
    income: data?.getLedgerOverview?.incomeIntervalData ?? NO_INTERVALS,
    expenses: data?.getLedgerOverview?.expensesIntervalData ?? NO_INTERVALS,
    preferActiveMonth: publicReader,
    dataThrough,
    today,
    fiscalYearEnd,
  });
  const selectedDate = month.selectedDate;
  const latestDate = month.dates.at(-1);
  const positionPeriod = useMemo(
    () =>
      financialPositionPeriod({
        selectedDate,
        latestDate,
        dataThrough,
        today,
        time,
        fiscalYearEnd,
      }),
    [selectedDate, latestDate, dataThrough, today, time, fiscalYearEnd],
  );
  const positionValuation = useQuery(GetLedgerOverviewValuationDocument, {
    variables: {
      ledgerId,
      account: ledgerFilters.searchParams.account,
      filter: ledgerFilters.searchParams.filter,
      time: positionPeriod?.time,
      interval: overviewQueryDefaults.interval,
    },
    skip: !positionPeriod,
    fetchPolicy: "cache-first",
  });
  const positionRetry = useQueryRetry(
    positionValuation.error,
    positionValuation.refetch,
    JSON.stringify([ledgerId, account, filter, positionPeriod?.time]),
  );
  const market = valuationData?.market;
  const positionRead = isPendingReportRead(positionValuation)
    ? undefined
    : positionValuation.data;
  const positionData = useMemo(
    () => valuationThrough(positionRead, netWorthOnDay),
    [positionRead, netWorthOnDay],
  );
  const positionMarket = positionPeriod ? positionData?.market : market;
  // Valuation details describe the figure they sit under: the scoped read's,
  // when Financial position has one, priced as of its own day (w4/1120).
  const noteValuationData = positionPeriod ? positionData : valuationData;
  const costNetWorth = data?.getLedgerOverview?.netWorthData;
  const netWorthValuation = useMemo(
    () =>
      describeLatestNetWorth({
        market: noteValuationData?.market?.netWorthData ?? [],
        cost: netWorthThrough(costNetWorth ?? [], "cost", netWorthOnDay),
        units: noteValuationData?.held?.netWorthData ?? [],
        currency: primaryCurrency,
        today,
        pricePairs: noteValuationData?.getLedgerCommodities ?? [],
        managedSources: noteValuationData?.getLedgerManagedPrices ?? [],
      }),
    [costNetWorth, netWorthOnDay, noteValuationData, primaryCurrency, today],
  );

  // Do not keep a prior period's overview cards while a replacement read is in
  // flight — the URL/filters already name the new scope. Both reads gate the
  // page, so a balance is never drawn at cost and then redrawn at market.
  let reportState: ReactNode;
  if (failure) {
    reportState = (
      <ReportErrorState error={failure} onRetry={retry} retrying={retrying} />
    );
  } else if (
    isPendingReportRead(overviewQuery) ||
    (!valuationRetry.failure && isPendingReportRead(valuationQuery))
  ) {
    reportState = (
      <div className="space-y-6 md:space-y-8">
        <Card>
          <CardContent>
            <div
              className="flex items-center justify-center py-14"
              role="status"
              aria-live="polite"
              aria-busy="true"
            >
              <div className="text-center space-y-3">
                <div className="mx-auto h-8 w-8 rounded-full border-b-2 border-primary animate-spin" />
                <p className="text-sm text-muted-foreground">
                  {t("page.overview.loading")}
                </p>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  // The initial writer load stays compact. Once it fails, the controls and
  // error remain in place for the retry. Public readers always keep the header.
  if (reportState && !failure && !publicReader) return reportState;

  const showStarButton = !isAdmin;
  const isStarred = ledgerData?.isStarred ?? false;
  const displayName = publicReader
    ? resolveLedgerPresentation({
        name: ledgerData.name ?? ledgerDisplayName ?? ledgerName,
        title: ledgerData.options.title,
        fallbackDescription: "",
      }).title
    : (ledgerDisplayName ?? ledgerName);
  const overview = data?.getLedgerOverview;
  const hasActivity = hasOverviewActivity(overview);
  const hasActiveFilters = Boolean(
    ledgerFilters.searchParams.account ||
    ledgerFilters.searchParams.filter ||
    ledgerFilters.searchParams.time,
  );
  // The flows still load without the market read; the balance modules say
  // they could not, rather than fall back to a figure at cost.
  const balancesError = valuationRetry.failure ? (
    <Alert variant="destructive">
      <AlertDescription>
        <p>{t(getErrorMessageKey(valuationRetry.failure))}</p>
        <ReadErrorAction
          error={valuationRetry.failure}
          onRetry={valuationRetry.retry}
          retrying={valuationRetry.retrying}
        />
      </AlertDescription>
    </Alert>
  ) : null;
  // The one thing on the page that asks the writer to act: holdings valued
  // at prices that stopped updating. Said once, beside the balances it
  // affects, with the way to fix it; the Net Worth card keeps the per-holding
  // detail. A note, not a banner: it qualifies figures, it does not lead.
  const staleSince = netWorthValuation?.staleSince ?? null;
  const staleNoticeShown =
    canWrite &&
    !reportState &&
    hasActivity &&
    staleSince !== null &&
    (!positionPeriod || positionPeriod.date === today) &&
    !layout.hidden.includes("financial-position");
  const staleNotice = staleNoticeShown ? (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
      <AlertTriangle
        aria-hidden="true"
        className="size-4 shrink-0 text-amber-600 dark:text-amber-400"
      />
      <p className="min-w-0">
        {t("page.overview.pricesNotUpdated", {
          date:
            formatLedgerDate(staleSince, i18n.language, {
              dateStyle: "medium",
            }) ?? staleSince,
          count:
            netWorthValuation?.holdings.filter((holding) => holding.stale)
              .length ?? 0,
        })}
      </p>
      <Link
        to="/ledger/$ledgerOwner/$ledgerName/commodities"
        params={{ ledgerOwner, ledgerName }}
        className="inline-flex items-center gap-1 font-medium text-foreground underline-offset-4 hover:underline"
      >
        {t("page.overview.updatePrices")}
        <ArrowRight aria-hidden="true" className="size-4 rtl:rotate-180" />
      </Link>
    </div>
  ) : null;

  // The month's summary and its chart lead the page whenever there is a
  // month to show.
  const heroShown = !reportState && hasActivity && month.selectedDate !== "";
  // The day Financial position answers for: the month's close, or the
  // ledger's last day with data.
  const positionDate =
    positionPeriod?.date ??
    [
      throughCurrentMonth(market?.netWorthData ?? [], today).at(-1)?.date,
      dataThrough,
    ]
      .filter((date): date is string => Boolean(date))
      .sort()[0];
  const netWorth = (trend: boolean) => (
    <NetWorthCard
      data={market?.netWorthData ?? []}
      valuation={netWorthValuation}
      primaryCurrency={primaryCurrency}
      ledgerOwner={ledgerOwner}
      ledgerName={ledgerName}
      today={today}
      selectedDate={month.selectedDate || undefined}
      dataThrough={dataThrough}
      positionPoint={
        positionPeriod ? positionMarket?.netWorthData.at(-1) : undefined
      }
      staleNoticeShown={staleNoticeShown}
      // Without a trend the page's hero chart draws the line (and lists the
      // months), and the figure heads the Accounts card.
      trend={trend}
    />
  );
  const monthBalancesAlert =
    positionPeriod && positionRetry.failure ? (
      <Alert variant="destructive">
        <AlertDescription>
          <p>{t(getErrorMessageKey(positionRetry.failure))}</p>
          <ReadErrorAction
            error={positionRetry.failure}
            onRetry={positionRetry.retry}
            retrying={positionRetry.retrying}
          />
        </AlertDescription>
      </Alert>
    ) : null;
  const accountBalances = (summary: ReactNode | undefined) => (
    <AccountBalancesCard
      summary={summary}
      assets={positionMarket?.assetsHierarchyData}
      liabilities={positionMarket?.liabilitiesHierarchyData}
      primaryCurrency={primaryCurrency}
      invertLiabilities={invertIncomeLiabilitiesEquity}
      ledgerOwner={ledgerOwner}
      ledgerName={ledgerName}
      time={positionPeriod?.time ?? ledgerFilters.searchParams.time}
      fiscalYearEnd={fiscalYearEnd}
      // The same day the Net Worth card names.
      asOf={positionDate}
      pending={Boolean(positionPeriod && !positionData)}
    />
  );
  const widgets: Record<DashboardWidgetId, ReactNode> = {
    "financial-position": (
      <section
        aria-labelledby="overview-financial-position-heading"
        className="space-y-3"
      >
        <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
          <SectionHeading
            key={positionDate}
            id="overview-financial-position-heading"
            title={t("page.overview.financialPosition")}
            // One card answers for one day, so the section names it once.
            meta={
              heroShown && positionDate
                ? (formatLedgerDate(positionDate, i18n.language, {
                    dateStyle: "medium",
                  }) ?? positionDate)
                : undefined
            }
          />
          {staleNotice}
        </div>
        {balancesError ??
          (heroShown ? (
            // A size container: the card lays its sides out by the width
            // the section has, which a sidebar narrows. The figure heads the
            // card that lists what it adds up.
            <div className="@container grid gap-4">
              {monthBalancesAlert ? (
                <>
                  <Card className="gap-0 px-5 py-5">{netWorth(false)}</Card>
                  {monthBalancesAlert}
                </>
              ) : (
                accountBalances(netWorth(false))
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1.4fr)_minmax(19rem,0.8fr)]">
              {netWorth(true)}
              {monthBalancesAlert ?? accountBalances(undefined)}
            </div>
          ))}
      </section>
    ),
    "money-movement": (
      <MoneyMovementSection
        income={overview?.incomeIntervalData ?? []}
        expenses={overview?.expensesIntervalData ?? []}
        primaryCurrency={primaryCurrency}
        ledgerOwner={ledgerOwner}
        ledgerName={ledgerName}
        dates={month.dates}
        selectedDate={month.selectedDate}
        onSelectDate={month.setSelectedDate}
        timeFilter={month.timeFilter}
        dataThrough={dataThrough}
        history={!heroShown}
        flow={
          <MonthCashFlow
            ledgerId={ledgerId}
            account={ledgerFilters.searchParams.account}
            filter={ledgerFilters.searchParams.filter}
            time={month.timeFilter}
            accountMeta={accountMeta}
            primaryCurrency={primaryCurrency}
            accountMetaPending={accountMetaPending}
          />
        }
      />
    ),
    "recent-activity": (
      <RecentActivityCard
        ledgerId={ledgerId}
        ledgerOwner={ledgerOwner}
        ledgerName={ledgerName}
        account={ledgerFilters.searchParams.account}
        filter={ledgerFilters.searchParams.filter}
        time={ledgerFilters.searchParams.time}
        today={today}
        loadedToday={loadedToday}
        primaryCurrency={primaryCurrency}
        incomeRoot={ledgerData.options.nameIncome}
        expensesRoot={ledgerData.options.nameExpenses}
        canWrite={canWrite}
      />
    ),
    readme: (
      <div id="overview-ledger-notes" className="scroll-mt-4">
        <ReadmeCard
          ledgerId={ledgerId}
          initialReadme={initialReadme}
          headingOffset={1}
          // A writer's notes follow the figures, as a preview to read on
          // from; a public reader's are what the page is there to explain.
          collapse={
            publicReader
              ? undefined
              : {
                  more: t("page.overview.readMore"),
                  less: t("common.showLess"),
                }
          }
        />
      </div>
    ),
  };

  // Literal class sets, one per reader, so Tailwind sees every name.
  const headLayout = publicReader
    ? {
        grid: "grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 gap-y-6 @6xl/overview-head:grid-cols-[minmax(0,1fr)_minmax(0,26rem)_auto] @6xl/overview-head:gap-x-6",
        actions:
          "col-start-2 row-start-1 flex shrink-0 items-center gap-1.5 @6xl/overview-head:col-start-3",
        ask: "col-span-full row-start-2 max-w-3xl @6xl/overview-head:col-span-1 @6xl/overview-head:col-start-2 @6xl/overview-head:row-start-1 @6xl/overview-head:max-w-none @6xl/overview-head:-mt-1.5",
        summary: "col-span-full row-start-3 @6xl/overview-head:row-start-2",
      }
    : {
        grid: "grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 gap-y-6 @4xl/overview-head:grid-cols-[minmax(0,1fr)_minmax(0,26rem)_auto] @4xl/overview-head:gap-x-6",
        actions:
          "col-start-2 row-start-1 flex shrink-0 items-center gap-1.5 @4xl/overview-head:col-start-3",
        ask: "col-span-full row-start-2 max-w-3xl @4xl/overview-head:col-span-1 @4xl/overview-head:col-start-2 @4xl/overview-head:row-start-1 @4xl/overview-head:max-w-none @4xl/overview-head:-mt-1.5",
        summary: "col-span-full row-start-3 @4xl/overview-head:row-start-2",
      };

  const unavailableWidget = readme.missing ? "readme" : undefined;
  const availableOrder = layout.order.filter((id) => id !== unavailableWidget);
  const visibleWidgetIds = availableOrder.filter(
    (id) => !layout.hidden.includes(id),
  );
  const narrativeOnly = Boolean(reportState) || !hasActivity;

  return (
    // The ledger pages' shared column and gutter.
    // An article's page: the headline and its chart sit on the page itself,
    // and the modules under them are quiet tinted panels, with no outline or
    // shadow, so nothing frames a figure more loudly than the headline.
    // A module marked plain sits on the page like the hero, so the page
    // alternates between open charts and panels of detail.
    <LedgerPage className="space-y-10 pb-4 md:space-y-14 [&_[data-slot=card]:not([data-plain])]:rounded-xl [&_[data-slot=card]:not([data-plain])]:border-0 [&_[data-slot=card]:not([data-plain])]:bg-muted/50 [&_[data-slot=card]:not([data-plain])]:shadow-none">
      {/* The page's own header, not a card: the ledger's name, its actions,
          and the question box. Writers already know which page this is, so
          the sentence describing the dashboard is kept for public readers,
          who arrive without that context. */}
      <header
        className={`@container/overview-head ${SECTION_ENTRANCE}`}
        style={sectionDelay(0)}
      >
        {/* One grid: the name and the actions on the first row, and the
            question box beside them where the header itself has room —
            measured on the header, not the window, which a sidebar narrows.
            A public reader's long title and introduction need more of that
            room before the box sits beside them. Otherwise the box follows
            the name, ahead of the month and its figures. */}
        <div className={headLayout.grid}>
          <div className="min-w-0">
            <h1
              ref={overviewHeading}
              tabIndex={-1}
              // The ledger's name labels the page; the month's summary
              // below is what it says, so that is the larger type. A
              // public reader arrives without context: the title leads.
              // The ledger pages' title size; on its home page the
              // ledger's own name is the title.
              translate="no"
              className={`text-xl sm:text-2xl font-semibold tracking-tight outline-none ${publicReader ? "" : "truncate"}`}
            >
              {displayName}
            </h1>
            {publicReader && (
              <PublicLedgerIntroduction
                content={readme.content}
                name={displayName}
                description={ledgerData.description}
                readmeVisible={visibleWidgetIds.includes("readme")}
              />
            )}
          </div>
          <div className={headLayout.actions}>
            <LedgerWritePermission>
              <Button asChild variant="outline" className="pointer-coarse:h-11">
                <Link
                  to="/ledger/$ledgerOwner/$ledgerName/import"
                  params={{ ledgerOwner, ledgerName }}
                >
                  <FileUp />
                  {t("common.relatedLinks.import")}
                </Link>
              </Button>
            </LedgerWritePermission>
            {showStarButton && (
              <StarButton
                ledgerId={ledgerId}
                isStarred={isStarred}
                starLabel={t("page.overview.starButton.star")}
                starredLabel={t("page.overview.starButton.starred")}
              />
            )}
            <DashboardCustomizer
              showTrigger={!publicReader}
              layout={{ ...layout, order: availableOrder }}
              setVisible={setVisible}
              move={(id, direction) => move(id, direction, unavailableWidget)}
              reset={reset}
              open={customizing}
              onOpenChange={(open) => {
                // Opened by its own header trigger: Radix returns focus there.
                if (open) customizeOpener.current = null;
                setCustomizing(open);
              }}
              returnFocus={customizeOpener}
              closeFocusFallback={overviewHeading}
            />
          </div>
          {(heroShown || (failure && !publicReader)) && (
            <div className={headLayout.summary}>
              <MonthSummary
                dates={month.dates}
                selectedDate={month.selectedDate}
                onSelectDate={month.setSelectedDate}
                dataThrough={dataThrough}
                income={overview?.incomeIntervalData ?? []}
                expenses={overview?.expensesIntervalData ?? []}
                netWorth={market?.netWorthData ?? []}
                primaryCurrency={primaryCurrency}
                today={today}
                showChart={heroShown}
              />
            </div>
          )}
          <div className={headLayout.ask}>
            <QuickAskInput />
          </div>
        </div>
      </header>

      {reportState ? (
        <div id="overview-report-state">{reportState}</div>
      ) : !hasActivity ? (
        <div id="overview-report-state">
          {hasActiveFilters ? (
            <ReportEmptyState
              Icon={Filter}
              title={t("page.overview.filteredEmptyTitle")}
              message={t("page.overview.filteredEmptyDescription")}
            />
          ) : (
            <EmptyLedgerSetup
              ledgerOwner={ledgerOwner}
              ledgerName={ledgerName}
              entryFile={
                // A valueless `custom "beancountio-option"` parses as `""`,
                // which means unset — mirror resolveEntryFile's routing order
                // (entry-type file → default_file → "main.bean").
                ledgerData.bcioOptions.transactionFile ||
                ledgerData.bcioOptions.defaultFile ||
                "main.bean"
              }
              canWrite={canWrite}
            />
          )}
        </div>
      ) : visibleWidgetIds.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center gap-4 py-12 text-center">
            <p className="text-sm text-muted-foreground">
              {t("page.overview.allWidgetsHidden")}
            </p>
            <CustomizeButton
              aria-haspopup="dialog"
              onClick={(event) => {
                customizeOpener.current = event.currentTarget;
                setCustomizing(true);
              }}
            />
          </CardContent>
        </Card>
      ) : (
        visibleWidgetIds.map((id, index) => (
          <div
            key={id}
            id={`overview-widget-${id}`}
            className={`scroll-mt-4 ${SECTION_ENTRANCE}`}
            style={sectionDelay(index + 1)}
          >
            <ErrorBoundary>{widgets[id]}</ErrorBoundary>
          </div>
        ))
      )}

      {publicReader && narrativeOnly && visibleWidgetIds.includes("readme") && (
        <ErrorBoundary>{widgets.readme}</ErrorBoundary>
      )}

      <RelatedLinks
        links={[
          {
            label: t("common.relatedLinks.journal"),
            to: `/ledger/${ledgerOwner}/${ledgerName}/journal`,
          },
          {
            label: t("common.relatedLinks.balanceSheet"),
            to: `/ledger/${ledgerOwner}/${ledgerName}/balance-sheet`,
          },
          {
            label: t("common.relatedLinks.incomeStatement"),
            to: `/ledger/${ledgerOwner}/${ledgerName}/income-statement`,
          },
          {
            label: t("common.relatedLinks.cashFlow"),
            to: `/ledger/${ledgerOwner}/${ledgerName}/cash-flow`,
          },
        ]}
      />
    </LedgerPage>
  );
}
