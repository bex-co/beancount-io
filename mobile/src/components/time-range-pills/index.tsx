import { useCallback, useEffect, useRef, useState } from "react";
import {
  I18nManager,
  LayoutChangeEvent,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  useWindowDimensions,
} from "react-native";
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { ColorTheme } from "@/types/theme-props";
import { haptics } from "@/common/haptics";
import { useSettleResync } from "@/common/hooks/use-settle-resync";
import {
  durations,
  fontSizes,
  fontWeights,
  gutter,
  space,
} from "@/common/theme";
import { easeStandard } from "@/common/theme/motion-easing";
import { iconActionSize } from "@/common/theme/spacing";
import { useThemeStyle } from "@/common/hooks/use-theme-style";
import { tabRevealScrollX } from "@/components/segmented-pages/tab-strip-overflow";
import { selectedPillRevealOffset } from "./reveal-offset";
import {
  PILL_MARGIN,
  PILL_PADDING_H,
  pillPaddingWithCue,
  pillRevealGutter,
} from "./row-cue";

/**
 * A pill's key. `null` is a legal key so a row can carry an "All" sentinel
 * alongside its real options — the account picker's chips are exactly that,
 * and forking a second pill implementation for one nullable key would have
 * been the wrong trade.
 */
export type PillKey = string | null;

type PillOption<T extends PillKey> = {
  key: T;
  label: string;
  /** What VoiceOver says, when the short label is an abbreviation. */
  spoken?: string;
};

type TimeRangePillsProps<T extends PillKey> = {
  value: T;
  options: PillOption<T>[];
  onChange: (key: T) => void;
  /**
   * Lay the row out as a left-aligned, gutter-inset filter strip. Off by
   * default: a time-range row is a fixed set of short labels that stays
   * centred while it fits, while a row built from ledger data (the account
   * picker's roots) has no bound on its width. Either way the row scrolls
   * once its pills outgrow the viewport — enlarged text and long localized
   * labels overflow even a fixed set.
   */
  scrollable?: boolean;
  /**
   * Fire a selection tick on change. On by default, because a time-range pill
   * changes a chart *in place* — the tick is the only confirmation the tap
   * registered before the animation starts. The account picker turns it off:
   * its chips filter a list that visibly re-renders underneath, and the picker
   * is a rapid browse surface where a tick per tap becomes noise.
   */
  haptics?: boolean;
  /**
   * The row is the last thing in a `DashboardCard`, so the band under the
   * pills that takes their taps can lie over the card's bottom padding instead
   * of adding to the card's height. Leave it off wherever anything is laid out
   * after the row: a later sibling is drawn over the band and takes its taps
   * (w23-routine/418).
   */
  endsCard?: boolean;
};

type PillLayout = { x: number; y: number; width: number; height: number };

/**
 * `null` cannot index a layout record, and no real key can collide with a
 * string containing a NUL.
 */
const NULL_KEY = "\u0000null";
const layoutKey = (key: PillKey): string => key ?? NULL_KEY;

const PILL_PADDING_V = 6;

/**
 * Pill box metrics, exported so a loading skeleton can mirror the row instead
 * of restating its numbers and drifting apart from it. `PILL_HEIGHT` assumes
 * the label's default line box for `fontSizes.sm`.
 */
export const PILL_GAP = PILL_MARGIN * 2;
export const PILL_RADIUS = 14;
export const PILL_HEIGHT = PILL_PADDING_V * 2 + 16;
/**
 * The pill is drawn 28 pt tall; a tap a little above or below missed it. Slop
 * brings the target to 44 pt without changing how the row looks (w21/998).
 * The strip is a ScrollView, which takes no touch outside its own bounds, so
 * the row carries the same band as padding above and below the pills: without
 * it a tap just below a pill did nothing (w23-routine/418).
 */
export const PILL_SLOP_V = (iconActionSize - PILL_HEIGHT) / 2;
const PILL_HIT_SLOP = { top: PILL_SLOP_V, bottom: PILL_SLOP_V };
/** The padding at each end of a scrolling row, and of a fitting one. */
const SCROLL_ROW_INSET = gutter;
const FIT_ROW_INSET = space.sm;

