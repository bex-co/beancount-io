import { useLedgerAccess } from "@/common/hooks/use-ledger-access";
import { carryBalanceToToday } from "@/common/series-util";
import { StyleSheet, View } from "react-native";
import { useEffect, useMemo, useRef, useState } from "react";
import { Ionicons, MaterialCommunityIcons } from "@expo/vector-icons";
import { useTranslations } from "@/common/hooks/use-translations";
import { useLedgerReadContext } from "@/common/hooks/use-ledger-read-context";
import { useBalanceSheet } from "@/screens/home-screen/hooks/use-balance-sheet";
import { useBalanceSheetBasis } from "@/screens/home-screen/hooks/use-balance-sheet-basis";
import { useLedgerPrices } from "@/common/hooks/use-ledger-prices";
import {
  resolveNetWorthFootnote,
  selectAssetsSeries,
  selectLiabilitiesSeries,
  selectNetWorthSeries,
  selectSeriesValuation,
  type SettledCostBasisState,
  type SheetSeries,
} from "@/screens/home-screen/selectors/select-balance-sheet-series";
import { valuationStatus, type Valuation } from "@/common/valuation";
import { ValuationSheet } from "@/components/valuation-sheet";
import { useToday } from "@/common/hooks/use-today";
import {
  AccountChartsCard,
  type ChartKey,
} from "@/screens/home-screen/components/account-charts-card";
import { RecentTransactionsCard } from "@/screens/home-screen/components/recent-transactions-card";
import { SpendingCard } from "@/screens/home-screen/components/spending-card";
import { BudgetCard } from "@/screens/home-screen/components/budget-card";
import { FeedCard } from "@/screens/home-screen/components/feed-card";
import { ColorTheme } from "@/types/theme-props";
import { useRouter } from "expo-router";
import { homeRefresh } from "@/screens/home-screen/home-refresh";
import { useGuest } from "@/common/guest/guest-context";
import { useThemeStyle } from "@/common/hooks";
import { useTheme } from "@/common/theme";
import { RecentTransactionsSkeleton } from "@/screens/home-screen/components/home-skeletons";
import {
  DashboardCard,
  dashboardContentStyle,
  DashboardScrollView,
  LedgerDrawerHeader,
  StaleDataBanner,
} from "@/components";
import {
  LedgerGuard,
  LedgerOpening,
  useLedgerGuard,
} from "@/components/ledger-guard";
import { useLedgerErrors } from "@/common/hooks/use-ledger-errors";
import { isShowingStaleDataFromQueries } from "@/common/apollo/stale-data";
import { selectReadContextState } from "@/common/apollo/card-load-state";

const getStyles = (theme: ColorTheme) =>
  StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: theme.white,
    },
  });

