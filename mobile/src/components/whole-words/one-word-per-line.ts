/**
 * A word with the colon or dash that ends its line. iOS breaks a line after
 * those, but not between a hyphen and a digit ("Qa-2026").
 */
const WORD = /(?:[^ :\p{Pd}]|\p{Pd}+(?=\p{Nd}))+[:\p{Pd}]*/gu;

/** An account or a phrase with each of its words on a line of its own, so that
 * a Text drawing it is as wide as the longest. */
export function oneWordPerLine(text: string): string {
  return text.match(WORD)?.join("\n") ?? text;
}
