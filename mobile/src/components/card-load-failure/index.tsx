import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import { useTheme } from "@/common/theme";
import { useThemeStyle } from "@/common/hooks/use-theme-style";
import { useRetryBusy } from "@/common/hooks/use-retry-busy";
import { useTranslations } from "@/common/hooks/use-translations";
import { LEADING_TEXT_ALIGN } from "@/common/rtl";
import { fontSizes, gutter } from "@/common/theme";
import { ColorTheme } from "@/types/theme-props";

const getStyles = (theme: ColorTheme) =>
  StyleSheet.create({
    row: {
      paddingHorizontal: gutter,
      paddingVertical: 12,
      gap: 6,
    },
    // Inside a padded container (a non-bleed DashboardCard, a padded list) the
    // container's own inset already lines the text up with its title: a second
    // gutter left it 16 pt in from everything around it (w23-routine/352).
    flush: {
      paddingHorizontal: 0,
    },
    message: {
      fontSize: fontSizes.md,
      color: theme.black80,
      textAlign: LEADING_TEXT_ALIGN,
    },
    retry: {
      fontSize: fontSizes.md,
      color: theme.primary,
      textAlign: LEADING_TEXT_ALIGN,
    },
    retryRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
    },
  });

/**
 * What a card shows when its first load failed: that it could not load, and a
 * way to try again. Never the empty state, which would tell the user something
 * about their ledger that the failed request does not know.
 */
export function CardLoadFailure({
  onRetry,
  retryLabel,
  message,
  flush = false,
}: {
  /** May return the retry's promise: the busy state then lasts until it settles. */
  onRetry?: () => unknown;
  /**
   * The button's words, when the same request can only fail again and the
   * button changes it instead, such as clearing a filter the server refuses.
   */
  retryLabel?: string;
  /**
   * What failed, when the screen can say it better than "Failed to load". It
   * replaces that line: a screen that printed its own message above the tile
   * said it failed twice (w23-routine/352).
   */
  message?: string;
  /** No horizontal inset: the container already supplies it. */
  flush?: boolean;
}): JSX.Element {
  const styles = useThemeStyle(getStyles);
  const theme = useTheme().colorTheme;
  const { t } = useTranslations();
  const { fontScale } = useWindowDimensions();
  const text = message ?? t("ledgerLoadError");
  // Busy until the retry settles; still here afterwards means it failed
  // again (w21/936).
  const { busy, retry } = useRetryBusy(onRetry, text);
  return (
    <View
      style={[styles.row, flush && styles.flush]}
      testID="card-load-failure"
    >
      {/* Keyed on the live scale so a text-size change while open remeasures
          them (mobile/AGENTS.md; w23-routine/261). */}
      <Text key={`message-${fontScale}`} style={styles.message}>
        {text}
      </Text>
      {onRetry ? (
        <Pressable
          onPress={() => void retry()}
          disabled={busy}
          accessibilityRole="button"
          accessibilityState={{ busy, disabled: busy }}
          hitSlop={8}
        >
          <View style={styles.retryRow}>
            <Text key={`retry-${fontScale}`} style={styles.retry}>
              {retryLabel ?? t("discoveryRetry")}
            </Text>
            {busy ? (
              <ActivityIndicator size="small" color={theme.primary} />
            ) : null}
          </View>
        </Pressable>
      ) : null}
    </View>
  );
}
