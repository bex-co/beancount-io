import { useRef } from "react";
import {
  Keyboard,
  TextInput,
  useWindowDimensions,
  type ScrollView,
} from "react-native";

/** The space iOS leaves between a field and the keyboard that opens for it. */
const FIELD_GAP = 15;

/**
 * Props for a form's `ScrollView` that keep the field being typed in on screen
 * when the text size changes around it. iOS scrolls to that field only when
 * the keyboard moves: not at all for a size picked in Control Center, and
 * before the rows have grown for one picked in Settings, so the field ended up
 * under the keyboard and typing did not bring it back (w23-routine/500).
 */
export function useFocusedFieldInView() {
  const { fontScale } = useWindowDimensions();
  const ref = useRef<ScrollView>(null);
  const placedAt = useRef(fontScale);

  const onContentSizeChange = () => {
    // Once per text size: a form that grows for another reason, such as a new
    // posting, stays where the user scrolled it.
    if (placedAt.current === fontScale) return;
    placedAt.current = fontScale;
    const form = ref.current?.getNativeScrollRef();
    const field = TextInput.State.currentlyFocusedInput();
    if (!form || !field) return;
    // 0 while the keyboard is away with the app in the background.
    const keyboardTop = Keyboard.metrics()?.screenY || Infinity;
    field.measureLayout(
      form,
      (_x, y, _width, height) =>
        form.measureInWindow((_formX, top, _formWidth, formHeight) =>
          field.measureInWindow((_fieldX, fieldTop) => {
            const bottom = Math.min(top + formHeight, keyboardTop);
            if (fieldTop >= top && fieldTop + height <= bottom) return;
            ref.current?.scrollTo({
              y: Math.max(0, y + height + FIELD_GAP - (bottom - top)),
              animated: false,
            });
          }),
        ),
      // The field is on a screen over this form, not in it.
      () => {},
    );
  };

  return {
    ref,
    onContentSizeChange,
    // iOS also takes a tap on a header button, or beside one, for its
    // scroll-to-top: Done on an unfinished form left the field to fix under
    // the keyboard (w23-routine/503). The status-bar tap goes with it.
    scrollsToTop: false,
  };
}
