import { ReactNode, useCallback, useRef, useState } from "react";
import {
  I18nManager,
  NativeSyntheticEvent,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from "react-native";
import { tabRole } from "@/common/accessibility";
import { GestureDetector } from "react-native-gesture-handler";
import PagerView from "react-native-pager-view";
import { useHorizontalSwipeOwnerGesture } from "@/common/horizontal-swipe-owner";
import { fontSizes, fontWeights, useTheme } from "@/common/theme";
import { iconActionSize } from "@/common/theme/spacing";
import {
  STRIP_FADE_WIDTH,
  STRIP_INSET,
  STRIP_INSET_BESIDE_TRAILING,
  TAB_GAP,
  TAB_PADDING_H,
  effectiveStripOffset,
  restingTabRoom,
  tabPaddingWithCue,
  tabRevealGutter,
  tabRevealScrollX,
  tabStripHasMoreAfter,
  tabStripWidth,
  trailingNeedsOwnRow,
} from "./tab-strip-overflow";
import { ColorTheme } from "@/types/theme-props";
import { useThemeStyle } from "@/common/hooks/use-theme-style";
import { useReduceMotion } from "@/common/hooks/use-reduce-motion";

/** Opacity steps of the trailing fade, from the labels out to the edge. */
const FADE_STEPS = [0.2, 0.45, 0.7, 0.95];
/** Width of the selected tab's edge. */
const TAB_BORDER = 1;
/**
 * A tab is drawn about 31 pt tall at the default text size: 6 pt of padding
 * and edge above and below its 16 pt label's 19 pt line. A tap a little above
 * or below one missed it (w23-routine/417).
 */
const TAB_HEIGHT = 6 * 2 + 19;
/**
 * What each tab takes above and below its drawing, for a 44 pt target. The
 * strip is a ScrollView, which takes no touch outside its own bounds, so the
 * strip carries the same band as padding and gives it back as negative margin:
 * the row is laid out exactly as before. A whole point, or the tabs move by a
 * pixel.
 */
const TAB_SLOP_V = Math.ceil((iconActionSize - TAB_HEIGHT) / 2);
const TAB_HIT_SLOP = { top: TAB_SLOP_V, bottom: TAB_SLOP_V };
const SELECTED_LABEL_WEIGHT = fontWeights.medium;

interface PageSelectedEvent {
  position: number;
}

const getStyles = (theme: ColorTheme) =>
  StyleSheet.create({
    // Tabs + optional trailing (e.g. "See all") share one row so the door sits
    // with the labels instead of on an empty header above them.
    headerRow: {
      flexDirection: "row",
      alignItems: "center",
      marginBottom: 12,
    },
    // Enlarged or long translated text: the action takes its own row above
    // the tabs rather than squeezing them to a sliver.
    headerRowStacked: {
      flexDirection: "column-reverse",
      alignItems: "stretch",
    },
    // The tab strip scrolls horizontally: at 16px three labels can outrun the
    // screen in longer locales (de: "Net Worth" + "Vermögen" +
    // "Verbindlichkeiten"), and truncating a tab name reads worse than a nudge.
    // No `flex: 1`: its zero basis is the strip's height once the action has
    // its own row, and the next layout pass (the status line's) squeezed the
    // labels out of the tabs (w23-routine/465).
    tabsScroll: {
      marginVertical: -TAB_SLOP_V,
    },
    tabsWrap: {
      flex: 1,
    },
    tabsWrapStacked: {
      flex: 0,
    },
    // A few solid steps rather than a gradient (no gradient dependency): enough
    // to read as "the row continues" at the trailing edge.
    tabsFade: {
      position: "absolute",
      top: 0,
      bottom: 0,
      end: 0,
      width: STRIP_FADE_WIDTH,
      flexDirection: "row",
    },
    tabsFadeStep: {
      flex: 1,
    },
    tabsContent: {
      alignItems: "center",
      paddingVertical: TAB_SLOP_V,
      paddingStart: STRIP_INSET,
      // Trailing owns the end inset when present; keep 16 when it is not.
      paddingEnd: STRIP_INSET,
    },
    tabsContentWithTrailing: {
      paddingEnd: STRIP_INSET_BESIDE_TRAILING,
    },
    trailing: {
      flexShrink: 0,
      justifyContent: "center",
      paddingEnd: 16,
      paddingStart: 4,
    },
    trailingStacked: {
      alignSelf: "flex-end",
      marginBottom: 8,
    },
    // Every tab carries the border, transparent until selected, so selecting
    // one moves nothing; the padding gives back its width.
    tab: {
      paddingVertical: 6 - TAB_BORDER,
      borderRadius: 16,
      borderWidth: TAB_BORDER,
      borderColor: "transparent",
      marginEnd: TAB_GAP,
    },
    // Marked as a selected drawer row is: a `black20` fill sat at 1.08:1 on the
    // card's `controlFill` in light and 2.07:1 in dark, so the selected tab was
    // all but invisible. The green edge is 4.70:1 and 6.60:1 (w21/701).
    tabActive: {
      backgroundColor: theme.controlSelected,
      borderColor: theme.primary,
    },
    label: {
      fontSize: fontSizes.lg,
      fontWeight: fontWeights.regular,
      color: theme.black80,
    },
    labelActive: {
      fontWeight: SELECTED_LABEL_WEIGHT,
      color: theme.text01,
    },
    // An unseen copy of the label in its selected weight sizes every tab, so
    // selecting one widens nothing. The label grew after the reveal had
    // scrolled the strip, and left the last tab short of the end, under the
    // fade (w23-routine/426).
    labelSizer: {
      fontWeight: SELECTED_LABEL_WEIGHT,
      opacity: 0,
    },
    labelShown: {
      position: "absolute",
      top: 0,
      bottom: 0,
      start: 0,
      end: 0,
      textAlign: "center",
    },
    pager: {
      width: "100%",
    },
  });

type SegmentedPagesProps = {
  /** Tab labels, one per page (same length and order as `pages`). */
  tabs: string[];
  /** The pages to render, one per tab. */
  pages: ReactNode[];
  /** Fixed height for the pager (PagerView needs a bounded height). */
  height: number;
  initialIndex?: number;
  onPageChange?: (index: number) => void;
  /**
   * Optional control pinned to the trailing edge of the tab row (Home's
   * account-charts "See all"). Stays visible while the tabs scroll.
   */
  trailing?: ReactNode;
  /**
   * Rendered between the tab row and the pager, outside both, for the page
   * that is showing. Home's status line lives here because a press on it
   * inside a chart page never fired, while the chart's scrub still did.
   */
  header?: (activeIndex: number) => ReactNode;
};

type StripMetrics = {
  contentWidth: number;
  viewportWidth: number;
  offset: number;
  /**
   * Distance from the leading (physical right) edge in RTL. Both iOS Fabric
   * and Android anchor RTL horizontal ScrollViews to the right edge — starting
   * at 0 from the right (`contentOffset.x = maxOffset`) and keeping that
   * right-edge distance when content widens without firing `onScroll`.
   */
  rtlOffsetFromRight: number;
};

type TabLayout = {
  x: number;
  width: number;
  fontScale: number;
  label: string;
};

const INITIAL_STRIP: StripMetrics = {
  contentWidth: 0,
  viewportWidth: 0,
  offset: 0,
  rtlOffsetFromRight: 0,
};

/**
 * Pages switched by a segmented tab strip at the top — tap only, no swiping.
 * Horizontal gestures are left entirely to the page content (the net-worth
 * chart's scrub), which is why the dashboard card uses this over a swipeable
 * carousel.
 */
export function SegmentedPages({
  tabs,
  pages,
  height,
  initialIndex = 0,
  onPageChange,
  trailing,
  header,
}: SegmentedPagesProps): JSX.Element {
  const styles = useThemeStyle(getStyles);
  const theme = useTheme().colorTheme;
  const swipeOwner = useHorizontalSwipeOwnerGesture();
  const [strip, setStrip] = useState<StripMetrics>(INITIAL_STRIP);
  const stripRef = useRef<StripMetrics>(INITIAL_STRIP);
  // Keys the labels so a live text-size change remeasures them, and with them
  // the widths that decide whether the trailing action needs its own row.
  const { fontScale } = useWindowDimensions();
  const fontScaleRef = useRef(fontScale);
  fontScaleRef.current = fontScale;
  const tabsListRef = useRef(tabs);
  tabsListRef.current = tabs;
  const [rowWidth, setRowWidth] = useState(0);
  const [trailingWidth, setTrailingWidth] = useState(0);
  // Measured on the labels, which the padding does not change, so neither the
  // padding nor the action's row can chase its own answer.
  const [labelWidths, setLabelWidths] = useState<Record<number, number>>({});
  // Where each tab sits in the strip, to bring a tapped or resized one into view.
  const tabLayoutsRef = useRef<Record<number, TabLayout>>({});
  const tabsRef = useRef<ScrollView>(null);
  const labels = tabs
    .map((_, index) => labelWidths[index])
    .filter((width) => width !== undefined);
  const labelsMeasured = labels.length === tabs.length;
  const stacked =
    trailing != null &&
    labelsMeasured &&
    trailingNeedsOwnRow({
      rowWidth,
      trailingWidth,
      tabsContentWidth: tabStripWidth(labels, STRIP_INSET_BESIDE_TRAILING),
      widestTabWidth: Math.max(...labels) + 2 * TAB_PADDING_H,
    });
  const besideTrailing = trailing != null && !stacked;
  const besideTrailingRef = useRef(besideTrailing);
  besideTrailingRef.current = besideTrailing;
  // The strip's padding on each physical side, for a reveal of the first or
  // last tab to go on to the end. The leading inset is on the right in RTL.
  const endInset = besideTrailing ? STRIP_INSET_BESIDE_TRAILING : STRIP_INSET;
  // From the row and the action rather than the strip's own viewport, which is
  // still the narrow one while the action moves to its own row.
  const padding =
    labelsMeasured && rowWidth > 0 && (trailing == null || trailingWidth > 0)
      ? tabPaddingWithCue({
          labels,
          viewportWidth: besideTrailing ? rowWidth - trailingWidth : rowWidth,
          endInset,
          fontSize: fontSizes.lg * fontScale,
        })
      : TAB_PADDING_H;
  const paddingRef = useRef(padding);
  paddingRef.current = padding;
  const stripInsetsRef = useRef({ left: 0, right: 0 });
  stripInsetsRef.current = I18nManager.isRTL
    ? { left: endInset, right: STRIP_INSET }
    : { left: STRIP_INSET, right: endInset };
  const pagerRef = useRef<PagerView>(null);
  const [activeIndex, setActiveIndex] = useState(initialIndex);
  const activeIndexRef = useRef(activeIndex);
  activeIndexRef.current = activeIndex;
  // A tab press is motion the app starts, so Reduce Motion lands the page and
  // the strip in place. iOS pager-view animates `setPage` with SwiftUI's
  // `withAnimation`, which ignores the setting (w23-routine/415).
  const reduceMotion = useReduceMotion();

  const scrollToOffset = useCallback((target: number, animated: boolean) => {
    const scroll = tabsRef.current;
    if (!scroll) return;
    scroll.scrollTo({ x: target, animated });
    const prev = stripRef.current;
    const maxOffset =
      prev.viewportWidth > 0
        ? Math.max(0, prev.contentWidth - prev.viewportWidth)
        : 0;
    const rtlOffsetFromRight = I18nManager.isRTL
      ? Math.max(0, Math.min(maxOffset, maxOffset - target))
      : prev.rtlOffsetFromRight;
    stripRef.current = {
      ...prev,
      offset: target,
      rtlOffsetFromRight,
    };
    setStrip((current) =>
      Math.abs(current.offset - target) < 1 &&
      Math.abs(current.rtlOffsetFromRight - rtlOffsetFromRight) < 1
        ? current
        : { ...current, offset: target, rtlOffsetFromRight },
    );
  }, []);

  // Brings a tab cut off at either edge whole into view, from where the strip
  // is currently scrolled — covering taps and live fontScale/layout resizes in
  // both LTR and RTL (w21/886, w23-routine/297).
  const revealTab = useCallback(
    (index: number, animated: boolean) => {
      const layout = tabLayoutsRef.current[index];
      const { contentWidth, viewportWidth, offset, rtlOffsetFromRight } =
        stripRef.current;
      if (
        !layout ||
        layout.fontScale !== fontScaleRef.current ||
        layout.label !== tabsListRef.current[index] ||
        viewportWidth <= 0 ||
        (I18nManager.isRTL && contentWidth <= 0)
      ) {
        return;
      }
      // The strip is laid out beside the trailing action before that action is
      // measured. A tab short of room there is about to get the full row, and
      // the strip's layout reveals it then: scrolling for the narrow viewport
      // first would only jolt the strip there and back (w23-routine/465).
      const usualWidth =
        layout.width + 2 * (TAB_PADDING_H - paddingRef.current);
      if (
        besideTrailingRef.current &&
        viewportWidth < restingTabRoom(usualWidth)
      ) {
        return;
      }
      const gutter = tabRevealGutter(paddingRef.current);
      const x = tabRevealScrollX({
        tabX: layout.x,
        tabWidth: layout.width,
        viewportWidth,
        offset: effectiveStripOffset({
          contentWidth,
          viewportWidth,
          offset,
          rtlOffsetFromRight,
          rtl: I18nManager.isRTL,
        }),
        contentWidth: contentWidth > 0 ? contentWidth : undefined,
        gutter,
        insetLeft: stripInsetsRef.current.left,
        insetRight: stripInsetsRef.current.right,
        // The next tab is on the left in RTL.
        clearLeft: I18nManager.isRTL ? gutter : 0,
        clearRight: I18nManager.isRTL ? 0 : gutter,
      });
      if (x !== null) {
        scrollToOffset(x, animated);
      }
    },
    [scrollToOffset],
  );

  const handlePageSelected = useCallback(
    (event: NativeSyntheticEvent<PageSelectedEvent>) => {
      const index = event.nativeEvent.position;
      const changed = index !== activeIndexRef.current;
      activeIndexRef.current = index;
      setActiveIndex(index);
      if (changed) {
        revealTab(index, !reduceMotion);
      }
      onPageChange?.(index);
    },
    [onPageChange, revealTab, reduceMotion],
  );

  // Highlight moves on touch (setPage's onPageSelected lands a frame later),
  // but onPageChange fires only from onPageSelected so a switch reports once.
  const handleTabPress = useCallback(
    (index: number) => {
      if (index === activeIndex) return;
      activeIndexRef.current = index;
      setActiveIndex(index);
      if (reduceMotion) {
        pagerRef.current?.setPageWithoutAnimation(index);
      } else {
        pagerRef.current?.setPage(index);
      }
      revealTab(index, !reduceMotion);
    },
    [activeIndex, revealTab, reduceMotion],
  );

  const stripOffset = effectiveStripOffset({
    ...strip,
    rtl: I18nManager.isRTL,
  });

  return (
    <View>
      {/* Owner marker: a horizontal drag across the tab strip scrolls it,
          never opens the ledger drawer's edge swipe. */}
      <View
        style={[styles.headerRow, stacked && styles.headerRowStacked]}
        onLayout={(event) => setRowWidth(event.nativeEvent.layout.width)}
      >
        <View style={[styles.tabsWrap, stacked && styles.tabsWrapStacked]}>
          <GestureDetector gesture={swipeOwner}>
            <ScrollView
              ref={tabsRef}
              horizontal
              showsHorizontalScrollIndicator={false}
              style={styles.tabsScroll}
              onLayout={(event) => {
                const viewportWidth = event.nativeEvent.layout.width;
                const prev = stripRef.current;
                const changed = viewportWidth !== prev.viewportWidth;
                const maxOffset =
                  viewportWidth > 0
                    ? Math.max(0, prev.contentWidth - viewportWidth)
                    : 0;
                const rtlOffsetFromRight =
                  I18nManager.isRTL && prev.contentWidth > 0
                    ? Math.min(prev.rtlOffsetFromRight, maxOffset)
                    : prev.rtlOffsetFromRight;
                const offset =
                  !I18nManager.isRTL && prev.contentWidth > 0
                    ? Math.min(prev.offset, maxOffset)
                    : prev.offset;
                stripRef.current = {
                  ...prev,
                  viewportWidth,
                  offset,
                  rtlOffsetFromRight,
                };
                setStrip((current) =>
                  current.viewportWidth === viewportWidth &&
                  current.offset === offset &&
                  current.rtlOffsetFromRight === rtlOffsetFromRight
                    ? current
                    : { ...current, viewportWidth, offset, rtlOffsetFromRight },
                );
                if (changed) {
                  revealTab(activeIndexRef.current, false);
                }
              }}
              onContentSizeChange={(contentWidth) => {
                const prev = stripRef.current;
                const changed = contentWidth !== prev.contentWidth;
                const maxOffset =
                  prev.viewportWidth > 0
                    ? Math.max(0, contentWidth - prev.viewportWidth)
                    : 0;
                const rtlOffsetFromRight = I18nManager.isRTL
                  ? Math.min(prev.rtlOffsetFromRight, maxOffset)
                  : prev.rtlOffsetFromRight;
                const offset =
                  !I18nManager.isRTL && prev.viewportWidth > 0
                    ? Math.min(prev.offset, maxOffset)
                    : prev.offset;
                stripRef.current = {
                  ...prev,
                  contentWidth,
                  offset,
                  rtlOffsetFromRight,
                };
                setStrip((current) =>
                  current.contentWidth === contentWidth &&
                  current.offset === offset &&
                  current.rtlOffsetFromRight === rtlOffsetFromRight
                    ? current
                    : { ...current, contentWidth, offset, rtlOffsetFromRight },
                );
                if (changed) {
                  revealTab(activeIndexRef.current, false);
                }
              }}
              onScroll={(event) => {
                const x = event.nativeEvent.contentOffset.x;
                const prev = stripRef.current;
                const contentWidth =
                  event.nativeEvent.contentSize?.width || prev.contentWidth;
                const viewportWidth =
                  event.nativeEvent.layoutMeasurement?.width ||
                  prev.viewportWidth;
                const maxOffset =
                  viewportWidth > 0
                    ? Math.max(0, contentWidth - viewportWidth)
                    : 0;
                const rtlOffsetFromRight = I18nManager.isRTL
                  ? Math.max(0, Math.min(maxOffset, maxOffset - x))
                  : prev.rtlOffsetFromRight;
                stripRef.current = {
                  ...prev,
                  offset: x,
                  rtlOffsetFromRight,
                };
                setStrip((current) =>
                  Math.abs(current.offset - x) < 1 &&
                  Math.abs(current.rtlOffsetFromRight - rtlOffsetFromRight) < 1
                    ? current
                    : { ...current, offset: x, rtlOffsetFromRight },
                );
              }}
              scrollEventThrottle={16}
              contentContainerStyle={[
                styles.tabsContent,
                besideTrailing && styles.tabsContentWithTrailing,
              ]}
              accessibilityRole="tablist"
            >
              {tabs.map((tab, index) => {
                const active = index === activeIndex;
                return (
                  <TouchableOpacity
                    key={tab}
                    style={[
                      styles.tab,
                      { paddingHorizontal: padding - TAB_BORDER },
                      active && styles.tabActive,
                    ]}
                    hitSlop={TAB_HIT_SLOP}
                    onPress={() => handleTabPress(index)}
                    onLayout={(event) => {
                      const { x, width } = event.nativeEvent.layout;
                      const prevLayout = tabLayoutsRef.current[index];
                      const changed =
                        !prevLayout ||
                        prevLayout.x !== x ||
                        prevLayout.width !== width ||
                        prevLayout.fontScale !== fontScale ||
                        prevLayout.label !== tab;
                      tabLayoutsRef.current[index] = {
                        x,
                        width,
                        fontScale,
                        label: tab,
                      };
                      if (changed && index === activeIndexRef.current) {
                        revealTab(index, false);
                      }
                    }}
                    accessibilityRole={tabRole}
                    accessibilityState={{ selected: active }}
                  >
                    <View>
                      <Text
                        key={`sizer-${fontScale}`}
                        onLayout={(event) => {
                          const { width } = event.nativeEvent.layout;
                          setLabelWidths((previous) =>
                            previous[index] === width
                              ? previous
                              : { ...previous, [index]: width },
                          );
                        }}
                        style={[styles.label, styles.labelSizer]}
                        numberOfLines={1}
                        accessibilityElementsHidden
                        importantForAccessibility="no-hide-descendants"
                      >
                        {tab}
                      </Text>
                      <Text
                        key={fontScale}
                        style={[
                          styles.label,
                          styles.labelShown,
                          active && styles.labelActive,
                        ]}
                        numberOfLines={1}
                      >
                        {tab}
                      </Text>
                    </View>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          </GestureDetector>
          {tabStripHasMoreAfter({
            contentWidth: strip.contentWidth,
            viewportWidth: strip.viewportWidth,
            offset: stripOffset,
            rtl: I18nManager.isRTL,
          }) ? (
            <View style={styles.tabsFade} pointerEvents="none">
              {FADE_STEPS.map((opacity) => (
                <View
                  key={opacity}
                  style={[
                    styles.tabsFadeStep,
                    { opacity, backgroundColor: theme.controlFill },
                  ]}
                />
              ))}
            </View>
          ) : null}
        </View>
        {trailing != null ? (
          <View
            style={[styles.trailing, stacked && styles.trailingStacked]}
            onLayout={(event) =>
              setTrailingWidth(event.nativeEvent.layout.width)
            }
          >
            {trailing}
          </View>
        ) : null}
      </View>
      {header?.(activeIndex)}
      <PagerView
        ref={pagerRef}
        style={[styles.pager, { height }]}
        initialPage={initialIndex}
        onPageSelected={handlePageSelected}
        scrollEnabled={false}
      >
        {pages.map((page, index) => (
          <View key={index} style={{ flex: 1 }}>
            {page}
          </View>
        ))}
      </PagerView>
    </View>
  );
}
