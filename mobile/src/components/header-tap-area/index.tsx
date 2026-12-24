import { Platform, StyleSheet } from "react-native";
import { PureNativeButton } from "react-native-gesture-handler";

/**
 * Covers a header button, inside its Pressable, so that a tap on the button
 * does not also scroll the page to its top.
 *
 * iOS scrolls to the top for a tap anywhere in a navigation bar, or in the top
 * 64 pt of a screen without one, unless the touched view is in a `UIControl`.
 * A Pressable is a plain view. Gesture-handler's button is a `UIControl`: it
 * takes the touch natively, and the press, the name and the state stay with
 * the Pressable around it. The status-bar tap keeps working (w23-routine/503).
 */
export const HeaderTapArea = ({ hitSlop = 0 }: { hitSlop?: number }) =>
  Platform.OS === "ios" ? (
    <PureNativeButton style={[StyleSheet.absoluteFill, { margin: -hitSlop }]} />
  ) : null;
