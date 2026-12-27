import { useMemo } from "react";
import { StyleSheet, Text, useWindowDimensions } from "react-native";
import Animated, { FadeIn, FadeInDown } from "react-native-reanimated";
import { Ionicons } from "@expo/vector-icons";
import {
  amountMaxFontSizeMultiplier,
  durations,
  fontSizes,
  fontWeights,
  relaxLineHeights,
} from "@/common/theme";
import { useTranslations } from "@/common/hooks/use-translations";
import { HERO_AMOUNT_FIT } from "@/components/amount-text/hero-amount-fit";
import { CenteredState, CenteredText } from "./centered-state";
import { CHROME } from "./chrome";
import { letterSpacing } from "@/common/rtl";

const baseStyles = StyleSheet.create({
  scrim: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: CHROME.scrim,
  },
  title: {
    color: CHROME.icon,
    fontSize: fontSizes.md,
    fontWeight: fontWeights.medium,
    textAlign: "center",
    marginTop: 6,
  },
  payee: {
    color: CHROME.icon,
    fontSize: fontSizes.xxl,
    fontWeight: fontWeights.medium,
    textAlign: "center",
  },
  // The whole width, for a long amount to shrink to.
  amountLine: { alignSelf: "stretch" },
  amount: {
    color: CHROME.icon,
    fontSize: fontSizes.hero,
    fontWeight: fontWeights.medium,
    letterSpacing: letterSpacing(-1),
    textAlign: "center",
  },
  date: {
    color: CHROME.icon,
    fontSize: fontSizes.md,
    opacity: 0.75,
    textAlign: "center",
  },
  hint: {
    color: CHROME.icon,
    fontSize: fontSizes.sm,
    opacity: 0.75,
    textAlign: "center",
    marginTop: 10,
    lineHeight: 18,
  },
});

/**
 * What the model read off the receipt, held on screen for a beat before the
 * transaction form takes over.
 *
 * Without this the highest-magic action in the app — point a camera at a
 * receipt, get the fields back — ended in a silent `router.replace`, so nothing
 * ever told the user their receipt had been understood.
 *
 * The copy is deliberately a *proposal*: nothing has been written to the ledger
 * at this point, and the next screen is where the user confirms it. Colors come
 * from `CHROME` rather than the theme for the same reason the rest of this
 * screen does — a viewfinder has no light mode.
 */
export type ReceiptReveal = {
  payee: string;
  /** Already normalized to a positive, two-decimal string by the caller. */
  amount: string;
  date: string;
};

export const RevealView = ({
  payee,
  amount,
  date,
  contentTop,
}: ReceiptReveal & {
  /** Where the ledger's name ends. */
  contentTop: number;
}): JSX.Element => {
  const { fontScale } = useWindowDimensions();
  const styles = useMemo(
    () => relaxLineHeights(baseStyles, fontScale),
    [fontScale],
  );
  const { t } = useTranslations();

  return (
    <Animated.View
      style={styles.scrim}
      entering={FadeIn.duration(durations.fast)}
    >
      <CenteredState top={contentTop} gap={10}>
        <CenteredText gap={10}>
          {/* Decorative: VoiceOver goes straight to the header (w21/639). */}
          <Animated.View entering={FadeIn.duration(durations.base)}>
            <Ionicons
              name="sparkles"
              accessibilityElementsHidden
              importantForAccessibility="no"
              size={28}
              color={CHROME.icon}
            />
          </Animated.View>
          <Text
            key={`title-${fontScale}`}
            style={styles.title}
            accessibilityRole="header"
          >
            {t("receiptRevealTitle")}
          </Text>
          {/* Staggered so the eye lands on the payee, then the amount, in the
              order the fields are read back. */}
          <Animated.View entering={FadeInDown.duration(durations.base)}>
            {payee ? (
              <Text key={`payee-${fontScale}`} style={styles.payee}>
                {payee}
              </Text>
            ) : null}
          </Animated.View>
          <Animated.View
            style={styles.amountLine}
            entering={FadeInDown.duration(durations.slow)}
          >
            <Text
              {...HERO_AMOUNT_FIT}
              key={`amount-${fontScale}`}
              style={styles.amount}
              maxFontSizeMultiplier={amountMaxFontSizeMultiplier}
            >
              {amount}
            </Text>
          </Animated.View>
          <Text key={`date-${fontScale}`} style={styles.date}>
            {date}
          </Text>
          <Text key={`hint-${fontScale}`} style={styles.hint}>
            {t("receiptRevealHint")}
          </Text>
        </CenteredText>
      </CenteredState>
    </Animated.View>
  );
};
