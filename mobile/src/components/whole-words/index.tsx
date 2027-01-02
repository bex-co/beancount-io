import type { ReactNode } from "react";
import {
  type StyleProp,
  StyleSheet,
  Text,
  type TextStyle,
  useWindowDimensions,
  View,
} from "react-native";
import { oneWordPerLine } from "./one-word-per-line";

const styles = StyleSheet.create({
  label: { flexGrow: 1 },
  // Drawn as wide as the label but next to nothing in the label's own width: the
  // margin takes back what the width adds. At -100% Yoga is asked for a width of
  // 0 at every layout and answers from its cache, so a name that wraps kept the
  // height of one line and lost its head.
  shown: { width: "100%", marginEnd: "-99%" },
  longestWord: { height: 0, overflow: "hidden", alignItems: "flex-start" },
});

type WholeWordsProps = {
  /** What `children` draws, as plain text. */
  text: string;
  /** The style `children` is drawn in, with no width or flex of its own. */
  style: StyleProp<TextStyle>;
  /** The label itself, one Text. */
  children: ReactNode;
};

/**
 * A label in a wrapping row (`flexWrap: "wrap"`) beside an amount. It asks for
 * the width of its longest word and takes all the amount leaves, so it wraps
 * between its words as a `flex: 1` label does, and the amount moves to a line
 * of its own where a word would not fit beside it.
 *
 * A `flex: 1` label asks for nothing: beside a long amount "Quarterly" broke
 * into "Quar" / "terly", and a budget on Home lost its name. Sized by its whole
 * content instead, a long account would send even a short amount to a new line
 * (w23-routine/591).
 *
 * The longest word is measured by an unseen copy with a word on each line. All
 * of it is layout: no state, so nothing moves after the first frame, and no
 * fixed flex basis for a live text-size change to leave behind (w23-routine/419).
 */
export function WholeWords({ text, style, children }: WholeWordsProps) {
  const { fontScale } = useWindowDimensions();
  return (
    <View style={styles.label}>
      <View style={styles.shown}>{children}</View>
      <View
        style={styles.longestWord}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        <Text key={`longest-word-${fontScale}`} style={style}>
          {oneWordPerLine(text)}
        </Text>
      </View>
    </View>
  );
}
