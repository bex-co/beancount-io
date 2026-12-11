import {
  parseTypedAmount,
  type AnnotatedAmount,
} from "@/common/lib/beancount/typed-amount";
import { formatPostingAmount, parsePostingAmount } from "./posting-amount";

/** Resolve the reader's amount tokens before giving the form ledger notation. */
export function readTypedPostingAmount(
  text: string,
  commaDecimal: boolean,
  choices: readonly string[] = [],
): AnnotatedAmount | null {
  const pending: { token: string; grouped: string; decimal: string }[] = [];
  let nextChoice = 0;
  const posting = parsePostingAmount(text, (token) => {
    const reading = parseTypedAmount(token, commaDecimal);
    if (reading.kind === "decimal") return reading.decimal;
    if (reading.kind !== "ambiguous") return null;
    const chosen = choices[nextChoice++];
    if (chosen !== undefined) return chosen;
    pending.push({
      token: token.trim(),
      grouped: reading.grouped,
      decimal: reading.decimal,
    });
    return reading.decimal;
  });
  if (
    !posting ||
    !(posting.currency || posting.cost || posting.price || posting.totalPrice)
  )
    return null;
  const ambiguity = pending[0];
  if (ambiguity) {
    return {
      kind: "ambiguous",
      ...ambiguity,
      choose: (reading) =>
        readTypedPostingAmount(text, commaDecimal, [...choices, reading]),
    };
  }
  return {
    kind: "annotation",
    notation: formatPostingAmount(posting, posting.currency),
  };
}
