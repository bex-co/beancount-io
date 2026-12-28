import React from "react";
import {
  StyleSheet,
  Text,
  TouchableHighlight,
  useWindowDimensions,
} from "react-native";
import DateTimePicker, {
  IOSNativeProps,
} from "@react-native-community/datetimepicker";
import { useCalendars } from "expo-localization";
import RNDateTimePickerModal, {
  CustomCancelButtonPropTypes,
  CustomConfirmButtonPropTypes,
  ReactNativeModalDateTimePickerProps,
} from "react-native-modal-datetime-picker";
import { useReactiveVar } from "@apollo/client";
import { getFormatDate } from "@/common/format-util";
import { useTheme } from "@/common/theme";
import { localeVar } from "@/common/vars";
import { useTranslations } from "@/common/hooks/use-translations";
import { useReduceMotion } from "@/common/hooks/use-reduce-motion";
import { useCloseOnLink } from "@/common/hooks/use-close-on-link";

/**
 * Holds the sheet still when Reduce Motion is on. The library's own `Modal`
 * slides the sheet up and fades its backdrop in with a 300 ms `Animated.timing`
 * and has no duration prop, but it lists `modalStyleIOS` after the animated
 * `translateY` and `backdropStyleIOS` after the animated opacity, so these
 * replace both with their resting values (0.4 is the library's backdrop
 * opacity). The sheet then appears in place, and on Cancel or Confirm it stays
 * put for the library's 300 ms and disappears without moving.
 */
const sheetAtRestIOS: Pick<
  ReactNativeModalDateTimePickerProps,
  "modalStyleIOS" | "backdropStyleIOS"
> = {
  modalStyleIOS: { transform: [{ translateY: 0 }] },
  backdropStyleIOS: { opacity: 0.4 },
};

const styles = StyleSheet.create({
  // The native wheel sets its own width (330 pt, in a 370 pt card on an iPhone
  // 17e) and the library's container only stretches its children, so without
  // this the wheel stands at the card's leading edge (w23-routine/498).
  wheel: { alignSelf: "center" },
  pickedDate: {
    paddingTop: 16,
    paddingHorizontal: 10,
    textAlign: "center",
    fontSize: 20,
    fontWeight: "600",
    fontVariant: ["tabular-nums"],
  },
});

/**
 * The wheel under the date it stands on, written as the fields write it.
 *
 * `UIDatePicker` follows the phone's calendar, not its `locale`, and the native
 * package has no prop for it: in a Thai region the wheel reads 2569 for
 * 2026-12-24, in an Iranian one 3 Dey 1405 (w23-routine/493). A calendar inside
 * the locale (`-u-ca-gregory`, `@calendar=gregorian`) changes nothing. `value`
 * is what the library hands to `onConfirm`, so this line is the date Confirm
 * saves.
 */
const WheelUnderLedgerDate: React.FC<IOSNativeProps> = (props) => {
  const { colorTheme } = useTheme();
  const { fontScale } = useWindowDimensions();
  return (
    <>
      <Text
        key={`picked-${fontScale}`}
        style={[styles.pickedDate, { color: colorTheme.text01 }]}
        numberOfLines={1}
        adjustsFontSizeToFit
      >
        {getFormatDate(props.value)}
      </Text>
      <DateTimePicker {...props} />
    </>
  );
};

/** Shared action-card sizing: grows with Dynamic Type instead of clipping labels. */
const actionButtonStyles = StyleSheet.create({
  button: {
    borderRadius: 13,
    minHeight: 57,
    justifyContent: "center",
    paddingVertical: 10,
  },
  label: {
    paddingHorizontal: 10,
    textAlign: "center",
    fontSize: 20,
    fontWeight: "600",
  },
});

/**
 * The library renders the cancel button as its own separate card and paints it
 * with a hard-coded near-black background (#0E0E0E) in dark mode. On our
 * Charcoal page that card is indistinguishable from the backdrop, so it "blends
 * in". Repaint it with the elevated-surface token so it reads as a raised card,
 * matching the picker card above it. Layout metrics mirror the library defaults
 * so nothing shifts at the default text size.
 */
