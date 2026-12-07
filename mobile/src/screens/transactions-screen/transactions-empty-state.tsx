import { useMemo } from "react";
import { StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useThemeStyle, useTheme } from "@/common/hooks";
import { fontSizes, fontWeights, relaxLineHeights } from "@/common/theme";
import { ColorTheme } from "@/types/theme-props";
import { useTranslations } from "@/common/hooks/use-translations";
import { LEADING_TEXT_ALIGN } from "@/common/rtl";
import { Button } from "@/components/button";

const getStyles = (theme: ColorTheme) =>
  StyleSheet.create({
    emptyContainer: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 32,
      paddingVertical: 48,
    },
    iconContainer: {
      width: 80,
      height: 80,
      borderRadius: 40,
      backgroundColor: theme.primary + "15",
      alignItems: "center",
      justifyContent: "center",
      marginBottom: 24,
    },
    title: {
      fontSize: fontSizes.xxl,
      fontWeight: fontWeights.medium,
      color: theme.black90,
      textAlign: "center",
      marginBottom: 8,
    },
    message: {
      fontSize: fontSizes.lg,
      fontWeight: fontWeights.regular,
      color: theme.black80,
      textAlign: "center",
      marginBottom: 32,
      lineHeight: 24,
    },
    instructionsContainer: {
      width: "100%",
      alignItems: "flex-start",
    },
    addButton: {
      alignSelf: "stretch",
      marginBottom: 24,
    },
    instructionsTitle: {
      fontSize: fontSizes.lg,
      fontWeight: fontWeights.medium,
      color: theme.black90,
      marginBottom: 16,
    },
    instructionItem: {
      flexDirection: "row",
      alignItems: "flex-start",
      marginBottom: 12,
      paddingStart: 4,
    },
    bullet: {
      fontSize: fontSizes.lg,
      color: theme.primary,
      marginEnd: 12,
      marginTop: 2,
    },
    instructionText: {
      flex: 1,
      fontSize: fontSizes.lg,
      fontWeight: fontWeights.regular,
      color: theme.black80,
      lineHeight: 22,
      textAlign: LEADING_TEXT_ALIGN,
    },
    finalMessage: {
      fontSize: fontSizes.md,
      fontWeight: fontWeights.regular,
      color: theme.black80,
      textAlign: "center",
      marginTop: 24,
      lineHeight: 20,
      fontStyle: "italic",
    },
  });

/**
 * Component for rendering the empty state when there are no transactions
 */
export const TransactionsEmptyState = ({
  onAddTransaction,
}: {
  onAddTransaction?: () => void;
}) => {
  const baseStyles = useThemeStyle(getStyles);
  const { fontScale } = useWindowDimensions();
  const styles = useMemo(
    () => relaxLineHeights(baseStyles, fontScale),
    [baseStyles, fontScale],
  );
  const { t } = useTranslations();
  const theme = useTheme().colorTheme;

  return (
    <View style={styles.emptyContainer}>
      <View style={styles.iconContainer}>
        <Ionicons
          accessibilityElementsHidden
          importantForAccessibility="no"
          name="receipt-outline"
          size={40}
          color={theme.primary}
        />
      </View>

      <Text key={`title-${fontScale}`} style={styles.title}>
        {t(onAddTransaction ? "transactionsWelcomeTitle" : "noEntries")}
      </Text>

      {onAddTransaction ? (
        <>
          <Text key={`message-${fontScale}`} style={styles.message}>
            {t("transactionsWelcomeMessage")}
          </Text>

          <Button
            testID="transactions-empty-add-transaction"
            style={styles.addButton}
            onPress={onAddTransaction}
          >
            {t("addTransaction")}
          </Button>

          <View style={styles.instructionsContainer}>
            <Text
              key={`instructions-title-${fontScale}`}
              style={styles.instructionsTitle}
            >
              {t("transactionsWelcomeInstructions")}
            </Text>

            <View style={styles.instructionItem}>
              <Text key={`bullet-1-${fontScale}`} style={styles.bullet}>
                •
              </Text>
              <Text
                key={`instruction-1-${fontScale}`}
                style={styles.instructionText}
              >
                {t("transactionsWelcomeInstruction2")}
              </Text>
            </View>

            <View style={styles.instructionItem}>
              <Text key={`bullet-2-${fontScale}`} style={styles.bullet}>
                •
              </Text>
              <Text
                key={`instruction-2-${fontScale}`}
                style={styles.instructionText}
              >
                {t("transactionsWelcomeInstruction3")}
              </Text>
            </View>
          </View>

          <Text key={`final-${fontScale}`} style={styles.finalMessage}>
            {t("transactionsWelcomeInstructionFinal")}
          </Text>
        </>
      ) : null}
    </View>
  );
};
