import { iconActionSize } from "@/common/theme/spacing";
import { type ReactNode } from "react";
import {
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import { ColorTheme } from "@/types/theme-props";
import { fontSizes, fontWeights, gutter, useTheme } from "@/common/theme";
import { useThemeStyle } from "@/common/hooks";
import { useTranslations } from "@/common/hooks/use-translations";
import { useLedgerErrors } from "@/common/hooks/use-ledger-errors";
import { HeaderTapArea } from "@/components/header-tap-area";
import { MenuButton, type MenuButtonItem } from "../menu-button";
import { headerHeight } from "./header-layout";
import { useLedgerDrawer } from "./ledger-drawer-context";
import { useGuest } from "@/common/guest/guest-context";

/**
 * How far the badge's count scales with the text size. The bell it sits on is a
 * fixed 24pt, so a count at AX2 (30pt line box) outgrew the 16pt pill and its
 * lower half fell onto the header; iOS caps its own badges the same way
 * (w21/625).
 */
const BADGE_MAX_FONT_SIZE_MULTIPLIER = 1.3;

const getStyles = (theme: ColorTheme) =>
  StyleSheet.create({
    navBar: {
      flexDirection: "row",
      alignItems: "center",
      paddingHorizontal: gutter,
      backgroundColor: theme.white,
    },
    navLeft: {
      flexDirection: "row",
      alignItems: "center",
      width: iconActionSize * 2,
      justifyContent: "flex-start",
    },
    // No fixed lineHeight: adjustsFontSizeToFit shrinks only the font, so a
    // shrunk title sat low in a line box sized for the full font, below the
    // buttons ("Transaktionen" 5.5 pt at AX2). The bar's height comes from
    // headerHeight(fontScale), not from this line (w23-routine/339).
    navTitle: {
      flex: 1,
      fontSize: fontSizes.xl,
      fontWeight: fontWeights.medium,
      color: theme.black90,
      textAlign: "center",
    },
    navRight: {
      width: iconActionSize * 2,
      alignItems: "flex-end",
    },
    action: {
      width: iconActionSize,
      height: iconActionSize,
      alignItems: "center",
      justifyContent: "center",
    },
    badgeContainer: {
      position: "relative",
    },
    badge: {
      position: "absolute",
      top: -4,
      end: -6,
      minWidth: 16,
      // Grows with its text rather than clipping it (w21/625).
      minHeight: 16,
      borderRadius: 9,
      backgroundColor: theme.error,
      justifyContent: "center",
      alignItems: "center",
      paddingHorizontal: 2,
    },
    badgeText: {
      color: theme.white,
      fontSize: 10,
      fontWeight: "600",
      lineHeight: 14,
    },
  });

/** Top-left hamburger that opens the shared ledger drawer. */
function LedgerDrawerButton({ color }: { color?: string }): JSX.Element {
  const theme = useTheme().colorTheme;
  const { t } = useTranslations();
  const { openDrawer } = useLedgerDrawer();
  const styles = useThemeStyle(getStyles);

  const handlePress = () => {
    openDrawer();
  };

  return (
    <TouchableOpacity
      testID="ledger-drawer-button"
      onPress={handlePress}
      style={styles.action}
      activeOpacity={0.7}
      accessibilityRole="button"
      accessibilityLabel={t("openLedgerDrawer")}
    >
      <Ionicons name="menu" size={26} color={color ?? theme.black} />
      <HeaderTapArea />
    </TouchableOpacity>
  );
}

function NotificationsBellButton(): JSX.Element {
  const theme = useTheme().colorTheme;
  const styles = useThemeStyle(getStyles);
  const { t } = useTranslations();
  const { count } = useLedgerErrors();
  const { fontScale } = useWindowDimensions();

  const handlePress = () => {
    router.push("/(app)/notifications");
  };

  return (
    <TouchableOpacity
      accessibilityRole="button"
      accessibilityLabel={t("notificationsBell")}
      // The label replaces the badge for VoiceOver, so its count is spoken
      // as the value: "Notifications, 1 error" (w21/109).
      accessibilityValue={
        count > 0 ? { text: t("ledgerEditorErrorCount", { count }) } : undefined
      }
      onPress={handlePress}
      style={styles.action}
      activeOpacity={0.7}
    >
      <View style={styles.badgeContainer}>
        <Ionicons name="notifications-outline" size={24} color={theme.black} />
        {count > 0 && (
          <View style={styles.badge}>
            <Text
              key={`badge-${fontScale}`}
              style={styles.badgeText}
              maxFontSizeMultiplier={BADGE_MAX_FONT_SIZE_MULTIPLIER}
            >
              {count > 99 ? "99+" : count}
            </Text>
          </View>
        )}
      </View>
      <HeaderTapArea />
    </TouchableOpacity>
  );
}

type HeaderAction = {
  icon: ReactNode;
  accessibilityLabel: string;
  testID?: string;
} & (
  | { onPress: () => void; disabled?: boolean; items?: never }
  | { items: MenuButtonItem[]; onPress?: never; disabled?: never }
);

/**
 * How far the header title may shrink to stay on one line. At AX2 the longest
 * title ("Transaktionen") needs about 0.69 of its scaled size to fit between
 * the action groups, so the floor leaves room under that.
 */
const HEADER_TITLE_MIN_SCALE = 0.6;

/**
 * Every tab uses the same row and 44pt actions, including read-only/empty states.
 * Accept action data instead of arbitrary controls so callers cannot change the
 * bar geometry. Dynamic Type grows the row uniformly, independently of its title.
 */
export function LedgerDrawerHeader({
  title,
  action,
}: {
  title: string;
  action?: HeaderAction | false;
}): JSX.Element {
  const styles = useThemeStyle(getStyles);
  const guest = useGuest();

  const { fontScale } = useWindowDimensions();
  const height = headerHeight(fontScale);

  return (
    <View testID="tab-header" style={[styles.navBar, { height }]}>
      <View style={styles.navLeft}>
        <LedgerDrawerButton />
        {!guest && <NotificationsBellButton />}
      </View>
      {/* Between two fixed action groups there are about 190 pt, and a title
          that scales with Dynamic Type read "Transacti…" at AX2: it shrinks
          to fit, down to 60%, before it would truncate (w21/246). A heading,
          like a pushed screen's native title (w23-routine/371). Keyed on the
          text size: iOS reuses a kept Text's measured height while it still
          fits, so after AX2 -> large the title kept its 46 pt frame in the
          50 pt bar and was drawn 12 pt high (w23-routine/422). */}
      <Text
        key={`title-${fontScale}`}
        style={styles.navTitle}
        accessibilityRole="header"
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={HEADER_TITLE_MIN_SCALE}
      >
        {title}
      </Text>
      <View style={styles.navRight}>
        {action ? (
          action.items ? (
            <MenuButton {...action} />
          ) : (
            <TouchableOpacity
              testID={action.testID}
              accessibilityRole="button"
              accessibilityLabel={action.accessibilityLabel}
              accessibilityState={{ disabled: Boolean(action.disabled) }}
              disabled={action.disabled}
              onPress={action.onPress}
              activeOpacity={0.7}
              style={styles.action}
            >
              {action.icon}
              <HeaderTapArea />
            </TouchableOpacity>
          )
        ) : null}
      </View>
    </View>
  );
}
