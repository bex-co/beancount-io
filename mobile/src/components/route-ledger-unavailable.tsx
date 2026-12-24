import {
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Stack, useRouter } from "expo-router";
import { useThemeStyle } from "@/common/hooks";
import { useTranslations } from "@/common/hooks/use-translations";
import { fontSizes, fontWeights, space } from "@/common/theme";
import { AccountText } from "@/components/account-text";
import type { ColorTheme } from "@/types/theme-props";

const getStyles = (theme: ColorTheme) =>
  StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: theme.white,
    },
    stateContainer: {
      alignItems: "center",
      justifyContent: "center",
      paddingVertical: 40,
      paddingHorizontal: 24,
    },
    stateText: {
      fontSize: fontSizes.md,
      color: theme.black80,
      textAlign: "center",
    },
    // The gap above Back is its own padding, so a tap near the word lands: the
    // box was the word itself, 33 x 17 pt (w23-routine/472).
    backLink: {
      paddingVertical: space.lg,
      paddingHorizontal: space.xl,
    },
    backLinkText: {
      fontSize: fontSizes.md,
      fontWeight: fontWeights.medium,
      color: theme.primary,
      textAlign: "center",
    },
  });

/**
 * A detail route with nothing to show: one retained from a ledger which is no
 * longer selected (see `common/route-ledger`), or one naming an entry, commit
 * or account the ledger does not have. Rendered *instead of* the screen body,
 * so nothing from the old ledger is shown or queried under the new one; Back
 * stays usable.
 */
export const RouteLedgerUnavailable = ({
  title,
  message,
}: {
  title: string;
  /** The sentence, or the account it names and how the sentence places it. */
  message: string | { account: string; format: (path: string) => string };
}): JSX.Element => {
  const { t } = useTranslations();
  const styles = useThemeStyle(getStyles);
  const router = useRouter();
  // Keys both texts, so a text-size change while this is open remeasures them.
  const { fontScale } = useWindowDimensions();

  return (
    <SafeAreaView edges={["bottom"]} style={styles.container}>
      {/* Screen options merge into what the replaced body installed, so its
          ledger-specific header actions (Share/Copy for the old entry) must
          be cleared explicitly rather than left out. */}
      <Stack.Screen options={{ title, headerRight: () => null }} />
      <View style={styles.stateContainer}>
        {typeof message === "string" ? (
          <Text key={`message-${fontScale}`} style={styles.stateText}>
            {message}
          </Text>
        ) : (
          <AccountText
            key={`account-${fontScale}`}
            style={styles.stateText}
            {...message}
          />
        )}
        <Pressable
          style={styles.backLink}
          accessibilityRole="button"
          onPress={() => router.back()}
        >
          <Text key={`back-${fontScale}`} style={styles.backLinkText}>
            {t("back")}
          </Text>
        </Pressable>
      </View>
    </SafeAreaView>
  );
};
