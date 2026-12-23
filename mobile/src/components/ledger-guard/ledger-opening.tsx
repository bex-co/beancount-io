import { type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { Stack } from "expo-router";
import { useTheme } from "@/common/theme";
import { LedgerDrawerHeader } from "@/components/ledger-drawer/ledger-drawer-header";
import { LoadingTile } from "@/components/loading-tile";

const ROW_WIDTHS = [220, 160, 260, 190, 140, 240];

const styles = StyleSheet.create({
  fill: { flex: 1 },
  row: { paddingHorizontal: 16, paddingVertical: 14 },
});

type LedgerOpeningProps = {
  /** The page's title. Left out, the route's own stays. */
  title?: string;
  /** A tab draws its own header; every other page has the navigator's. */
  tab?: boolean;
  /** The page's first-load skeleton. */
  children?: ReactNode;
};

/**
 * What `LedgerGuard` shows for a page whose ledger a link is still opening: the
 * page's title and skeleton, with no figure, action or request of any ledger.
 */
export function LedgerOpening({
  title,
  tab = false,
  children,
}: LedgerOpeningProps): JSX.Element {
  const theme = useTheme().colorTheme;
  return (
    <View
      testID="ledger-opening"
      style={[styles.fill, { backgroundColor: theme.white }]}
    >
      {tab ? (
        <LedgerDrawerHeader title={title ?? ""} />
      ) : (
        // Options merge into what the page had set, so its actions go too. It
        // sets its own again when it comes back.
        <Stack.Screen
          options={{
            ...(title === undefined ? {} : { title }),
            headerRight: () => null,
          }}
        />
      )}
      {/* Inert: a skeleton may include the page's own pills or search field. */}
      <View
        style={styles.fill}
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        {children ??
          ROW_WIDTHS.map((width) => (
            <View key={width} style={styles.row}>
              <LoadingTile height={16} width={width} />
            </View>
          ))}
      </View>
    </View>
  );
}
