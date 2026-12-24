import {
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { ColorTheme } from "@/types/theme-props";
import { useThemeStyle } from "@/common/hooks/use-theme-style";
import { useTranslations } from "@/common/hooks/use-translations";
import {
  fonts,
  headerActionMaxFontSizeMultiplier,
  useTheme,
} from "@/common/theme";
import { getFormatDate } from "@/common/format-util";
import { buildKeyboardShortcutButtons, buildPlainTextButtons } from "./utils";

export const KEYBOARD_ACCESSORY_BAR_HEIGHT = 44;

const getStyles = (theme: ColorTheme) =>
  StyleSheet.create({
    bar: {
      height: KEYBOARD_ACCESSORY_BAR_HEIGHT,
      backgroundColor: theme.white,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: theme.black40,
      flexDirection: "row",
      alignItems: "center",
    },
    scroll: {
      flex: 1,
    },
    scrollContent: {
      paddingHorizontal: 8,
      alignItems: "center",
      gap: 4,
      flexDirection: "row",
    },
    btn: {
      paddingHorizontal: 14,
      paddingVertical: 10,
      borderRadius: 6,
      backgroundColor: theme.black40,
      minWidth: 36,
      alignItems: "center",
      justifyContent: "center",
    },
    btnText: {
      fontFamily: fonts.mono,
      fontSize: 13,
      color: theme.black,
      letterSpacing: 0,
    },
    dismissBtn: {
      height: KEYBOARD_ACCESSORY_BAR_HEIGHT,
      paddingHorizontal: 12,
      alignItems: "center",
      justifyContent: "center",
      borderLeftWidth: StyleSheet.hairlineWidth,
      borderLeftColor: theme.black40,
    },
    dateText: {
      fontFamily: fonts.mono,
      fontSize: 11,
      color: theme.black,
    },
  });

type KeyboardAccessoryBarProps = {
  onInsert: (text: string, cursorOffset?: number) => void;
  operatingCurrencies?: string[];
  /**
   * Hides the keyboard. The code editor suppresses WKWebView's own accessory
   * bar, whose ✓ was the other way to dismiss it.
   */
  onDismiss?: () => void;
  /**
   * The Beancount insert buttons; off for a plain-text file, whose bar is
   * then ⇥ and the dismiss control it would otherwise lack (w21/144, w21/339).
   */
  shortcuts?: boolean;
};

export function KeyboardAccessoryBar({
  onInsert,
  operatingCurrencies = [],
  onDismiss,
  shortcuts = true,
}: KeyboardAccessoryBarProps) {
  const styles = useThemeStyle(getStyles);
  const theme = useTheme().colorTheme;
  const { t } = useTranslations();
  const { fontScale } = useWindowDimensions();
  const today = getFormatDate(new Date());
  // A plain-text file still gets ⇥, the one key a touch keyboard lacks.
  const buttons = shortcuts
    ? buildKeyboardShortcutButtons(today, operatingCurrencies)
    : buildPlainTextButtons();

  return (
    <View testID="ledger-editor-quick-buttons" style={styles.bar}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="always"
      >
        {buttons.map((btn) => (
          <TouchableOpacity
            key={btn.label}
            style={styles.btn}
            onPress={() => onInsert(btn.insert, btn.cursorOffset)}
            activeOpacity={0.6}
            accessibilityRole="button"
            accessibilityLabel={
              btn.spokenKey
                ? t(btn.spokenKey)
                : t("keyboardAccessoryInsert", { symbol: btn.label })
            }
          >
            {/* The bar's height is fixed: uncapped, "!" lost its dot at the
                accessibility text sizes and read as "|". */}
            <Text
              key={`label-${fontScale}`}
              style={btn.isDate ? styles.dateText : styles.btnText}
              maxFontSizeMultiplier={headerActionMaxFontSizeMultiplier}
            >
              {btn.label}
            </Text>
          </TouchableOpacity>
        ))}
      </ScrollView>
      {onDismiss ? (
        <TouchableOpacity
          style={styles.dismissBtn}
          onPress={onDismiss}
          activeOpacity={0.6}
          accessibilityRole="button"
          accessibilityLabel={t("keyboardAccessoryDismiss")}
        >
          <Ionicons name="chevron-down" size={20} color={theme.black} />
        </TouchableOpacity>
      ) : null}
    </View>
  );
}
