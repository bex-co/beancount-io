import { Tabs } from "expo-router";
import { NativeTabs } from "expo-router/unstable-native-tabs";
import { useMemo } from "react";
import {
  Platform,
  StyleSheet,
  Text,
  type ColorValue,
  View,
} from "react-native";
import {
  SafeAreaView,
  useSafeAreaInsets,
} from "react-native-safe-area-context";
import { nativeTabIcons, TabBarIcon } from "@/components/tab-bar-icon";
import { HapticTab } from "@/components/haptic-tab";
import { TAB_BAR_CONTENT_HEIGHT } from "./tab-bar-metrics";
import {
  LedgerDrawerProvider,
  type LedgerDrawerData,
} from "@/components/ledger-drawer";
import { fontSizes, fontWeights, useTheme, withAlpha } from "@/common/theme";
import { isRtlLayout } from "@/common/rtl";
import type { ColorTheme } from "@/types/theme-props";
import { i18n } from "@/translations";
import { localeVar } from "@/common/vars";
import { useReactiveVar } from "@apollo/client";

const TAB_BAR_PILL_INSET = 6;
const TAB_BAR_SIDE_INSET = 12;

const styles = StyleSheet.create({
  tabBarLabel: {
    fontSize: fontSizes.xs,
    fontWeight: fontWeights.medium,
    // Android's own line, about 14 dp without the padding. Not a lineHeight:
    // the label shrinks to fit (see HERO_AMOUNT_FIT).
    includeFontPadding: false,
    marginTop: 2,
  },
  tabBarBackground: {
    position: "absolute",
    borderRadius: 36,
    borderCurve: "continuous",
    borderWidth: StyleSheet.hairlineWidth,
    shadowOffset: { width: 0, height: 5 },
    shadowRadius: 18,
    elevation: 10,
  },
});

const renderTabBarLabel = ({
  children,
  color,
}: {
  children: string;
  color: ColorValue;
}) => (
  <Text
    adjustsFontSizeToFit
    minimumFontScale={0.78}
    numberOfLines={1}
    style={[styles.tabBarLabel, { color }]}
  >
    {children}
  </Text>
);

type TabTitles = {
  home: string;
  accounts: string;
  transactions: string;
  reports: string;
  files: string;
};

type TabNavigatorProps = {
  theme: ColorTheme;
  titles: TabTitles;
};

/**
 * UIKit owns the iOS bar. On iOS 26 this is the system Liquid Glass tab bar;
 * older iOS releases receive their native translucent tab bar automatically.
 * Deliberately leave background, blur, shadow, sizing, and typography unset so
 * custom appearance values cannot cover or fight the system material.
 * Each tab's vertical scroll container uses useScrollToTop. Disable native
 * scroll discovery so wrapped lists and horizontal controls have one target.
 * UIKit lays the bar out in the native app's direction, which follows the
 * device language and ignores `I18nManager.forceRTL`, so a Persian app on an
 * English device kept Home at the left edge of an otherwise mirrored screen
 * (w22/009). The direction is therefore passed to the host from the live
 * layout, in both directions, as react-native-screens documents for `forceRTL`.
 */
function NativeTabNavigator({ theme, titles }: TabNavigatorProps): JSX.Element {
  const contentStyle = { backgroundColor: theme.white } as const;

  return (
    <NativeTabs
      tintColor={theme.primary}
      minimizeBehavior="onScrollDown"
      unstable_nativeProps={{ direction: isRtlLayout() ? "rtl" : "ltr" }}
    >
      <NativeTabs.Trigger
        name="index"
        contentStyle={contentStyle}
        disableScrollToTop
      >
        <NativeTabs.Trigger.Label>{titles.home}</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf={nativeTabIcons.index} />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger
        name="accounts"
        contentStyle={contentStyle}
        disableScrollToTop
      >
        <NativeTabs.Trigger.Label>{titles.accounts}</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf={nativeTabIcons.accounts} />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger
        name="transactions"
        contentStyle={contentStyle}
        disableScrollToTop
      >
        <NativeTabs.Trigger.Label>
          {titles.transactions}
        </NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf={nativeTabIcons.transactions} />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger
        name="reports"
        contentStyle={contentStyle}
        disableScrollToTop
      >
        <NativeTabs.Trigger.Label>{titles.reports}</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf={nativeTabIcons.reports} />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger
        name="ledger"
        contentStyle={contentStyle}
        disableScrollToTop
      >
        <NativeTabs.Trigger.Label>{titles.files}</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf={nativeTabIcons.ledger} />
      </NativeTabs.Trigger>
    </NativeTabs>
  );
}

type JavaScriptTabNavigatorProps = TabNavigatorProps & {
  bottomInset: number;
  themeName: string;
};