const getStyles = (theme: ColorTheme) =>
  StyleSheet.create({
    row: {
      flexDirection: "row",
      justifyContent: "center",
      alignItems: "center",
      paddingVertical: PILL_SLOP_V,
    },
    // A scrolling row is left-aligned and gutter-inset instead of centred:
    // centring content wider than the viewport just clips both ends.
    scrollRow: {
      justifyContent: "flex-start",
      paddingHorizontal: SCROLL_ROW_INSET,
    },
    // Fills the viewport so a row that fits stays centred; once the pills
    // outgrow it the container takes their width and the ends scroll into
    // reach instead of being centred off both edges.
    fitRow: {
      flexGrow: 1,
      paddingHorizontal: FIT_ROW_INSET,
    },
    // A horizontal ScrollView defaults to grow+shrink, so an overflowing
    // column would squeeze this band until it clipped its own pills. The
    // surrounding content owns the free space instead.
    scrollView: {
      flexGrow: 0,
      flexShrink: 0,
    },
    // Gives the band under the pills back to the card's bottom padding, so the
    // card is laid out exactly as before the band.
    endsCard: {
      marginBottom: -PILL_SLOP_V,
    },
    // Pill internals are a self-contained segmented control; these compact
    // metrics are intentional and not part of the shared spacing scale.
    pill: {
      paddingVertical: PILL_PADDING_V,
      borderRadius: PILL_RADIUS,
      marginHorizontal: PILL_MARGIN,
    },
    // The selected pill's fill is the sliding indicator below, not a style on
    // the pill itself — otherwise the fill would teleport while the indicator
    // travelled.
    //
    // `left: 0` is load-bearing, and deliberately physical rather than
    // `start: 0`: `onLayout` reports x from the container's left edge and
    // `translateX` is unmirrored, in right-to-left layout as in left-to-right,
    // so the origin has to be the same edge the measurement came from.
    //
    // Without a horizontal inset Yoga falls back to
    // the static position, which in this `justifyContent: "center"` row is the
    // row's centre — the measured `translateX` would then be added to a centred
    // origin and park the fill off the right end of the pills.
    indicator: {
      position: "absolute",
      left: 0,
      borderRadius: PILL_RADIUS,
      backgroundColor: theme.primary,
    },
    label: {
      fontSize: fontSizes.sm,
      fontWeight: fontWeights.medium,
      color: theme.black80,
    },
    labelActive: {
      color: theme.white,
    },
  });

/**
 * Robinhood-style row of pills (a small segmented control). Generic over the
 * option key so it can drive any chart's range selection — and, with
 * `scrollable`, any data-driven filter row.
 *
 * The selected pill is marked by a single indicator that slides between
 * positions rather than a background that switches pills instantly. Positions
 * are measured with `onLayout` instead of assumed: the labels are localized and
 * "YTD"/"ALL" are different widths in different locales, so an even-split
 * calculation would drift off the pills in most of the app's 13 languages.
 */
