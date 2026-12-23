import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import * as WebBrowser from "expo-web-browser";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { withAppMarker } from "@/common/site-url";
import { headerActionMaxFontSizeMultiplier, useTheme } from "@/common/theme";
import { useThemeStyle } from "@/common/hooks/use-theme-style";
import { useTranslations } from "@/common/hooks/use-translations";
import { useReduceMotion } from "@/common/hooks/use-reduce-motion";
import { useCloseOnLink } from "@/common/hooks/use-close-on-link";
import { formatLedgerDateShort } from "@/common/date-format";
import { partSeparator } from "@/common/number-locale";
import { formatHolding, type Holding } from "@/common/balance-display";
import { stalePrices, type Valuation } from "@/common/valuation";
import { buildLedgerUrl } from "@/common/app-links/build-ledger-url";
import { getServerUrl } from "@/common/vars/server-url";
import { Button } from "@/components/button";
import { ColorTheme } from "@/types/theme-props";
import { useGuest } from "@/common/guest/guest-context";
import { prefersStackedLayout } from "@/common/theme/dynamic-type";
import { sheetColumn } from "@/common/content-column";
import { LEADING_TEXT_ALIGN } from "@/common/rtl";

const getStyles = (theme: ColorTheme) =>
  StyleSheet.create({
    overlay: {
      flex: 1,
      backgroundColor: theme.overlay,
      justifyContent: "flex-end",
    },
    sheet: {
      ...sheetColumn,
      backgroundColor: theme.white,
      borderTopLeftRadius: 16,
      borderTopRightRadius: 16,
      maxHeight: "80%",
    },
    header: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      paddingHorizontal: 16,
      paddingVertical: 14,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: theme.black40,
    },
    title: {
      flex: 1,
      fontSize: 18,
      fontWeight: "600",
      color: theme.text01,
      textAlign: LEADING_TEXT_ALIGN,
    },
    closeAction: {
      flexShrink: 0,
    },
    close: {
      fontSize: 16,
      color: theme.primary,
    },
    row: {
      flexDirection: "row",
      alignItems: "center",
      paddingHorizontal: 16,
      paddingVertical: 12,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: theme.black20,
      gap: 12,
    },
    holding: {
      flex: 1,
      fontSize: 16,
      color: theme.text01,
      textAlign: LEADING_TEXT_ALIGN,
    },
    detail: {
      flexShrink: 1,
      alignItems: "flex-end",
    },
    // Accessibility text sizes: an enlarged price date took the row's whole
    // width and squeezed the holding beside it to zero. The detail moves
    // under the holding instead, both left at the leading edge.
    rowStacked: {
      flexDirection: "column",
      alignItems: "stretch",
      gap: 4,
    },
    holdingStacked: {
      flex: 0,
    },
    detailStacked: {
      alignItems: "flex-start",
    },
    dateStacked: {
      textAlign: LEADING_TEXT_ALIGN,
    },
    date: {
      fontSize: 14,
      color: theme.black80,
      textAlign: "right",
    },
    stale: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
    },
    staleText: {
      flexShrink: 1,
      fontSize: 14,
      color: theme.warningText,
    },
    footer: {
      padding: 16,
    },
  });

type Entry = {
  kind: "priced" | "atCost" | "notInTotal";
  holding: Holding;
  /** What the row says about the holding's price. */
  detail: string;
  stale: boolean;
};

/**
 * The detail behind a valued total's status line (w4/m27 rule 2): every held
 * commodity with its latest price date — stale ones first and marked — then
 * those still at cost and those left out of the total, and one way to fix
 * them, the ledger's Commodities page on the web. That link is offered only
 * to readers who can write the ledger: a read-only reader landed on a page
 * that cannot update anything (w0/031).
 */
