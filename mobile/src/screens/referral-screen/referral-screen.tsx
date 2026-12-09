import { useMemo } from "react";
import {
  View,
  StyleSheet,
  Text,
  TouchableOpacity,
  Share,
  Platform,
  ScrollView,
  useWindowDimensions,
} from "react-native";
import { Button } from "@/components";
import * as Clipboard from "expo-clipboard";
import { contentColumn } from "@/common/content-column";
import { contentPadding } from "@/common/screen-util";
import { CommonMargin } from "@/common/common-margin";
import { ReferralGiftIcon } from "@/screens/referral-screen/components/referral-gift-icon";
import { useTranslations } from "@/common/hooks/use-translations";
import { ColorTheme } from "@/types/theme-props";
import { SafeAreaView } from "react-native-safe-area-context";
import { useSession } from "@/common/hooks/use-session";
import { useThemeStyle, useToast } from "@/common/hooks";
import { buildReferralUrl } from "@/common/referral-url";
import { LEADING_TEXT_ALIGN } from "@/common/rtl";
import { relaxLineHeights, space } from "@/common/theme";

const getStyles = (theme: ColorTheme) =>
  StyleSheet.create({
    container: {
      backgroundColor: theme.white,
      flex: 1,
    },
    body: {
      // Capped centered column on iPad; a no-op on phones (w21/m2). Padding,
      // not margin: the column sets width 100%, which margins would push past
      // the frame.
      ...contentColumn,
      padding: contentPadding,
      flexGrow: 1,
      alignItems: "center",
    },
    title: {
      fontSize: 20,
      fontWeight: "bold",
      textAlign: "center",
      color: theme.text01,
    },
    summary: {
      fontSize: 16,
      lineHeight: 26,
      textAlign: "center",
      color: theme.black80,
    },
    shareLinkContainer: {
      minHeight: 48,
      // Stretched, not computed from the launch-time screen width: the body
      // already insets by `contentPadding`, and a fixed width froze through
      // iPad rotations (w21/1004).
      alignSelf: "stretch",
      borderColor: theme.controlBorder,
      borderRadius: 8,
      borderWidth: 1,
      flexDirection: "row",
      alignItems: "center",
    },
    shareLink: {
      marginHorizontal: contentPadding,
      fontSize: 16,
      color: theme.text01,
      flex: 1,
      textAlign: LEADING_TEXT_ALIGN,
    },
    copyBtn: {
      minHeight: 48,
      paddingHorizontal: contentPadding,
      paddingVertical: space.sm,
      justifyContent: "center",
      alignItems: "center",
    },
    copy: {
      fontSize: 18,
      fontWeight: "bold",
      color: theme.primary,
    },
    shareBtn: {
      // backgroundColor: theme.white,
      alignSelf: "stretch",
    },
    share: {
      fontWeight: "bold",
      color: theme.primary,
      fontSize: 16,
    },
  });

export const ReferralScreen = () => {
  const { userId } = useSession();
  const toast = useToast();
  const { t } = useTranslations();
  // Keys re-measure the Texts after a live text-size change (w22/029); the Share
  // label is the Button's, which keys itself.
  const { fontScale } = useWindowDimensions();
  const shareLink = buildReferralUrl(Platform.OS, userId);
  const baseStyles = useThemeStyle(getStyles);
  const styles = useMemo(
    () => relaxLineHeights(baseStyles, fontScale),
    [baseStyles, fontScale],
  );
  return (
    <SafeAreaView style={styles.container}>
      <ScrollView
        contentContainerStyle={styles.body}
        keyboardShouldPersistTaps="handled"
      >
        <CommonMargin />
        <CommonMargin />
        <ReferralGiftIcon />
        <CommonMargin />
        <Text key={`title-${fontScale}`} style={styles.title}>
          {t("rewardSummary")}
        </Text>
        <CommonMargin />
        <Text key={`summary-${fontScale}`} style={styles.summary}>
          {t("rewardDetail")}
        </Text>
        <CommonMargin />
        <CommonMargin />
        <View style={styles.shareLinkContainer}>
          <Text
            key={`link-${fontScale}`}
            numberOfLines={1}
            style={styles.shareLink}
          >
            {shareLink}
          </Text>
          <TouchableOpacity
            style={styles.copyBtn}
            accessibilityRole="button"
            accessibilityLabel={t("copy")}
            onPress={async () => {
              await Clipboard.setStringAsync(shareLink);
              toast.showToast({
                message: t("copied"),
                type: "text",
              });
            }}
          >
            <Text key={`copy-${fontScale}`} style={styles.copy}>
              {t("copy")}
            </Text>
          </TouchableOpacity>
        </View>
        <CommonMargin />
        <CommonMargin />
        <Button
          style={styles.shareBtn}
          type="outline"
          onPress={() => {
            Share.share({
              message: `${t("recommend")} ${shareLink}`,
            })
              .then((result) => {
                if (result.action === Share.sharedAction) {
                  if (result.activityType) {
                    // shared with activity type of result.activityType
                  } else {
                    // shared
                  }
                } else if (result.action === Share.dismissedAction) {
                  // dismissed
                }
              })
              .catch((_) => {
                toast.showToast({
                  message: t("shareError"),
                  type: "error",
                });
              });
          }}
        >
          <Text style={styles.share}>{t("share")}</Text>
        </Button>
        <CommonMargin />
      </ScrollView>
    </SafeAreaView>
  );
};