const HomeScreenImpl = (): JSX.Element => {
  const guest = useGuest();
  const { t, locale } = useTranslations();
  const theme = useTheme().colorTheme;
  const styles = useThemeStyle(getStyles);
  const router = useRouter();
  const ledgerId = useLedgerGuard();
  const { refetch: ledgerErrorsRefetch } = useLedgerErrors(ledgerId);
  const { canWrite } = useLedgerAccess();
  const {
    primaryCurrency: currency,
    refetch: ledgerMetaRefetch,
    data: ledgerMeta,
    error: ledgerMetaError,
  } = useLedgerReadContext(ledgerId);

  const today = useToday();
  // One balance-sheet query feeds all three curves on the card. Home is the
  // only place net worth is charted; the Accounts tab is account lists only.
  const {
    data: balanceSheet,
    loading: balanceSheetLoading,
    refetch: balanceSheetRefetch,
    error: balanceSheetError,
  } = useBalanceSheet(ledgerId, today);
  // Each curve is carried to today: a balance series ends at the month of the
  // ledger's last entry or price, and 1M/3M/6M count back from its last point,
  // so a month with nothing yet showed the last month's change as this one's
  // (w21/414; account detail does the same since w21/240).
  const netWorthSeries = useMemo(
    () =>
      carryBalanceToToday(selectNetWorthSeries(currency, balanceSheet), today),
    [currency, balanceSheet, today],
  );
  const assetsSeries = useMemo(
    () =>
      carryBalanceToToday(selectAssetsSeries(currency, balanceSheet), today),
    [currency, balanceSheet, today],
  );
  const liabilitiesSeries = useMemo(
    () =>
      carryBalanceToToday(
        selectLiabilitiesSeries(currency, balanceSheet),
        today,
      ),
    [currency, balanceSheet, today],
  );
  // The balances behind the curves: a month that held euros, exchanged since,
  // names them, or the curve reads the exchange as a gain (w31-routine/788).
  const chartBalances = useMemo(() => {
    const sheet = balanceSheet?.getLedgerBalanceSheet;
    return {
      netWorth: sheet?.netWorthData,
      assets: sheet?.assetsData,
      liabilities: sheet?.liabilitiesData,
    };
  }, [balanceSheet]);
  // Every figure on the card is at market. The same curves at cost and in
  // units, and the ledger's price dates, are what let each caption say so:
  // which basis, how old its prices, which holdings stayed at cost or out.
  const {
    data: balanceSheetBasis,
    loading: basisLoading,
    refetch: basisRefetch,
    error: basisError,
  } = useBalanceSheetBasis(ledgerId, today);
  const {
    prices,
    managed,
    data: pricesData,
    loading: pricesLoading,
    refetch: pricesRefetch,
    error: pricesError,
  } = useLedgerPrices(ledgerId);
  const { valuations, chartCaptions } = useMemo(() => {
    const valuationOf = (series: SheetSeries) =>
      selectSeriesValuation(
        currency,
        series,
        balanceSheet,
        balanceSheetBasis,
        prices,
        today,
        managed,
      );
    const pages: Record<ChartKey, Valuation> = {
      netWorth: valuationOf("netWorthData"),
      assets: valuationOf("assetsData"),
      liabilities: valuationOf("liabilitiesData"),
    };
    // One status line per page; none for a page whose total values no
    // holding, since a cash balance has no basis to state.
    const caption = (key: ChartKey) =>
      valuationStatus(pages[key], t, locale) ?? undefined;
    return {
      valuations: pages,
      chartCaptions: {
        netWorth: caption("netWorth"),
        assets: caption("assets"),
        liabilities: caption("liabilities"),
      },
    };
  }, [
    t,
    locale,
    currency,
    balanceSheet,
    balanceSheetBasis,
    prices,
    managed,
    today,
  ]);
  const footnoteScope = `${ledgerId}|${currency}|${locale}|${today}`;
  const settledFootnoteRef = useRef<SettledCostBasisState>({
    scope: footnoteScope,
    footnote: undefined,
  });
  const settledFootnote = resolveNetWorthFootnote(settledFootnoteRef.current, {
    scope: footnoteScope,
    valuation: valuations.netWorth,
    currency,
    t,
    marketLoading: balanceSheetLoading,
    basisLoading,
    marketError: balanceSheetError,
    basisError,
  });
  useEffect(() => {
    settledFootnoteRef.current = settledFootnote;
  }, [settledFootnote]);
  const chartFootnotes = useMemo(
    () => ({ netWorth: settledFootnote.footnote }),
    [settledFootnote.footnote],
  );
  // The page whose holdings the detail sheet shows; null while it is closed.
  const [detailPage, setDetailPage] = useState<ChartKey | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshSignal, setRefreshSignal] = useState(0);
  // Skeleton only on first load. Folding `refreshing` in here meant every
  // pull-to-refresh tore a perfectly good chart down to a pulsing tile — the
  // inverse of the rule the rest of the app follows, where current content
  // stays visible under the RefreshControl spinner.
  //
  // The basis and price reads hold the skeleton too, so a caption never lands
  // after its figure and pushes it down. A failed one releases it: the figure
  // then says only what it can still tell.
  const contextState = selectReadContextState(ledgerMeta, ledgerMetaError);
  const isLoading =
    contextState === "loading" ||
    (balanceSheetLoading && !balanceSheet) ||
    (basisLoading && !balanceSheetBasis && !basisError) ||
    (pricesLoading && !pricesData && !pricesError);
  // First-load failure (error, no cache) keeps the chart skeleton; cached
  // data with a failed refetch shows the numbers + stale banner instead.
  const chartError =
    (Boolean(balanceSheetError) && !balanceSheet) || contextState === "failed";
  // Every read the card's figures, captions and holdings sheet are built from,
  // not just the curves: a basis or price read left failed kept the stale and
  // at-cost notes out, with no banner to say so (w23-routine/360). The tile
  // stays busy until the reads settle. A failed permission read behind + is
  // read again by useLedgerAccess once these are answered.
  const retryChart = () =>
    Promise.all([
      ledgerMetaRefetch(),
      balanceSheetRefetch(),
      basisRefetch(),
      pricesRefetch(),
    ]).catch(() => undefined);
  const showStale = isShowingStaleDataFromQueries([
    { data: balanceSheet, error: balanceSheetError },
    { data: balanceSheetBasis, error: basisError },
    { data: pricesData, error: pricesError },
    { data: ledgerMeta, error: ledgerMetaError },
  ]);
  const refetchAll = async () => {
    setRefreshSignal((signal) => signal + 1);
    try {
      await Promise.all([
        ledgerMetaRefetch(),
        balanceSheetRefetch(),
        basisRefetch(),
        pricesRefetch(),
        // The bell counts these: a ledger broken or fixed elsewhere showed
        // the old badge after a pull (w21/138).
        ledgerErrorsRefetch(),
      ]);
    } catch {
      // Query errors render in the cards or the guest access boundary.
    }
  };
  // A save from + refreshes Home through its own invalidation (see homeRefresh).
  const { onPull } = homeRefresh({ setRefreshing, refetchAll });

  const onAddTransaction = () => {
    router.navigate({ pathname: "/add-transaction" });
  };

  return (
    <View style={styles.container}>
      <LedgerDrawerHeader
        title={t("home")}
        action={
          canWrite && {
            testID: "home-add-menu-button",
            accessibilityLabel: t("quickAdd"),
            icon: <Ionicons name="add" size={26} color={theme.black} />,
            items: [
              {
                label: t("enterNewTransaction"),
                icon: (
                  <MaterialCommunityIcons
                    name="gesture-tap"
                    size={22}
                    color={theme.black80}
                  />
                ),
                onPress: onAddTransaction,
              },
              {
                label: t("scanReceipt"),
                icon: (
                  <Ionicons
                    name="scan-outline"
                    size={22}
                    color={theme.black80}
                  />
                ),
                onPress: () => {
                  router.navigate({ pathname: "/receipt-capture" });
                },
              },
            ],
          }
        }
      />
      {showStale ? <StaleDataBanner /> : null}
      <DashboardScrollView
        refreshing={refreshing}
        onRefresh={onPull}
        ledgerId={ledgerId}
      >
        <AccountChartsCard
          currency={currency}
          netWorthSeries={netWorthSeries}
          assetsSeries={assetsSeries}
          liabilitiesSeries={liabilitiesSeries}
          captions={chartCaptions}
          footnotes={chartFootnotes}
          balances={chartBalances}
          onCaptionPress={setDetailPage}
          loading={isLoading}
          error={chartError}
          onRetry={retryChart}
          ledgerId={ledgerId}
        />
        <ValuationSheet
          valuation={detailPage === null ? null : valuations[detailPage]}
          ledgerId={ledgerId}
          canWrite={canWrite}
          onClose={() => setDetailPage(null)}
        />

        <RecentTransactionsCard
          ledgerId={ledgerId}
          refreshSignal={refreshSignal}
          onAddTransaction={canWrite ? onAddTransaction : undefined}
        />

        <SpendingCard
          ledgerId={ledgerId}
          currency={currency}
          refreshSignal={refreshSignal}
        />

        <BudgetCard
          canWrite={canWrite}
          ledgerId={ledgerId}
          refreshSignal={refreshSignal}
        />

        {!guest && <FeedCard refreshSignal={refreshSignal} />}
      </DashboardScrollView>
    </View>
  );
};

/** The first load, for `LedgerGuard`: the cards at the top of the screen. */
function HomeOpening(): JSX.Element {
  const { t } = useTranslations();
  return (
    <LedgerOpening tab title={t("home")}>
      <View style={dashboardContentStyle}>
        <AccountChartsCard
          currency=""
          netWorthSeries={[]}
          assetsSeries={[]}
          liabilitiesSeries={[]}
          captions={{
            netWorth: undefined,
            assets: undefined,
            liabilities: undefined,
          }}
          footnotes={{}}
          onCaptionPress={() => undefined}
          loading
          error={false}
          ledgerId=""
        />
        <DashboardCard title={t("recentTransactions")} bleed>
          <RecentTransactionsSkeleton />
        </DashboardCard>
      </View>
    </LedgerOpening>
  );
}

export const HomeScreen = () => {
  return (
    <LedgerGuard opening={<HomeOpening />}>
      <HomeScreenImpl />
    </LedgerGuard>
  );
};