export function ValuationSheet({
  valuation,
  ledgerId,
  canWrite,
  onClose,
}: {
  /** The holdings to show; null while the sheet is closed. */
  valuation: Valuation | null;
  ledgerId: string;
  /** Whether the signed-in reader may write the ledger's prices. */
  canWrite: boolean;
  onClose: () => void;
}): JSX.Element | null {
  const { t, locale } = useTranslations();
  const theme = useTheme().colorTheme;
  const styles = useThemeStyle(getStyles);
  const insets = useSafeAreaInsets();
  const guest = useGuest();
  const { fontScale } = useWindowDimensions();
  const stacked = prefersStackedLayout(fontScale);
  // UIKit's slide moves the whole modal, backdrop included, whatever the
  // setting says; with Reduce Motion on the sheet appears in place, as the
  // app's Reanimated sheets do (w23-routine/415).
  const reduceMotion = useReduceMotion();
  useCloseOnLink(valuation !== null, onClose);
  if (valuation === null) return null;

  const stale = stalePrices(valuation);
  const fresh = valuation.priced
    .filter((holding) => !holding.stale)
    .sort(
      (a, b) =>
        a.currency.localeCompare(b.currency) ||
        (a.costCurrency ?? "").localeCompare(b.costCurrency ?? ""),
    );
  // When the same commodity is held in more than one cost currency (e.g.
  // `27 VTI {EUR}` and `4 VTI {USD}`), name each lot's cost currency in
  // beancount's notation so the rows tell themselves apart while
  // single-cost-currency rows (`1 BTC`, `10 VEUR`) stay clean (w23-routine/248).
  const costCurrenciesByCommodity = new Map<string, Set<string>>();
  for (const holding of [...valuation.priced, ...valuation.atCostNoPrice]) {
    if (!holding.costCurrency) continue;
    let costs = costCurrenciesByCommodity.get(holding.currency);
    if (!costs) {
      costs = new Set();
      costCurrenciesByCommodity.set(holding.currency, costs);
    }
    costs.add(holding.costCurrency);
  }
  // A priced or at-cost holding is a lot the total converted at its cost; only
  // one left out of the total can be money in another currency.
  const holdingLabel = (holding: Holding, kind: Entry["kind"]): string => {
    const base = formatHolding(holding, false, kind !== "notInTotal");
    return holding.costCurrency &&
      (costCurrenciesByCommodity.get(holding.currency)?.size ?? 0) > 1
      ? `${base} {${holding.costCurrency}}`
      : base;
  };
  // Persian joins with "، ": a middle dot beside the date's digits read as its
  // zero `۰` (w23-routine/390).
  const separator = partSeparator(locale);
  const entries: Entry[] = [
    ...[...stale, ...fresh].map((holding) => ({
      kind: "priced" as const,
      holding,
      detail: holding.managed
        ? `${t("valuationLivePrice")}${separator}${formatLedgerDateShort(holding.priceDate, locale)}`
        : t("valuationPriceDate", {
            date: formatLedgerDateShort(holding.priceDate, locale),
          }),
      stale: holding.stale,
    })),
    ...valuation.atCostNoPrice.map((holding) => ({
      kind: "atCost" as const,
      holding,
      detail: `${t("valuationNoPrice")}${separator}${t("valuationAtCostTag")}`,
      stale: false,
    })),
    ...valuation.notInTotal.map((holding) => ({
      kind: "notInTotal" as const,
      holding,
      detail: t("valuationNotInTotalTag"),
      stale: false,
    })),
  ];

  const openCommodities = () => {
    void WebBrowser.openBrowserAsync(
      withAppMarker(
        buildLedgerUrl(
          { kind: "commodities", ledgerFullName: ledgerId },
          getServerUrl(),
        ),
      ),
    );
  };

  return (
    <Modal
      visible
      transparent
      animationType={reduceMotion ? "none" : "slide"}
      onRequestClose={onClose}
    >
      <View style={styles.overlay}>
        {/* The backdrop is a touch target beside the sheet, not around it:
            as an accessible parent it grouped the whole sheet into one
            full-screen "Done", and as a touch responder around the sheet it
            kept the holdings from scrolling. The header's Done and the
            escape gesture close the sheet for assistive tech. */}
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={onClose}
          accessible={false}
        />
        <View
          style={[styles.sheet, { paddingBottom: insets.bottom }]}
          accessibilityViewIsModal
          onAccessibilityEscape={onClose}
        >
          <View style={styles.header}>
            <Text
              key={`title-${fontScale}`}
              style={styles.title}
              accessibilityRole="header"
            >
              {t("valuationDetailsTitle")}
            </Text>
            <Pressable
              onPress={onClose}
              hitSlop={8}
              style={styles.closeAction}
              accessibilityRole="button"
              accessibilityLabel={t("done")}
            >
              <Text
                key={`close-${fontScale}`}
                style={styles.close}
                maxFontSizeMultiplier={headerActionMaxFontSizeMultiplier}
              >
                {t("done")}
              </Text>
            </Pressable>
          </View>
          <ScrollView>
            {entries.map(({ kind, holding, detail, stale: behind }) => {
              const label = holdingLabel(holding, kind);
              const rowKey = `${kind}-${holding.currency}-${holding.costCurrency ?? ""}`;
              return (
                <View
                  key={rowKey}
                  style={[styles.row, stacked && styles.rowStacked]}
                  accessible
                  accessibilityLabel={[
                    label,
                    detail,
                    behind ? t("valuationNotUpdated") : null,
                  ]
                    .filter(Boolean)
                    .join(", ")}
                >
                  <Text
                    key={`holding-${rowKey}-${fontScale}`}
                    style={[styles.holding, stacked && styles.holdingStacked]}
                  >
                    {label}
                  </Text>
                  <View
                    style={[styles.detail, stacked && styles.detailStacked]}
                  >
                    <Text
                      key={`date-${rowKey}-${fontScale}`}
                      style={[styles.date, stacked && styles.dateStacked]}
                    >
                      {detail}
                    </Text>
                    {behind && (
                      <View style={styles.stale}>
                        <Ionicons
                          name="warning-outline"
                          size={14}
                          color={theme.warning}
                        />
                        <Text
                          key={`stale-${rowKey}-${fontScale}`}
                          style={styles.staleText}
                        >
                          {t("valuationNotUpdated")}
                        </Text>
                      </View>
                    )}
                  </View>
                </View>
              );
            })}
          </ScrollView>
          {/* A guest reads a public example: signing in does not let them update
              its prices, so a "Sign In" here read as a way to (w21/633). */}
          {!guest && canWrite && (
            <View style={styles.footer}>
              <Button type="outline" onPress={openCommodities}>
                {t("updatePricesOnWeb")}
              </Button>
            </View>
          )}
        </View>
      </View>
    </Modal>
  );
}
