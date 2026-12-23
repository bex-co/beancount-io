import { ReactNode, useEffect, useRef } from "react";
import { useScrollToTop } from "expo-router";
import {
  RefreshControl,
  type RefreshControlProps,
  ScrollView,
  StyleProp,
  StyleSheet,
  ViewStyle,
} from "react-native";
import { useTheme, gutter } from "@/common/theme";
import { contentColumn } from "@/common/content-column";
import { refreshAppearance } from "./refresh-appearance";

const styles = StyleSheet.create({
  content: {
    // Side gutters keep cards off the screen edges — the app-wide inset.
    // Dashboard cards bring their own bottom margin, so spacing between them
    // stays uniform without extra spacers.
    ...contentColumn,
    paddingHorizontal: gutter,
    // Fill the frame even when the cards are short, so the whole area stays
    // inside the scrollable content and pull-to-refresh works everywhere.
    flexGrow: 1,
  },
});

/** The scroll content's box, for a skeleton drawn where nothing scrolls yet. */
export const dashboardContentStyle = styles.content;

type Props = {
  refreshing: boolean;
  onRefresh: () => void;
  /** The ledger shown: another one starts the scroll at the top again. */
  ledgerId?: string;
  /** Extra content-container styles (merged after the shared gutters). */
  contentContainerStyle?: StyleProp<ViewStyle>;
  children: ReactNode;
};

/**
 * Everything a list still decides. Appearance props are deliberately excluded:
 * a per-site override is how the app ended up with three conventions.
 */
type ThemedRefreshControlProps = Omit<
  RefreshControlProps,
  "tintColor" | "colors" | "progressBackgroundColor" | "titleColor"
>;

/** The dashboard refresh appearance, reusable by lists with their own scroll. */
export function ThemedRefreshControl(
  props: ThemedRefreshControlProps,
): JSX.Element {
  const { colorTheme, name } = useTheme();
  const themeName = name === "dark" ? "dark" : "light";

  return (
    <RefreshControl {...props} {...refreshAppearance(colorTheme, themeName)} />
  );
}

/**
 * Shared vertical scroll container for dashboard-style screens (Home, Reports):
 * consistent gutters, a dark-aware scroll indicator, and pull-to-refresh wired
 * to the screen's refresh state. Keeps the screens visually consistent and free
 * of duplicated ScrollView/RefreshControl boilerplate.
 */
export function DashboardScrollView({
  refreshing,
  onRefresh,
  ledgerId,
  contentContainerStyle,
  children,
}: Props): JSX.Element {
  const scrollRef = useRef<ScrollView>(null);
  useScrollToTop(scrollRef);

  // The tab stays mounted across a ledger switch, and the native offset stayed
  // with it, so another ledger opened scrolled down. Keying the view would
  // remount every card; only a switch scrolls, so a refresh or a lost
  // connection keeps the reader's place (w23-routine/434).
  const shownLedger = useRef(ledgerId);
  useEffect(() => {
    if (shownLedger.current === ledgerId) return;
    shownLedger.current = ledgerId;
    scrollRef.current?.scrollTo({ y: 0, animated: false });
  }, [ledgerId]);

  // The resolved theme, not `themeVar` — that holds the *setting*, which can be
  // "system", and comparing it to "dark" gave every system-theme user the light
  // indicator on a dark screen.
  const themeName = useTheme().name;

  return (
    <ScrollView
      ref={scrollRef}
      showsVerticalScrollIndicator={false}
      alwaysBounceVertical
      // Native iOS tabs float above content. UIKit uses this inset to let the
      // final card scroll completely above the bar instead of staying shaded.
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={[styles.content, contentContainerStyle]}
      indicatorStyle={themeName === "dark" ? "white" : "default"}
      refreshControl={
        <ThemedRefreshControl refreshing={refreshing} onRefresh={onRefresh} />
      }
    >
      {children}
    </ScrollView>
  );
}
