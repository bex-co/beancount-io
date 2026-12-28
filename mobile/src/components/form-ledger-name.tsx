import {
  StyleSheet,
  Text,
  useWindowDimensions,
  type StyleProp,
  type TextStyle,
} from "react-native";
import { isolateLtr } from "@/common/bidi";
import { useThemeStyle } from "@/common/hooks/use-theme-style";
import { useTranslations } from "@/common/hooks/use-translations";
import { LEADING_TEXT_ALIGN } from "@/common/rtl";
import { fontSizes, fontWeights } from "@/common/theme";
import { useLedgerGuard } from "@/components/ledger-guard";
import type { ColorTheme } from "@/types/theme-props";

const getStyles = (theme: ColorTheme) =>
  StyleSheet.create({
    line: {
      color: theme.black80,
      fontSize: fontSizes.sm,
      textAlign: LEADING_TEXT_ALIGN,
    },
    name: {
      fontWeight: fontWeights.medium,
    },
  });

/**
 * The ledger a write form saves to. A long name wraps: cut short, two ledgers
 * of one owner could read the same.
 */
export const FormLedgerName = ({
  style,
}: {
  style?: StyleProp<TextStyle>;
}): JSX.Element => {
  const { t } = useTranslations();
  const { fontScale } = useWindowDimensions();
  const styles = useThemeStyle(getStyles);
  const ledgerId = useLedgerGuard();

  return (
    <Text
      key={fontScale}
      testID="form-ledger-name"
      style={[styles.line, style]}
    >
      {t("ledger")} <Text style={styles.name}>{isolateLtr(ledgerId)}</Text>
    </Text>
  );
};