/** Android keeps the existing custom tab treatment and native haptic wrapper. */
function JavaScriptTabNavigator({
  bottomInset,
  theme,
  themeName,
  titles,
}: JavaScriptTabNavigatorProps): JSX.Element {
  return (
    <Tabs
      initialRouteName="index"
      screenOptions={{
        headerShown: false,
        // The bar is positioned over the screen, so every tab's content ends
        // above it: without this the bottom 80dp plus the navigation bar stayed
        // under the pill, and the last row and Transactions' Retry could not be
        // tapped (w21/606). iOS's native tabs inset their content themselves.
        sceneStyle: { paddingBottom: TAB_BAR_CONTENT_HEIGHT + bottomInset },
        tabBarButton: HapticTab,
        tabBarActiveTintColor: theme.primary,
        // Without an explicit inactive tint, react-navigation falls back to
        // its light-theme gray, which is unreadable on the dark tab bar.
        tabBarInactiveTintColor: theme.black80,
        tabBarShowLabel: true,
        tabBarLabel: renderTabBarLabel,
        tabBarInactiveBackgroundColor: "transparent",
        tabBarItemStyle: {
          minWidth: 0,
          marginHorizontal: 3,
          marginVertical: 7,
        },
        tabBarStyle: {
          position: "absolute",
          backgroundColor: "transparent",
          borderTopWidth: 0,
          borderTopColor: "transparent",
          elevation: 0,
          height: TAB_BAR_CONTENT_HEIGHT + bottomInset,
        },
        tabBarBackground: () => (
          <View
            pointerEvents="none"
            style={[
              StyleSheet.absoluteFill,
              styles.tabBarBackground,
              {
                top: TAB_BAR_PILL_INSET,
                right: TAB_BAR_SIDE_INSET,
                bottom: bottomInset + TAB_BAR_PILL_INSET,
                left: TAB_BAR_SIDE_INSET,
                backgroundColor: withAlpha(
                  theme.white,
                  themeName === "dark" ? 0.94 : 0.9,
                ),
                borderColor: withAlpha(theme.black40, 0.6),
                shadowColor: theme.nav01,
                shadowOpacity: themeName === "dark" ? 0.4 : 0.16,
              },
            ]}
          />
        ),
        // Native iOS tabs render eagerly, so the route components carry their
        // own focus-once guard. The JS navigator can retain its built-in lazy
        // mounting on Android.
        lazy: true,
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: titles.home,
          tabBarIcon: ({ color, focused }) => (
            <TabBarIcon route="index" color={color} focused={focused} />
          ),
        }}
      />
      <Tabs.Screen
        name="accounts"
        options={{
          title: titles.accounts,
          tabBarIcon: ({ color, focused }) => (
            <TabBarIcon route="accounts" color={color} focused={focused} />
          ),
        }}
      />
      <Tabs.Screen
        name="transactions"
        options={{
          title: titles.transactions,
          tabBarIcon: ({ color, focused }) => (
            <TabBarIcon route="transactions" color={color} focused={focused} />
          ),
        }}
      />
      <Tabs.Screen
        name="reports"
        options={{
          title: titles.reports,
          tabBarIcon: ({ color, focused }) => (
            <TabBarIcon route="reports" color={color} focused={focused} />
          ),
        }}
      />
      <Tabs.Screen
        name="ledger"
        options={{
          title: titles.files,
          tabBarIcon: ({ color, focused }) => (
            <TabBarIcon route="ledger" color={color} focused={focused} />
          ),
        }}
      />
    </Tabs>
  );
}

export function LedgerTabLayout({
  drawerData,
}: {
  drawerData?: LedgerDrawerData;
}) {
  const { colorTheme: theme, name: themeName } = useTheme();
  const insets = useSafeAreaInsets();
  const locale = useReactiveVar(localeVar);
  // `i18n.t` reads whatever locale is current, so the titles only need to be
  // recomputed when `localeVar` changes. State plus an effect did the same job
  // in two renders — and shipped the previous locale's titles in the first one.
  const tabTitles = useMemo(
    () => ({
      home: i18n.t("home"),
      accounts: i18n.t("accounts"),
      reports: i18n.t("reports"),
      files: i18n.t("files"),
      transactions: i18n.t("transactions"),
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [locale],
  );

  return (
    <LedgerDrawerProvider data={drawerData}>
      <SafeAreaView
        edges={["top"]}
        style={{ flex: 1, backgroundColor: theme.white }}
      >
        {Platform.OS === "ios" ? (
          <NativeTabNavigator theme={theme} titles={tabTitles} />
        ) : (
          <JavaScriptTabNavigator
            bottomInset={insets.bottom}
            theme={theme}
            themeName={themeName}
            titles={tabTitles}
          />
        )}
      </SafeAreaView>
    </LedgerDrawerProvider>
  );
}
