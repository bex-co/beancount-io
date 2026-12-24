import { iconActionSize } from "@/common/theme/spacing";
import { useMemo, useRef, useState, type ReactNode } from "react";
import {
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { createPendingMenuAction } from "./pending-action";
import { MENU_SCREEN_MARGIN, menuWidth } from "./menu-width";
import { HeaderTapArea } from "@/components/header-tap-area";
import { fontSizes, fontWeights } from "@/common/theme";
import { useThemeStyle } from "@/common/hooks/use-theme-style";
import { useCloseOnLink } from "@/common/hooks/use-close-on-link";
import { ColorTheme } from "@/types/theme-props";
import { LEADING_TEXT_ALIGN } from "@/common/rtl";

export type MenuButtonItem = {
  label: string;
  testID?: string;
  /** Trailing glyph, drawn at the row's right edge. */
  icon?: ReactNode;
  onPress: () => void;
};

type MenuButtonProps = {
  /** The trigger glyph; the button around it is a 44pt hit target. */
  icon: ReactNode;
  accessibilityLabel: string;
  items: MenuButtonItem[];
  title?: string;
  description?: string;
  testID?: string;
};

const TRIGGER_HIT_SLOP = 8;

const getStyles = (theme: ColorTheme) =>
  StyleSheet.create({
    trigger: {
      alignItems: "center",
      justifyContent: "center",
      width: iconActionSize,
      height: iconActionSize,
    },
    triggerPressed: {
      opacity: 0.6,
    },
    backdrop: {
      flex: 1,
    },
    menu: {
      position: "absolute",
      borderRadius: 14,
      backgroundColor: theme.white,
      // Shadows read as nothing on a dark surface, so a hairline border does
      // the edge definition in both themes.
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.black20,
      shadowColor: theme.black,
      shadowOffset: { width: 0, height: 2 },
      shadowOpacity: 0.15,
      shadowRadius: 8,
      elevation: 4,
      overflow: "hidden",
    },
    header: {
      padding: 16,
      gap: 8,
    },
    title: {
      fontSize: fontSizes.lg,
      fontWeight: fontWeights.medium,
      color: theme.black,
      textAlign: LEADING_TEXT_ALIGN,
    },
    description: {
      fontSize: fontSizes.sm,
      lineHeight: 20,
      color: theme.black80,
      textAlign: LEADING_TEXT_ALIGN,
    },
    item: {
      flexDirection: "row",
      alignItems: "center",
      gap: 16,
      paddingVertical: 14,
      paddingHorizontal: 16,
    },
    itemPressed: {
      backgroundColor: theme.controlSelected,
    },
    itemDivider: {
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: theme.black20,
    },
    itemLabel: {
      flex: 1,
      fontSize: fontSizes.lg,
      color: theme.black,
      textAlign: LEADING_TEXT_ALIGN,
    },
  });

/**
 * An icon button that drops a right-aligned menu beneath itself.
 *
 * Built for the header action slot: the popover is measured off the trigger in
 * window coordinates, so it stays pinned to the button on any screen width.
 */
export const MenuButton = ({
  icon,
  accessibilityLabel,
  items,
  title,
  description,
  testID,
}: MenuButtonProps): JSX.Element => {
  const styles = useThemeStyle(getStyles);
  // Read live window dimensions so an open popover widens and re-anchors on a
  // live Dynamic Type change, and key only its Text labels on fontScale so iOS
  // re-measures them without unmounting the Modal or pending action queue
  // (w23-routine/253).
  const {
    width: screenWidth,
    height: screenHeight,
    fontScale,
  } = useWindowDimensions();
  const anchorRef = useRef<View>(null);
  const [visible, setVisible] = useState(false);
  const [anchor, setAnchor] = useState({
    x: 0,
    y: 0,
    width: 0,
    height: 0,
  });
  // A tapped row's callback waits here until the menu is actually off screen.
  const pending = useMemo(() => createPendingMenuAction(), []);

  const popoverWidth = menuWidth({
    hasTitle: Boolean(title),
    screenWidth,
    fontScale,
  });
  const top = Math.min(anchor.y + anchor.height + 4, screenHeight / 2);
  const menuPos = {
    top,
    right: Math.max(
      MENU_SCREEN_MARGIN,
      Math.min(
        screenWidth - (anchor.x + anchor.width),
        screenWidth - popoverWidth - MENU_SCREEN_MARGIN,
      ),
    ),
    width: popoverWidth,
    maxHeight: screenHeight - top - 48,
  };

  const openMenu = () => {
    anchorRef.current?.measureInWindow((x, y, width, height) => {
      setAnchor({ x, y, width, height });
      setVisible(true);
    });
  };

  /** Dismissal without a choice — the backdrop or the hardware back button. */
  const cancelMenu = () => {
    pending.cancel();
    setVisible(false);
  };
  useCloseOnLink(visible, cancelMenu);

  const selectItem = (item: MenuButtonItem) => {
    pending.select(item.onPress);
    setVisible(false);
    // iOS runs it from `onDismiss`, once the modal's view controller is really
    // gone — presenting a share sheet or a picker from a controller that is
    // still dismissing does nothing at all. Android's Modal never calls
    // `onDismiss`, so there the close and the action stay in one turn.
    if (Platform.OS !== "ios") {
      pending.flush();
    }
  };

  return (
    <View ref={anchorRef} collapsable={false}>
      <Pressable
        testID={testID}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        accessibilityState={{ expanded: visible }}
        style={({ pressed }) => [
          styles.trigger,
          pressed && styles.triggerPressed,
        ]}
        onPress={openMenu}
        hitSlop={TRIGGER_HIT_SLOP}
      >
        {icon}
        <HeaderTapArea hitSlop={TRIGGER_HIT_SLOP} />
      </Pressable>

      <Modal
        visible={visible}
        transparent
        animationType="none"
        onRequestClose={cancelMenu}
        onDismiss={pending.flush}
      >
        <View style={styles.backdrop} accessibilityViewIsModal>
          <Pressable
            style={StyleSheet.absoluteFill}
            accessible={false}
            importantForAccessibility="no"
            onPress={cancelMenu}
          />
          <View
            style={[styles.menu, menuPos]}
            onAccessibilityEscape={cancelMenu}
          >
            <ScrollView bounces={false}>
              {title ? (
                <View style={styles.header}>
                  <Text
                    key={`title-${fontScale}`}
                    accessibilityRole="header"
                    style={styles.title}
                  >
                    {title}
                  </Text>
                  {description ? (
                    <Text
                      key={`description-${fontScale}`}
                      style={styles.description}
                    >
                      {description}
                    </Text>
                  ) : null}
                </View>
              ) : null}
              {items.map((item, i) => (
                <Pressable
                  key={item.label}
                  testID={item.testID}
                  accessibilityRole="button"
                  // The icon is a glyph in a Text node, which iOS adds to the
                  // name ("Enter new transaction, <glyph>, button"): the label
                  // is the name and the icon is hidden (w21/558).
                  accessibilityLabel={item.label}
                  style={({ pressed }) => [
                    styles.item,
                    (i > 0 || !!title) && styles.itemDivider,
                    pressed && styles.itemPressed,
                  ]}
                  onPress={() => selectItem(item)}
                >
                  <Text key={`item-${i}-${fontScale}`} style={styles.itemLabel}>
                    {item.label}
                  </Text>
                  {item.icon ? (
                    <View
                      accessibilityElementsHidden
                      importantForAccessibility="no-hide-descendants"
                    >
                      {item.icon}
                    </View>
                  ) : null}
                </Pressable>
              ))}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </View>
  );
};
