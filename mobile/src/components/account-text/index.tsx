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
  ...props
}: AccountTextProps) {
  const { shown, spoken } = accountLine(account, format, breaks);
  return (
    <Text {...props} accessibilityLabel={spoken}>
      {shown}
    </Text>
  );
}
