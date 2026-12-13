import { useEffect } from "react";
import {
  AccessibilityInfo,
  Platform,
  Text,
  useWindowDimensions,
  type TextStyle,
} from "react-native";
import type { StyleProp } from "react-native";
import type { AccountLine } from "@/common/account-util";

/**
 * An error shown under a field or a form. Android reads a live region when its
 * text changes; iOS has no such prop, so VoiceOver stayed silent when a save
 * was refused or an amount was unreadable (w21/354). The message is announced
 * there each time it changes.
 *
 * A message naming an account comes as an `accountLine`: its breaks are drawn,
 * and the label and the announcement get the plain text (w23-routine/414).
 */
export function InlineError({
  message,
  style,
  testID,
}: {
  message: string | AccountLine;
  style?: StyleProp<TextStyle>;
  testID?: string;
}) {
  const { fontScale } = useWindowDimensions();
  const { shown, spoken } =
    typeof message === "string" ? { shown: message, spoken: message } : message;
  useEffect(() => {
    if (Platform.OS === "ios")
      AccessibilityInfo.announceForAccessibility(spoken);
  }, [spoken]);
  return (
    <Text
      key={`error-${fontScale}`}
      style={style}
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
      accessibilityLabel={spoken}
      testID={testID}
    >
      {shown}
    </Text>
  );
}
