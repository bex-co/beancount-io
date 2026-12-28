/**
 * Latin letters with their accents taken off, one unit for one, for matching
 * account names: "cafe" finds `Expenses:Café`, "epargne" `Assets:Épargne`, and
 * "isbank" `İşBank` (w21/929). A character folds only when its canonical
 * decomposition is a base letter and combining marks, and the base takes the
 * character's length, so every index into the text stays where it was. Hangul
 * syllables, which also decompose, and anything without a base are left alone.
 * Only Latin letters fold: a Cyrillic "й" is not an "и" with an accent, and
 * folding it merged distinct names (w21/972). The letters of
 * `STROKED_LETTERS` fold too, though they have no decomposition.
 *
 * Import-free so the unit runner can load it.
 */
const COMBINING_MARKS = /^[̀-ͯ]+$/u;
const LATIN = /^\p{Script=Latin}$/u;

/**
 * Letters whose stroke belongs to the letter, so Unicode does not split it
 * off, and the plain letter people type for them: "dien nuoc" missed
 * `Điện-nước` and the picker offered to create it again (w23-routine/574).
 * Vietnamese and Croatian đ, Polish ł, Danish and Norwegian ø, Maltese ħ,
 * Northern Sámi ŧ, and Icelandic ð, typed d and written Ð, which looks the same
 * as Đ. One letter for one: ß, æ, œ and þ stand for two. The dotless ı is
 * `foldDottedI`'s. The dashboard's account search folds the same letters.
 */
const STROKED_LETTERS: Readonly<Record<string, string>> = {
  đ: "d",
  Đ: "D",
  ð: "d",
  Ð: "D",
  ł: "l",
  Ł: "L",
  ø: "o",
  Ø: "O",
  ħ: "h",
  Ħ: "H",
  ŧ: "t",
  Ŧ: "T",
};

export function foldAccents(text: string): string {
  // eslint-disable-next-line no-control-regex
  if (/^[\x00-\x7f]*$/.test(text)) return text;
  let folded = "";
  for (const char of text.normalize("NFC")) {
    const decomposed = char.normalize("NFD");
    const base = String.fromCodePoint(decomposed.codePointAt(0)!);
    const letter =
      decomposed.length > base.length &&
      base.length === char.length &&
      LATIN.test(base) &&
      COMBINING_MARKS.test(decomposed.slice(base.length))
        ? base
        : char;
    folded += STROKED_LETTERS[letter] ?? letter;
  }
  return folded;
}
