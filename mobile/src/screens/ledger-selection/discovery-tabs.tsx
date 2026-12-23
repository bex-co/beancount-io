import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  type NativeSyntheticEvent,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  type TextLayoutEventData,
  useWindowDimensions,
  View,
} from "react-native";
import { tabRole } from "@/common/accessibility";
import { useThemeStyle } from "@/common/hooks";
import { useReduceMotion } from "@/common/hooks/use-reduce-motion";
import { useTranslations } from "@/common/hooks/use-translations";
import { prefersStackedLayout, relaxLineHeights } from "@/common/theme";
import { ColorTheme } from "@/types/theme-props";
import type { DiscoveryTab } from "./discovery-store";

const tabs = ["yours", "starred", "explore"] as const;

const getStyles = (theme: ColorTheme) =>
  StyleSheet.create({
    row: { flexDirection: "row", paddingHorizontal: 16, gap: 8 },
    // A horizontal ScrollView grows and shrinks by default; the list below
    // owns the free height.
    strip: { flexGrow: 0, flexShrink: 0 },
    // Tabs that fit still fill the row. At these sizes a space between words is
    // about 8 pt wide, so the row's gap ran two labels into one phrase.
    stripContent: { flexGrow: 1, gap: 16 },
    tab: {
      minHeight: 48,
      alignItems: "center",
      justifyContent: "center",
      borderBottomWidth: 2,
      borderBottomColor: theme.white,
    },
    third: { flex: 1 },
    // As wide as its longest word, plus a share of what the row has left.
    widestWord: { flexGrow: 1, flexShrink: 0 },
    selected: { borderBottomColor: theme.primary },
    text: {
      color: theme.text01,
      fontSize: 15,
      lineHeight: 22,
      textAlign: "center",
    },
  });

/** Whether a wrapped label was broken inside a word, not after a space. */
const breaksInsideWord = (lines: { text: string }[]) =>
  lines.slice(0, -1).some((line) => !/\s$/u.test(line.text));

type DiscoveryTabsProps = {
  value: DiscoveryTab;
  onChange: (value: DiscoveryTab) => void;
};

/**
 * Browse ledgers' tabs: equal thirds of the row while each word fits its third.
 * Enlarged text outgrows them, and iOS then broke words ("Entdeck" / "en"), so
 * from AX1 up, and wherever a word did break, each tab is as wide as its
 * longest word and the row scrolls sideways when they do not all fit
 * (w23-routine/466).
 */
export function DiscoveryTabs({ value, onChange }: DiscoveryTabsProps) {
  const { t } = useTranslations();
  const { fontScale } = useWindowDimensions();
  const baseStyles = useThemeStyle(getStyles);
  const styles = useMemo(
    () => relaxLineHeights(baseStyles, fontScale),
    [baseStyles, fontScale],
  );
  const reduceMotion = useReduceMotion();
  // The text size at which a word broke in its third: Bulgarian's
  // "Разглеждане" does at xxxLarge, the largest size below AX1.
  const [brokeAt, setBrokeAt] = useState<number | null>(null);
  const scrolls = prefersStackedLayout(fontScale) || brokeAt === fontScale;

  const stripRef = useRef<ScrollView>(null);
  const viewportWidth = useRef(0);
  const contentWidth = useRef(0);
  const layouts = useRef<
    Partial<Record<DiscoveryTab, { x: number; width: number }>>
  >({});
  // Centers the selected tab as far as the strip scrolls, which leaves a first
  // or last tab at its end. `x` counts from the left in RTL too, for the
  // layouts and the scroll offset alike.
  const reveal = useCallback(
    (animated: boolean) => {
      const tab = layouts.current[value];
      if (!tab || !viewportWidth.current || !contentWidth.current) return;
      const end = Math.max(0, contentWidth.current - viewportWidth.current);
      const centered = tab.x + tab.width / 2 - viewportWidth.current / 2;
      stripRef.current?.scrollTo({
        x: Math.max(0, Math.min(centered, end)),
        animated,
      });
    },
    [value],
  );
  // Not only a tap selects a tab: the empty states link to Explore.
  useEffect(() => {
    reveal(!reduceMotion);
  }, [reveal, reduceMotion]);

  const items = tabs.map((tab) => {
    const label = t(`discoveryTab_${tab}`);
    return (
      <Pressable
        key={tab}
        testID={`discovery-tab-${tab}`}
        accessibilityRole={tabRole}
        accessibilityState={{ selected: value === tab }}
        accessibilityLabel={label}
        style={[
          styles.tab,
          scrolls ? styles.widestWord : styles.third,
          value === tab && styles.selected,
        ]}
        onLayout={(event) => {
          layouts.current[tab] = event.nativeEvent.layout;
          reveal(false);
        }}
        onPress={() => onChange(tab)}
      >
        <Text
          key={`tab-${fontScale}`}
          style={styles.text}
          onTextLayout={(event: NativeSyntheticEvent<TextLayoutEventData>) => {
            if (!scrolls && breaksInsideWord(event.nativeEvent.lines)) {
              setBrokeAt(fontScale);
            }
          }}
        >
          {/* One word a line makes the label as wide as its longest word. */}
          {scrolls ? label.replace(/ /gu, "\n") : label}
        </Text>
      </Pressable>
    );
  });

  if (!scrolls) return <View style={styles.row}>{items}</View>;
  return (
    <ScrollView
      ref={stripRef}
      horizontal
      showsHorizontalScrollIndicator={false}
      alwaysBounceHorizontal={false}
      // A tap while the search field has the keyboard still selects a tab.
      keyboardShouldPersistTaps="handled"
      style={styles.strip}
      contentContainerStyle={[styles.row, styles.stripContent]}
      onLayout={(event) => {
        viewportWidth.current = event.nativeEvent.layout.width;
        reveal(false);
      }}
      onContentSizeChange={(width) => {
        contentWidth.current = width;
        reveal(false);
      }}
    >
      {items}
    </ScrollView>
  );
}