const ThemedCancelButton: React.FC<CustomCancelButtonPropTypes> = ({
  onPress,
  label,
}) => {
  const { colorTheme } = useTheme();
  const { fontScale } = useWindowDimensions();
  return (
    <TouchableHighlight
      style={[
        actionButtonStyles.button,
        { backgroundColor: colorTheme.controlFill },
      ]}
      underlayColor={colorTheme.controlSelected}
      onPress={onPress}
      accessible
      accessibilityRole="button"
      accessibilityLabel={label}
    >
      <Text
        key={`cancel-${fontScale}`}
        style={[actionButtonStyles.label, { color: colorTheme.primary }]}
      >
        {label}
      </Text>
    </TouchableHighlight>
  );
};

/** Confirm uses the same adaptive card as cancel — the library default is height 57. */
const ThemedConfirmButton: React.FC<CustomConfirmButtonPropTypes> = ({
  onPress,
  label,
}) => {
  const { colorTheme } = useTheme();
  const { fontScale } = useWindowDimensions();
  return (
    <TouchableHighlight
      style={[
        actionButtonStyles.button,
        {
          backgroundColor: colorTheme.controlFill,
          borderTopWidth: StyleSheet.hairlineWidth,
          borderTopColor: colorTheme.controlBorder,
        },
      ]}
      underlayColor={colorTheme.controlSelected}
      onPress={onPress}
      accessible
      accessibilityRole="button"
      accessibilityLabel={label}
    >
      <Text
        key={`confirm-${fontScale}`}
        style={[actionButtonStyles.label, { color: colorTheme.primary }]}
      >
        {label}
      </Text>
    </TouchableHighlight>
  );
};

/**
 * App-wide date picker.
 *
 * Wraps `react-native-modal-datetime-picker` so every caller gets a consistent,
 * on-theme picker:
 * - `locale` is the app's own language, so the month names match the translated
 *   screen around the picker. `UIDatePicker` takes month names and column order
 *   from the same locale, so the order follows the language too (Day → Month →
 *   Year in German); pinning one pins the other. Stored dates are ISO
 *   `YYYY-MM-DD` either way.
 * - The confirm and cancel labels are the app's translated strings; the
 *   library's own defaults are English.
 * - Dark mode is driven by our own theme (`themeVar`) rather than the OS
 *   appearance, so the picker never mismatches an in-app theme override.
 * - The picker card and cancel button use the elevated-surface token, so the
 *   modal stands clear of the near-black page instead of merging into it.
 * - On a phone whose calendar is not Gregorian, the ledger date being picked is
 *   written above the wheel (`WheelUnderLedgerDate`).
 * - With Reduce Motion on, the sheet appears in place instead of sliding up
 *   (`sheetAtRestIOS`).
 *
 * Accepts every prop of the underlying modal; explicit props win over the
 * defaults above.
 */
export const DatePickerModal: React.FC<ReactNativeModalDateTimePickerProps> = (
  props,
) => {
  const { colorTheme, name } = useTheme();
  const locale = useReactiveVar(localeVar);
  const { t } = useTranslations();
  const reduceMotion = useReduceMotion();
  // Only "gregory" counts: `expo-localization` reports a calendar it does not
  // know (iOS 26 added eleven) as "iso8601".
  const gregorian = useCalendars()[0].calendar === "gregory";
  useCloseOnLink(props.isVisible === true, props.onCancel);
  return (
    <RNDateTimePickerModal
      locale={locale || undefined}
      confirmTextIOS={t("confirm")}
      cancelTextIOS={t("cancel")}
      isDarkModeEnabled={name === "dark"}
      buttonTextColorIOS={colorTheme.primary}
      pickerContainerStyleIOS={{ backgroundColor: colorTheme.controlFill }}
      customCancelButtonIOS={ThemedCancelButton}
      customConfirmButtonIOS={ThemedConfirmButton}
      customPickerIOS={gregorian ? undefined : WheelUnderLedgerDate}
      pickerComponentStyleIOS={styles.wheel}
      {...(reduceMotion ? sheetAtRestIOS : {})}
      {...props}
    />
  );
};
