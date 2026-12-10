import React, { useCallback, useState } from "react";
import {
  LayoutChangeEvent,
  NativeSyntheticEvent,
  StyleSheet,
  Text,
  TextLayoutEventData,
  View,
  useWindowDimensions,
} from "react-native";
import { useThemeStyle } from "@/common/hooks";
import { useTranslations } from "@/common/hooks/use-translations";
import { LEADING_TEXT_ALIGN } from "@/common/rtl";
import {
  fontSizes,
  fontWeights,
  gutter,
  sectionHeaderPaddingVertical,
  space,
} from "@/common/theme";
import {
  amountOverflows,
  prefersStackedLayout,
} from "@/common/theme/dynamic-type";
import { AmountText } from "@/components/amount-text";
import { ColorTheme } from "@/types/theme-props";

const getStyles = (theme: ColorTheme) =>
  StyleSheet.create({
    container: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: gutter,
      paddingVertical: sectionHeaderPaddingVertical,
      backgroundColor: theme.black10,
    },
    // Accessibility text sizes, where an enlarged date fills the row by
    // itself, or a total too wide to sit beside the date at any size: the
    // daily total takes its own line instead of overflowing the gutter.
    containerStacked: {
      flexDirection: "column",
      alignItems: "stretch",
    },
    totalStacked: {
      alignSelf: "flex-end",
    },
    date: {
      fontSize: fontSizes.sm,
      fontWeight: fontWeights.medium,
      color: theme.black80,
      textAlign: LEADING_TEXT_ALIGN,
    },
    total: {
      fontSize: fontSizes.sm,
      fontWeight: fontWeights.medium,
      color: theme.black80,
    },
  });

interface DateSectionHeaderProps {
  displayDate: string;
  /**
   * Net change for the day, when it is a number worth trusting. Account detail
   * passes one — single account, normalized to the active currency. The
   * transactions list omits it: its entries span currencies and arrive a page
   * at a time, so no honest daily total can be computed from what is loaded.
   */
  total?: string;
}

export const DateSectionHeader: React.FC<DateSectionHeaderProps> = ({
  displayDate,
  total,
}) => {
  const styles = useThemeStyle(getStyles);
  const { t } = useTranslations();
  // iOS keeps a Text's cached measurement when the system text size changes
  // while the app is open, clipping enlarged dates or leaving tall blank bands
  // after shrinking. Keying the header on the live scale mounts fresh,
  // correctly measured text without disturbing the surrounding list.
  const { fontScale } = useWindowDimensions();
  // The header's width and the date's, 0 until laid out. The date's comes from
  // its line, not its box, which stretches across a stacked header.
  const [width, setWidth] = useState(0);
  const [dateWidth, setDateWidth] = useState(0);
  const onLayout = useCallback(
    (event: LayoutChangeEvent) => setWidth(event.nativeEvent.layout.width),
    [],
  );
  const onDateTextLayout = useCallback(
    (event: NativeSyntheticEvent<TextLayoutEventData>) =>
      setDateWidth(
        Math.max(0, ...event.nativeEvent.lines.map((line) => line.width)),
      ),
    [],
  );
  // A total wider than what the date leaves, less a gap, takes its own line
  // at any size, as Money flow and the journal rows do (w23-routine/327,
  // 336): a day that moved USD and an 18-decimal ETH amount ran its total
  // into the date and its "7 ETH" off the screen (w23-routine/337). The
  // total is set in the system face, not the mono face the estimate assumes:
  // 296 pt estimated for that total, 285 pt measured on the iPhone 17e, and
  // the gap absorbs a shortfall. Until both are measured the header keeps one
  // row.
  const besideDate = width - 2 * gutter - dateWidth - space.md;
  const stacked =
    !!total &&
    (prefersStackedLayout(fontScale) ||
      (width > 0 &&
        dateWidth > 0 &&
        (besideDate <= 0 ||
          amountOverflows(total, fontSizes.sm, fontScale, besideDate))));

  return (
    <View
      key={fontScale}
      style={[styles.container, stacked && styles.containerStacked]}
      onLayout={onLayout}
      // A heading, so the Headings rotor steps day by day; the day total is
      // read as part of it, not as a bare amount after it (w21/143).
      accessible
      accessibilityRole="header"
      accessibilityLabel={
        total
          ? t("dateSectionHeaderTotal", { date: displayDate, total })
          : displayDate
      }
    >
      <Text style={styles.date} onTextLayout={onDateTextLayout}>
        {displayDate}
      </Text>
      {total ? (
        <AmountText style={[styles.total, stacked && styles.totalStacked]}>
          {total}
        </AmountText>
      ) : null}
    </View>
  );
};
