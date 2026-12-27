/** Separator between beancount account segments. */
export const SEGMENT_SEPARATOR = ":";

/**
 * Split an account into its parent path (separator included) and leaf segment,
 * so a row can dim the path and emphasize the part that identifies it.
 */
export function splitAccountLeaf(account: string): {
  parent: string;
  leaf: string;
} {
  const lastSeparator = account.lastIndexOf(SEGMENT_SEPARATOR);
  if (lastSeparator === -1) {
    return { parent: "", leaf: account };
  }
  return {
    parent: account.slice(0, lastSeparator + 1),
    leaf: account.slice(lastSeparator + 1),
  };
}

/** Leaf segment of a colon-delimited beancount account
 * (e.g. "Assets:Bank:Checking" → "Checking"). */
export function leafName(account: string): string {
  // Falls back to the whole account for a trailing separator, where the leaf
  // is empty ("Assets:" → "Assets:").
  return splitAccountLeaf(account).leaf || account;
}

/** Everything below the root (e.g. "Expenses:Food:Groceries" → "Food:Groceries").
 * Keeps the branch a row sits on, which `leafName` drops. */
export function dropRoot(account: string): string {
  const parts = account.split(SEGMENT_SEPARATOR);
  return parts.length > 1 ? parts.slice(1).join(SEGMENT_SEPARATOR) : account;
}

/** U+200B: a line may break here. */
const LINE_BREAK = "\u200b";

/** U+2060: a line does not break on either side of it. */
const WORD_JOINER = "\u2060";

/** The words of an account. A line may also break after a dash or a space
 * inside a component, as it does in a Latin one ("Eating-" / "Out"). */
const WORD = /[^:\p{Pd}\p{Zs}]+/gu;

/**
 * What is drawn on the character before it: combining marks and variation
 * selectors, the vowel and final of a decomposed Hangul syllable, zero-width
 * joiners, and the half-width voicing marks.
 */
const MARKS =
  "\\p{M}\\u1160-\\u11ff\\ud7b0-\\ud7ff\\u200c\\u200d\\uff9e\\uff9f";

/** One visible character. A joiner inside it would pull it apart. */
const CHARACTER = new RegExp(`[^${MARKS}][${MARKS}]*|[${MARKS}]+`, "gu");

/**
 * A character iOS breaks a line beside, though it is inside a word: Han, kana
 * and Hangul, the signs written with them ("ー", "・", "㈱") and full-width
 * letters and digits. By script and block, not `scx=Han`: that also holds the
 * middle dot of Catalan's "Col·legi".
 */
const WIDE = /[\u3001-\u33ff\uff01-\uff9f\p{sc=Han}\p{sc=Hang}]/u;

/**
 * The widest word held together, in columns: a wide character takes two, any
 * other one. Nine Han characters are what the narrowest row has room for on a
 * line: New Transaction's, beside the auto tag at the default size and at AX2.
 * A longer word breaks inside there whatever is done, and starting it on a line
 * of its own took that line from the name: a budget's title that had fitted its
 * three lines was cut.
 */
const HELD_COLUMNS = 18;

/** `word` with a joiner beside each wide character, so that no line breaks
 * inside it; unchanged without one, or when no line would hold it. */
function heldTogether(word: string): string {
  if (!WIDE.test(word)) return word;
  const characters = word.match(CHARACTER) ?? [];
  const wide = characters.map((character) => WIDE.test(character));
  const columns = characters.length + wide.filter(Boolean).length;
  if (columns > HELD_COLUMNS) return word;
  return characters
    .map((character, i) =>
      i > 0 && (wide[i - 1] || wide[i]) ? WORD_JOINER + character : character,
    )
    .join("");
}

/**
 * The account with a zero-width space after each separator, so a line breaks
 * between its components. At the largest text sizes an account is one unbroken
 * token and wrapped mid-word ("Assets:Bank:Checkin" / "g"); this wraps it as
 * "Assets:Bank:" / "Checking" (w21/627). iOS also breaks a line between any
 * two Han, kana or Hangul characters, so it filled the first line and never
 * needed the colon, "Expenses:Food:카" / "페": word joiners hold such a word
 * together (w23-routine/575). For drawing only, and only through
 * `accountLine`, which keeps the plain text beside it for assistive tech.
 */
export function breakableAccount(account: string): string {
  return account
    .replace(WORD, heldTogether)
    .split(SEGMENT_SEPARATOR)
    .join(SEGMENT_SEPARATOR + LINE_BREAK);
}

/** A line naming an account: what is drawn, and what assistive tech gets. */
export type AccountLine = { shown: string; spoken: string };

/**
 * `account` placed in a line by `format`, drawn with a break after each colon
 * (unless `breaks` is false) and spoken as it is written. A Text that drew
 * the breaks with no label of its own gave its drawn string to VoiceOver, a
 * braille display and Voice Control, a U+200B after every colon
 * (w23-routine/414). Draw it with `AccountText`, or hand the whole line to
 * `InlineError`.
 */
export function accountLine(
  account: string,
  format: (path: string) => string = (path) => path,
  breaks = true,
): AccountLine {
  return {
    shown: format(breaks ? breakableAccount(account) : account),
    spoken: format(account),
  };
}
