import {
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import { useThemeStyle } from "@/common/hooks/use-theme-style";
import { useTranslations } from "@/common/hooks/use-translations";
import { fontSizes } from "@/common/theme";
import { ColorTheme } from "@/types/theme-props";

const getStyles = (theme: ColorTheme) =>
  StyleSheet.create({
    row: {
      alignItems: "center",
      paddingHorizontal: 16,
      paddingVertical: 20,
      gap: 8,
    },
    message: {
      fontSize: fontSizes.md,
      color: theme.black80,
      textAlign: "center",
    },
    retry: {
      fontSize: fontSizes.md,
      fontWeight: "600",
      color: theme.primary,
      textAlign: "center",
    },
  });

/**
 * The footer of a paged list whose next page failed to load: that it did, and
 * a way to ask again. Without it the list simply ended and read as the whole
 * history (w21/353).
 */
export function LoadMoreFailed({ onRetry }: { onRetry: () => void }) {
  const styles = useThemeStyle(getStyles);
  const { fontScale } = useWindowDimensions();
  const { t } = useTranslations();
  return (
    <View style={styles.row} testID="load-more-failed">
      <Text key={`message-${fontScale}`} style={styles.message}>
        {t("loadMoreFailed")}
      </Text>
      <Pressable
        onPress={onRetry}
        accessibilityRole="button"
        hitSlop={8}
        testID="load-more-retry"
      >
        <Text key={`retry-${fontScale}`} style={styles.retry}>
          {t("discoveryRetry")}
        </Text>
      </Pressable>
    </View>
  );
}
