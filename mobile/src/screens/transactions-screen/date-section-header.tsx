import React from "react";
import { StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { useThemeStyle } from "@/common/hooks";
import { useTranslations } from "@/common/hooks/use-translations";
import { LEADING_TEXT_ALIGN } from "@/common/rtl";
import {
  fontSizes,
  fontWeights,
  gutter,
  sectionHeaderPaddingVertical,
} from "@/common/theme";
import { prefersStackedLayout } from "@/common/theme/dynamic-type";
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
    // Accessibility text sizes: an enlarged date fills the row by itself, so
    // the daily total takes its own line instead of overflowing the gutter.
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
  const stacked = Boolean(total) && prefersStackedLayout(fontScale);

  return (
    <View
      key={fontScale}
      style={[styles.container, stacked && styles.containerStacked]}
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
      <Text style={styles.date}>{displayDate}</Text>
      {total ? (
        <AmountText style={[styles.total, stacked && styles.totalStacked]}>
          {total}
        </AmountText>
      ) : null}
    </View>
  );
};
