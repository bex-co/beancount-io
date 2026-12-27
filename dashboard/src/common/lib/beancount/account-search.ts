import { lowercaseSearchText } from "../lowercase-search-text";

/**
 * The Turkish dotted capital İ (U+0130) and dotless ı (U+0131), and the "i" +
 * combining dot a lowercase pass leaves, as a plain "i". Python's
 * `re.IGNORECASE`, which Fava uses, reads i, I, ı and İ as one letter; the `i`
 * flag keeps ı and İ apart (their case mapping is language-specific). Ported
 * from the ledger's `directive-filter.ts` (w21/569, w31-routine/279); keep the two in
 * step.
 */
function foldDottedI(text: string): string {
  return text.replace(/[\u0130\u0131]/gu, "i").replace(/i\u0307/gu, "i");
}

/** Arabic letters a Persian keyboard types another way, and alef with hamza or madda. */
const ARABIC_LETTER_FOLDS: Readonly<Record<string, string>> = {
  "\u064a": "\u06cc", // yeh → Farsi yeh
  "\u0649": "\u06cc", // alef maksura → Farsi yeh
  "\u0643": "\u06a9", // kaf → keheh
  "\u0629": "\u0647", // teh marbuta → heh
  "\u0623": "\u0627", // alef with hamza above → alef
  "\u0625": "\u0627", // alef with hamza below → alef
  "\u0622": "\u0627", // alef with madda → alef
};
const ARABIC_FOLDED_LETTER = /[\u064a\u0649\u0643\u0629\u0623\u0625\u0622]/gu;
/** Harakat, the superscript alef and the tatweel: written or not, one word. */
const ARABIC_MARK = /[\u064b-\u065f\u0670\u0640]/gu;
const ARABIC_DIGIT = /[\u0660-\u0669\u06f0-\u06f9]/gu;

/**
 * Arabic-script text as one spelling. Ported from the ledger's
 * `directive-filter.ts` (w21/785); keep the two in step.
 */
function foldArabicScript(text: string): string {
  if (!/[\u0600-\u06ff\u200c]/u.test(text)) return text;
  return text
    .replace(ARABIC_MARK, "")
    .replace(ARABIC_FOLDED_LETTER, (letter) => ARABIC_LETTER_FOLDS[letter]!)
    .replace(ARABIC_DIGIT, (digit) =>
      String(digit.charCodeAt(0) - (digit >= "\u06f0" ? 0x06f0 : 0x0660)),
    )
    .replace(/\u200c/gu, " ");
}

const FULL_WIDTH_ASCII = /[\uff01-\uff5e\u3000]/gu;
const HALF_WIDTH_KATAKANA = /[\uff61-\uff9f]+/gu;

/**
 * Full-width Latin and half-width katakana as their ordinary forms. Ported
 * from the ledger's `directive-filter.ts` (w21/912); keep the two in step.
 */
function foldWidth(text: string): string {
  return text
    .replace(FULL_WIDTH_ASCII, (char) =>
      char === "\u3000"
        ? " "
        : String.fromCharCode(char.charCodeAt(0) - 0xfee0),
    )
    .replace(HALF_WIDTH_KATAKANA, (run) => run.normalize("NFKC"));
}

/** The spelling and width folds used by the ledger's account filter. */
export function foldLedgerAccountFilter(text: string): string {
  return foldArabicScript(foldDottedI(foldWidth(text)));
}

const LATIN_ACCENTS = /(\p{Script=Latin})\p{Mark}+/gu;

/**
 * Text by keyboard spelling: case, width and Latin accents folded. A letter's
 * stroke stays, so Smart Import, which reads header names with this fold as
 * `bea import` does, never takes a Danish `Valør` (value date) for `valor`
 * (amount).
 */
export function foldAccents(text: string): string {
  return lowercaseSearchText(foldLedgerAccountFilter(text.normalize("NFC")))
    .normalize("NFD")
    .replace(LATIN_ACCENTS, "$1")
    .normalize("NFC");
}

/**
 * Letters whose stroke belongs to the letter, so Unicode does not split it
 * off, and the plain letter people type for them: Vietnamese and Croatian đ,
 * Polish ł, Danish and Norwegian ø, Maltese ħ, Northern Sámi ŧ, and Icelandic
 * ð, whose capital Ð looks the same as Đ. Mobile's `foldAccents` folds the
 * same letters (w23-routine/574).
 */
const STROKED_LETTERS: Readonly<Record<string, string>> = {
  đ: "d",
  ð: "d",
  ł: "l",
  ø: "o",
  ħ: "h",
  ŧ: "t",
};
const STROKED_LETTER = /[đðłøħŧ]/gu;

/** Match account suggestions by keyboard spelling while retaining each name's identity. */
export function foldAccountSearch(text: string): string {
  return foldAccents(text).replace(
    STROKED_LETTER,
    (letter) => STROKED_LETTERS[letter]!,
  );
}

function startsAccountSegment(name: string, search: string): boolean {
  return (
    search !== "" &&
    (name.startsWith(search) ||
      name.includes(`:${search}`) ||
      name.includes(`-${search}`))
  );
}

/** Rank literal and contiguous matches first, favoring segment starts within each tier. */
export function scoreAccountCompletion(
  search: string,
): (account: string) => number {
  const literalSearch = lowercaseSearchText(search).normalize("NFC");
  const foldedSearch = foldAccountSearch(search);
  const characters = Array.from(foldedSearch);

  return (account) => {
    const literalName = lowercaseSearchText(account).normalize("NFC");
    if (literalName === literalSearch) return 5;
    if (literalName.includes(literalSearch)) {
      return startsAccountSegment(literalName, literalSearch) ? 4.5 : 4;
    }
    if (!foldedSearch) return 0;

    const foldedName = foldAccountSearch(account);
    if (foldedName === foldedSearch) return 3;
    if (foldedName.includes(foldedSearch)) {
      return startsAccountSegment(foldedName, foldedSearch) ? 2.5 : 2;
    }

    // Abbreviations can skip letters. The query's punctuation and spacing
    // still belong to the match, so a colon stays an account separator.
    let start = 0;
    let next = 0;
    let bonus = 0;
    for (const character of characters) {
      const match = foldedName.indexOf(character, next);
      if (match === -1) return 0;
      if (next === 0) start = match;
      else if (match === next) bonus += 1;
      const previous = foldedName[match - 1];
      if (match === 0 || previous === ":" || previous === "-") bonus += 2;
      next = match + character.length;
    }
    // Prefer closer initials at equal quality. The fractional score keeps
    // even the strongest abbreviation below a folded contiguous match.
    return 1 + (bonus + 1 / (next - start)) / (3 * characters.length + 1);
  };
}
