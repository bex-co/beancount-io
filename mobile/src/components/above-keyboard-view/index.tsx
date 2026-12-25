import { useLayoutEffect, useState, type ReactNode } from "react";
import {
  Keyboard,
  Platform,
  View,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import { useHeaderHeight } from "expo-router/react-navigation";

/**
 * The body of a pushed screen, ending where the iOS keyboard begins.
 *
 * The header's height comes from the stack: iOS 27 draws a 54 pt bar, and the
 * app counted 44. The stack starts from 44 too and corrects it once the bar is
 * laid out, which on a screen that opens with its field focused is usually
 * after the keyboard's event. React Native's `KeyboardAvoidingView`
 * does not work its padding out again for a new offset, so with it the last
 * 10 pt of a long narration stay under the keyboard. Here the padding follows
 * from the header, the body and the keyboard, whichever comes last
 * (w23-routine/508).
 */
export function AboveKeyboardView({
  style,
  children,
}: {
  style?: StyleProp<ViewStyle>;
  children: ReactNode;
}): JSX.Element {
  const headerHeight = useHeaderHeight();
  const [bodyEnd, setBodyEnd] = useState(0);
  const [keyboardTop, setKeyboardTop] = useState<number>();

  useLayoutEffect(() => {
    if (Platform.OS !== "ios") return;
    let top: number | undefined;
    const move = (next: number | undefined) => {
      top = next;
      setKeyboardTop(next);
    };
    const subscriptions = [
      Keyboard.addListener("keyboardWillShow", (event) => {
        const next = event.endCoordinates.screenY;
        // An animation set up for no change would play on a later one.
        if (next === top) return;
        Keyboard.scheduleLayoutAnimation(event);
        move(next);
      }),
      Keyboard.addListener("keyboardWillHide", () => move(undefined)),
    ];
    return () => subscriptions.forEach((subscription) => subscription.remove());
  }, []);

  // iOS can report 0 with Prefer Cross-Fade Transitions on: no place at all.
  const covered = keyboardTop
    ? Math.max(0, headerHeight + bodyEnd - keyboardTop)
    : 0;

  return (
    <View
      style={[style, { paddingBottom: covered }]}
      onLayout={({ nativeEvent: { layout } }) =>
        setBodyEnd(layout.y + layout.height)
      }
    >
      {children}
    </View>
  );
}
