import type { ReactNode } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

const styles = StyleSheet.create({
  page: { flex: 1 },
  above: { flexGrow: 1 },
  content: { flexShrink: 1, alignItems: "center", paddingHorizontal: 32 },
  // As tall as the room above, so the state is centered on the whole screen;
  // it gives that up before any text has to scroll.
  below: { flexGrow: 1, flexShrink: 10000 },
  // Wider than the text, to keep the scroll bar off it.
  text: {
    alignSelf: "stretch",
    marginHorizontal: -16,
    flexGrow: 0,
    flexShrink: 1,
  },
  textContent: { alignItems: "center", paddingHorizontal: 16 },
});

/**
 * A state of Scan Receipt that is all text and buttons. It is centered on the
 * whole screen while that keeps it clear of the ledger's name, which ends at
 * `top`, and otherwise starts right below the name. Large text or a long name
 * can leave less room than it needs: then its `CenteredText` scrolls and its
 * buttons stay on screen.
 */
export const CenteredState = ({
  top,
  gap,
  children,
}: {
  top: number;
  gap: number;
  children: ReactNode;
}): JSX.Element => {
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.page, { paddingTop: top }]}>
      <View style={styles.above} />
      <View style={[styles.content, { gap }]}>{children}</View>
      <View
        style={[
          styles.below,
          { flexBasis: top, minHeight: insets.bottom + 16 },
        ]}
      />
    </View>
  );
};

/** The part of a `CenteredState` that scrolls when there is no room for it. */
export const CenteredText = ({
  gap,
  children,
}: {
  gap?: number;
  children: ReactNode;
}): JSX.Element => (
  <ScrollView
    style={styles.text}
    contentContainerStyle={[styles.textContent, { gap }]}
    alwaysBounceVertical={false}
    indicatorStyle="white"
  >
    {children}
  </ScrollView>
);