export function TimeRangePills<T extends PillKey>({
  value,
  options,
  onChange,
  scrollable = false,
  haptics: hapticsEnabled = true,
  endsCard = false,
}: TimeRangePillsProps<T>): JSX.Element {
  const styles = useThemeStyle(getStyles);
  // Keyed on the live scale so a text-size change while the app is open
  // remeasures the labels; the pills' onLayout then re-places the indicator.
  const { fontScale } = useWindowDimensions();

  const layouts = useRef<Record<string, PillLayout>>({});
  // False until the indicator has been placed at least once, so the first
  // placement snaps into position instead of sliding in from the left edge.
  const placedRef = useRef(false);
  const scrollRef = useRef<ScrollView>(null);
  const viewportRef = useRef(0);
  const contentWidthRef = useRef(0);
  const labelWidths = useRef<Record<string, number>>({});
  const revealedRef = useRef(false);
  const offsetRef = useRef(0);
  // Distance from the leading (physical right) edge in RTL. Both iOS Fabric
  // and Android anchor RTL horizontal ScrollViews to the right edge — starting
  // at 0 from the right (`contentOffset.x = maxOffset`) and keeping that
  // right-edge distance when content widens without firing `onScroll`.
  const rtlOffsetFromRightRef = useRef(0);

  const x = useSharedValue(0);
  const width = useSharedValue(0);
  const y = useSharedValue(0);
  const height = useSharedValue(0);
  // The white active label is legible only over the fill, so it waits for the
  // indicator's first placement instead of following `value` on its own.
  const [indicatorPlaced, setIndicatorPlaced] = useState(false);
  const [padding, setPadding] = useState(PILL_PADDING_H);
  // Bumped to send the indicator's resting style again, so a JS stall cannot
  // leave the fill under the old pill (w23-routine/436).
  const { resync, onSettled } = useSettleResync();

  const moveTo = useCallback(
    (key: T, animate: boolean) => {
      const layout = layouts.current[layoutKey(key)];
      if (!layout) {
        return;
      }
      // Vertical metrics never differ between pills, so they are set outright.
      y.value = layout.y;
      height.value = layout.height;
      setIndicatorPlaced(true);

      if (!animate) {
        x.value = layout.x;
        width.value = layout.width;
        placedRef.current = true;
        onSettled();
        return;
      }
      const config = { duration: durations.fast, easing: easeStandard };
      // Both run the same timing from the same frame, so they rest together.
      x.value = withTiming(layout.x, config, (finished) => {
        if (finished) {
          runOnJS(onSettled)();
        }
      });
      width.value = withTiming(layout.width, config);
    },
    [x, y, width, height, onSettled],
  );

  // Covers a selection driven from outside (a parent resetting the range), and
  // the first placement once the active pill has been measured.
  useEffect(() => {
    moveTo(value, placedRef.current);
  }, [value, moveTo]);

  const currentScrollOffset = useCallback(() => {
    if (!I18nManager.isRTL) {
      return offsetRef.current;
    }
    const maxOffset = Math.max(
      0,
      contentWidthRef.current - viewportRef.current,
    );
    return Math.max(0, maxOffset - rtlOffsetFromRightRef.current);
  }, []);

  const rowInset = scrollable ? SCROLL_ROW_INSET : FIT_ROW_INSET;
  const labelSize = fontSizes.sm * fontScale;
  const revealGutterRef = useRef(0);
  revealGutterRef.current = pillRevealGutter(padding, labelSize);

  // Called from every layout handler that can change the answer; it waits for
  // the viewport and all the labels. Measured on the labels, which the padding
  // does not change, so the answer cannot chase itself.
  const fitPadding = () => {
    const labels = options
      .map((option) => labelWidths.current[layoutKey(option.key)])
      .filter((width) => width !== undefined);
    if (viewportRef.current <= 0 || labels.length < options.length) {
      return;
    }
    setPadding(
      pillPaddingWithCue({
        labels,
        viewport: viewportRef.current,
        inset: rowInset,
        fontSize: labelSize,
      }),
    );
  };

  // Where to scroll so a pill shows whole, from where the row is, or `null`
  // when it does. The same reveal as Home's chart tabs: past the first and last
  // pills lies only the row's padding, so bringing either in goes on to the
  // end. A gutter short left the first chip 3 pt into its inset (w23-routine/426).
  const pillScrollTarget = useCallback(
    (layout: PillLayout, viewport: number) =>
      tabRevealScrollX({
        tabX: layout.x,
        tabWidth: layout.width,
        viewportWidth: viewport,
        offset: currentScrollOffset(),
        contentWidth:
          contentWidthRef.current > 0 ? contentWidthRef.current : undefined,
        gutter: revealGutterRef.current,
        insetLeft: rowInset,
        insetRight: rowInset,
      }),
    [currentScrollOffset, rowInset],
  );

  const scrollToOffset = useCallback((target: number, animated: boolean) => {
    if (!scrollRef.current) {
      return;
    }
    scrollRef.current.scrollTo({ x: target, animated });
    offsetRef.current = target;
    if (I18nManager.isRTL) {
      const maxOffset = Math.max(
        0,
        contentWidthRef.current - viewportRef.current,
      );
      rtlOffsetFromRightRef.current = Math.max(
        0,
        Math.min(maxOffset, maxOffset - target),
      );
    }
  }, []);

  /**
   * In an overflowing row the selection can start past the far edge — the
   * indicator lands correctly on content nobody can see. Bring it into view
   * once, on first paint.
   *
   * Called from all layout handlers because their order is not guaranteed; it
   * no-ops until it has the pill's box, the viewport width, and (in RTL, where
   * resting offset is `contentWidth - viewport`) the content width, so
   * whichever arrives last does the work. Scrolling an already-visible pill to
   * the edge would be a visible jolt on open, so the overflow check is what
   * gates it, not the mere fact of being scrollable.
   */
  const revealSelected = useCallback(() => {
    const layout = layouts.current[layoutKey(value)];
    const viewport = viewportRef.current;
    if (
      revealedRef.current ||
      !layout ||
      viewport <= 0 ||
      (I18nManager.isRTL && contentWidthRef.current <= 0)
    ) {
      return;
    }
    revealedRef.current = true;
    const target = I18nManager.isRTL
      ? pillScrollTarget(layout, viewport)
      : selectedPillRevealOffset(layout, viewport);
    if (target !== null) {
      scrollToOffset(target, false);
    }
  }, [value, pillScrollTarget, scrollToOffset]);

  // Brings a pill cut off at either edge whole into view, from where the row
  // has been scrolled to: a tapped chip, a range set from outside, or the
  // active pill re-laid out after a live text-size, locale, or viewport resize
  // (w21/891, w23-routine/246, w23-routine/296).
  const revealPill = useCallback(
    (key: T, animated = true) => {
      const layout = layouts.current[layoutKey(key)];
      const viewport = viewportRef.current;
      if (
        !layout ||
        viewport <= 0 ||
        (I18nManager.isRTL && contentWidthRef.current <= 0)
      ) {
        return;
      }
      const target = pillScrollTarget(layout, viewport);
      if (target !== null) {
        scrollToOffset(target, animated);
      }
    },
    [pillScrollTarget, scrollToOffset],
  );

  useEffect(() => {
    if (revealedRef.current) revealPill(value);
  }, [value, revealPill]);

  const handleLayout = (key: T) => (event: LayoutChangeEvent) => {
    layouts.current[layoutKey(key)] = event.nativeEvent.layout;
    if (key === value) {
      // The labels jump to their new places, so the fill does too: sliding, it
      // trailed its label as Reports opened with a changed padding.
      moveTo(key, false);
      if (revealedRef.current) {
        revealPill(key, false);
      } else {
        revealSelected();
      }
    }
  };

  const indicatorStyle = useAnimatedStyle(() => {
    // Read so that bumping it sends the same style again. The transform is
    // what makes Reanimated send it (use-settle-resync.ts).
    resync.value;
    return {
      // Hidden until measured, so no zero-width pill flashes at the origin;
      // shown whenever it has a size, so no flag can leave a placed fill
      // invisible.
      opacity: width.value > 0 ? 1 : 0,
      width: width.value,
      height: height.value,
      top: y.value,
      transform: [{ translateX: x.value }],
    };
  });

  const content = (
    <>
      {/* First child so it paints behind the labels. */}
      <Animated.View
        style={[styles.indicator, indicatorStyle]}
        pointerEvents="none"
      />
      {options.map((option) => {
        const active = option.key === value;
        return (
          <TouchableOpacity
            key={layoutKey(option.key)}
            style={[styles.pill, { paddingHorizontal: padding }]}
            hitSlop={PILL_HIT_SLOP}
            onLayout={handleLayout(option.key)}
            onPress={() => {
              if (!active) {
                if (hapticsEnabled) {
                  haptics.selection();
                }
                // Move on press rather than waiting for `value` to come back
                // down: the indicator should already be travelling by the time
                // the parent re-renders.
                moveTo(option.key, true);
                revealPill(option.key);
              }
              onChange(option.key);
            }}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
            accessibilityLabel={option.spoken ?? option.label}
          >
            <Text
              key={fontScale}
              onLayout={(event) => {
                labelWidths.current[layoutKey(option.key)] =
                  event.nativeEvent.layout.width;
                fitPadding();
              }}
              style={[
                styles.label,
                active && indicatorPlaced && styles.labelActive,
              ]}
            >
              {option.label}
            </Text>
          </TouchableOpacity>
        );
      })}
    </>
  );

  return (
    <ScrollView
      ref={scrollRef}
      horizontal
      showsHorizontalScrollIndicator={false}
      // A row that fits should not rubber-band under a stray drag.
      alwaysBounceHorizontal={scrollable}
      keyboardShouldPersistTaps="handled"
      style={[styles.scrollView, endsCard && styles.endsCard]}
      onLayout={(event) => {
        const nextWidth = event.nativeEvent.layout.width;
        const resized =
          viewportRef.current > 0 && nextWidth !== viewportRef.current;
        viewportRef.current = nextWidth;
        fitPadding();
        if (I18nManager.isRTL && contentWidthRef.current > 0) {
          const maxOffset = Math.max(0, contentWidthRef.current - nextWidth);
          rtlOffsetFromRightRef.current = Math.min(
            rtlOffsetFromRightRef.current,
            maxOffset,
          );
        }
        if (revealedRef.current) {
          if (resized) revealPill(value, false);
        } else {
          revealSelected();
        }
      }}
      onContentSizeChange={(nextContentWidth) => {
        const resized =
          contentWidthRef.current > 0 &&
          nextContentWidth !== contentWidthRef.current;
        contentWidthRef.current = nextContentWidth;
        fitPadding();
        if (I18nManager.isRTL) {
          const maxOffset = Math.max(0, nextContentWidth - viewportRef.current);
          rtlOffsetFromRightRef.current = Math.min(
            rtlOffsetFromRightRef.current,
            maxOffset,
          );
        }
        if (revealedRef.current) {
          if (resized) revealPill(value, false);
        } else {
          revealSelected();
        }
      }}
      onScroll={(event) => {
        offsetRef.current = event.nativeEvent.contentOffset.x;
        if (I18nManager.isRTL) {
          const contentWidth =
            event.nativeEvent.contentSize?.width ?? contentWidthRef.current;
          const viewport =
            event.nativeEvent.layoutMeasurement?.width ?? viewportRef.current;
          const maxOffset = Math.max(0, contentWidth - viewport);
          rtlOffsetFromRightRef.current = Math.max(
            0,
            Math.min(maxOffset, maxOffset - offsetRef.current),
          );
        }
      }}
      scrollEventThrottle={16}
      // The indicator is `position: absolute` against this content view, so
      // the `onLayout` x it reads and the origin it paints from are the same
      // box — the invariant the non-scrolling row relies on too.
      contentContainerStyle={[
        styles.row,
        scrollable ? styles.scrollRow : styles.fitRow,
      ]}
    >
      {content}
    </ScrollView>
  );
}
