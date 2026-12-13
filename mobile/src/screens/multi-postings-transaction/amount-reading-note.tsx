import {
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  useWindowDimensions,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import { InlineError } from "@/components/inline-error";
import { useThemeStyle } from "@/common/hooks";
import { useTranslations } from "@/common/hooks/use-translations";
import { LEADING_TEXT_ALIGN } from "@/common/rtl";
import { amountStyle, fontSizes, fontWeights } from "@/common/theme";
import type { ColorTheme } from "@/types/theme-props";
import { writtenAmount, type AmountReadings } from "./postings-utils";

const unsigned = (value: string) => value.replace(/^[-+]/, "");

/**
 * Under an amount field, the dashboard's two notes on what its text books
 * (`ExactAmountInput`, w2/120, w5/1473). A lone group of three that the app
 * language could read either way (German `1.250`) asks which amount was meant
 * and offers both readings, one press each; the form books nothing until one
 * is picked. A lone group the language did decide (English `1,250` is 1250)
 * says what is booked: "Recorded as 1250" (w23-routine/384). Otherwise there is
 * nothing to say and nothing renders.
 */
export function AmountReadingNote({
  typed,
  readings,
  recordedAs,
  onChoose,
  style,
  testID,
}: {
  /** The field's text, as the question quotes it. */
  typed: string;
  readings: AmountReadings | undefined;
  /** `recordedAmountNote`'s amount, for a settled reading. */
  recordedAs: string | null;
  onChoose: (decimal: string) => void;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}) {
  const { t } = useTranslations();
  const styles = useThemeStyle(getStyles);
  const { fontScale } = useWindowDimensions();

  if (readings) {
    return (
      <View style={[styles.note, style]} testID={testID}>
        <InlineError
          style={styles.question}
          message={t("amountAmbiguous", { text: unsigned(typed.trim()) })}
        />
        <View style={styles.choices}>
          {[readings.grouped, readings.decimal].map((reading) => (
            <TouchableOpacity
              key={reading}
              style={styles.choice}
              onPress={() => onChoose(reading)}
              accessibilityRole="button"
              testID={testID ? `${testID}-${unsigned(reading)}` : undefined}
            >
              {/* Written so it cannot be misread: the group without a mark,
                  the decimal with the comma of the language that asked. */}
              <Text key={`reading-${fontScale}`} style={styles.choiceText}>
                {writtenAmount(unsigned(reading), true)}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
      </View>
    );
  }
  if (recordedAs === null) return null;
  return (
    <View style={[styles.note, style]} testID={testID}>
      <Text key={`recorded-${fontScale}`} style={styles.recorded}>
        {t("amountRecordedAs", { value: recordedAs })}
      </Text>
    </View>
  );
}

const getStyles = (theme: ColorTheme) =>
  StyleSheet.create({
    note: {
      gap: 8,
    },
    question: {
      fontSize: fontSizes.sm,
      color: theme.error,
      lineHeight: 18,
      textAlign: LEADING_TEXT_ALIGN,
    },
    choices: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 8,
    },
    choice: {
      minHeight: 44,
      minWidth: 72,
      paddingHorizontal: 14,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: theme.controlBorder,
      alignItems: "center",
      justifyContent: "center",
    },
    choiceText: {
      ...amountStyle,
      fontSize: fontSizes.lg,
      fontWeight: fontWeights.medium,
      color: theme.primary,
    },
    recorded: {
      fontSize: fontSizes.sm,
      color: theme.black80,
      lineHeight: 18,
      textAlign: LEADING_TEXT_ALIGN,
    },
  });
