import { Text, type TextProps } from "react-native";
import { accountLine } from "@/common/account-util";

type AccountTextProps = Omit<TextProps, "children" | "accessibilityLabel"> & {
  /** The account as it is written, colons and all. */
  account: string;
  /** Places the account in its line: `isolateAccountPath`, a sentence. */
  format?: (path: string) => string;
  /** Draws the account unbroken when false (a row's one-line size). */
  breaks?: boolean;
};

/**
 * Room for the last line. Yoga rounds a text's top and bottom to whole pixels
 * separately, and far down a page their float error could leave the frame one
 * pixel short of the text. iOS then drops the last line, and a head cut lands
 * on the line above it: `…es:Food:Eating-Out` over an empty line
 * (w23-routine/579). Yoga rounds the bottom up, never down, once the height is
 * no whole number of pixels, which this padding sees to at 2x and 3x.
 */
const LAST_LINE_ROOM = { paddingBottom: 0.1 };

/**
 * An account drawn with a break after each colon, so it wraps between its
 * components and never inside one (w21/627), and labelled without the breaks.
 * Every drawing of `breakableAccount` goes through here or `InlineError`: a
 * Text that drew the breaks with no label of its own gave VoiceOver, a braille
 * display and Voice Control a U+200B after every colon (w23-routine/414). The
 * label stands on the Text itself, so a button around it that names itself
 * from its children reads the plain account too.
 */
export function AccountText({
  account,
  format,
  breaks = true,
  style,
  ...props
}: AccountTextProps) {
  const { shown, spoken } = accountLine(account, format, breaks);
  return (
    <Text
      {...props}
      style={[style, LAST_LINE_ROOM]}
      accessibilityLabel={spoken}
    >
      {shown}
    </Text>
  );
}
