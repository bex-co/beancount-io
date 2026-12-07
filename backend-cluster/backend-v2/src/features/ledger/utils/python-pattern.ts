/**
 * A pattern read as Python's `re` reads a `str` pattern, written out as a
 * JavaScript pattern that matches the same text (w31-routine/278).
 *
 * Fava compiles every filter value with `re.compile(value, re.IGNORECASE)`
 * (`fava/core/filter_parser.py` `Match`) and compares the value as plain text
 * when Python refuses it. JavaScript reads the same characters differently:
 * its `\w`, `\d` and `\b` know only ASCII, so `\bcafé\b` found nothing and
 * `\bcaf\b` found "Café"; `\A` and `\Z` are the letters A and Z; `{,3}` is
 * text; `(?#…)` is an error. So the pattern is parsed here the way Python
 * 3.12's `re/_parser.py` parses it — the same tokens, the same errors, the
 * same widths — and written for the flags {@link PATTERN_FLAGS}:
 *
 *  - `\w` as `[\p{L}\p{N}_]` (Python's `str.isalnum()` or `_`), `\d` as
 *    `\p{Nd}`, `\s` as Python's whitespace, and their negations, inside a
 *    class too (`[^\W\d]` is a letter);
 *  - `\b` and `\B` as lookarounds on that word class (`\B` never matches empty
 *    text, as in Python 3.12); `\A` as `^`, `\Z` as `$`; `^`, `$` and `.` as
 *    Python reads them with and without `(?m)` and `(?s)` (`$` also before a
 *    final newline, `.` across `\r`);
 *  - `i`, `I`, `ı` and `İ` as one letter, as Python's case folding pairs
 *    them, also escaped and inside a class or a range (w31-routine/279);
 *  - `{,n}` as `{0,n}`; `(?#…)`, and the spaces and `#` comments of `(?x)`,
 *    dropped; `(?P<n>…)`, `(?P=n)` and `\1` as numbered groups and
 *    references; an escape Python reads as its character (`\&`, `\-`, `\é`)
 *    as that character; `\x`, `\u`, `\U` and octal escapes as code points.
 *
 * Beancount's `onecommodity` and `check_commodity` plugins compile their
 * patterns with `re.compile(pattern)`, where case counts. Asked for that
 * (`ignoreCase: false`), the port writes a pattern for the flags `u` alone:
 * `i`, `I`, `ı` and `İ` are four letters, and a part `(?i)` or `(?i:…)` sets
 * ignoring case lists every character Python's ignore-case reads as each
 * one it holds — those with the same lowercase, and the ones
 * `re/_casefix.py` pairs with that lowercase — so `(?i:k)` also reads `K`
 * and the Kelvin sign U+212A, and `(?-i:…)` inside it counts case again
 * (w31-routine/317).
 *
 * A pattern Python refuses throws {@link PythonPatternError}: Fava then matches
 * a filter value as plain text, and so does the ledger's `filter` expression,
 * while both packages refuse an `account` value, as `bea report` does
 * (w31-routine/280, w31-routine/281). A construct JavaScript cannot match as Python does
 * throws {@link UnsupportedPatternError}, which the caller answers as bad input
 * instead of matching other text:
 * ASCII mode `(?a)`, a case-sensitive group `(?-i:…)` (Node 22 has no pattern
 * modifiers), `\N{…}` (no Unicode name table here), a conditional group, an
 * atomic group, a possessive repeat, a repeat count Python overflows on, and a
 * reference to a group that may not have matched there — inside a repeat that
 * may run no times, an alternative or a negative lookaround — which JavaScript
 * reads as empty text and Python as no match. Where case counts, so is a
 * reference inside a part that ignores it, which Python compares ignoring case.
 *
 * Two known deviations come from the engines' Unicode data, not the syntax:
 * JavaScript's case folding under `i` counts U+0345 (combining ypogegrammeni,
 * which folds to ι) as a word character, and its newer Unicode version knows
 * letters, digits and cases Python 3.12's 15.0 does not.
 *
 * Two packages read patterns so, and packages share no code, so each keeps
 * this file, byte for byte: the ledger service
 * (`backend-cluster/ledger/src/foundation/rustledger/`) for the `filter`
 * expression, the `account` argument of the journal and the statements, and
 * the `onecommodity` and `check_commodity` configs, and
 * backend-v2 (`backend-cluster/backend-v2/src/features/ledger/utils/`) for the
 * `account` argument of the register, the holdings and the capital gains,
 * which it computes itself (w31-routine/280). Change both copies in one commit: each
 * package's `python-pattern.test.ts` fails when they differ, and runs the
 * table in its `__tests__/python-pattern-cases.ts`, also kept identical,
 * through its own copy.
 */

/** The flags a translated pattern is compiled with. */
export const PATTERN_FLAGS = "iu";

/** Python's `re` refuses the pattern; Fava then compares it as plain text. */
export class PythonPatternError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = "PythonPatternError";
  }
}

/**
 * A construct with no faithful JavaScript form. The message completes a
 * sentence about the pattern ("Filter pattern …", "Account filter '…' …"): it
 * names the construct and what to write instead.
 */
export class UnsupportedPatternError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = "UnsupportedPatternError";
  }
}

/** Python `str.isalnum()` or `_`, as a JavaScript class. */
const WORD = String.raw`[\p{L}\p{N}_]`;
const WORD_ITEMS = String.raw`\p{L}\p{N}_`;
/** Python's `str.isspace()`: `\s` for a `str` pattern. */
const SPACE_ITEMS = String.raw`\t-\r\x1c-\x20\x85\xa0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000`;
/** Every other character: `\S` inside a class. */
const NOT_SPACE_ITEMS = String.raw`\x00-\x08\x0e-\x1b\x21-\x84\x86-\x9f\xa1-\u167f\u1681-\u1fff\u200b-\u2027\u202a-\u202e\u2030-\u205e\u2060-\u2fff\u3001-\u{10ffff}`;
const BOUNDARY = `(?=(?<=${WORD})(?!${WORD})|(?<!${WORD})(?=${WORD}))`;
const NON_BOUNDARY = `(?=(?<=${WORD})(?=${WORD})|(?<!${WORD})(?!${WORD})(?!^$))`;

/** `\A`, `\Z`, `\b` and `\B`: anchors, which Python never repeats. */
const ESCAPED_ANCHORS: Readonly<Record<string, string>> = {
  "\\A": "^",
  "\\Z": "$",
  "\\b": BOUNDARY,
  "\\B": NON_BOUNDARY,
};

/** The class escapes outside a class. */
const ESCAPED_CATEGORIES: Readonly<Record<string, string>> = {
  "\\d": String.raw`\p{Nd}`,
  "\\D": String.raw`\P{Nd}`,
  "\\s": `[${SPACE_ITEMS}]`,
  "\\S": `[^${SPACE_ITEMS}]`,
  "\\w": WORD,
  "\\W": `[^${WORD_ITEMS}]`,
};

/** Python's `_sre.MAXREPEAT`: `*` and `+` repeat up to it. */
const MAXREPEAT = 4294967295;
/** Python's `_sre.MAXGROUPS`. */
const MAXGROUPS = 1073741823;
/** The longest lookbehind Python compiles (`_compiler.MAXCODE`). */
const MAXCODE = 4294967295;

const SPECIAL_CHARS = ".\\[{()*+?^$|";
const DIGITS = new Set("0123456789");
const OCTDIGITS = new Set("01234567");
const HEXDIGITS = new Set("0123456789abcdefABCDEF");
const ASCII_LETTER = /^[A-Za-z]$/u;
const WHITESPACE = new Set(" \t\n\r\v\f");
const FLAGS = new Set("iLmsxatu");
/** Flags that set how `\w` and case are read: never two at once. */
const TYPE_FLAGS = new Set("aLu");
const IDENTIFIER = /^[\p{XID_Start}_]\p{XID_Continue}*$/u;

/** Python's one-letter escapes for a character, outside and inside a class. */
const ESCAPES: Readonly<Record<string, number>> = {
  "\\a": 0x07,
  "\\f": 0x0c,
  "\\n": 0x0a,
  "\\r": 0x0d,
  "\\t": 0x09,
  "\\v": 0x0b,
  "\\\\": 0x5c,
};

/** The class escapes, as items of a JavaScript class (`\W` aside). */
const CLASS_CATEGORIES: Readonly<Record<string, string>> = {
  "\\d": String.raw`\p{Nd}`,
  "\\D": String.raw`\P{Nd}`,
  "\\s": SPACE_ITEMS,
  "\\S": NOT_SPACE_ITEMS,
  "\\w": WORD_ITEMS,
};

const REFUSALS = {
  ascii:
    "uses (?a), Python's ASCII-only mode, which the filter cannot match as Python does — write [A-Za-z0-9_] for an ASCII \\w",
  caseSensitive:
    "uses (?-i:...), which the filter cannot match as Python does — a filter value always matches regardless of case",
  named:
    "uses \\N{...}, which the filter cannot match as Python does — write the character itself or its \\uXXXX code",
  conditional:
    "uses a conditional group (?(...)...), which the filter cannot match as Python does — write the alternatives with |",
  atomic:
    "uses an atomic group (?>...), which the filter cannot match as Python does — write a plain group (?:...)",
  possessive:
    "uses a possessive repeat (*+, ++, ?+ or {m,n}+), which the filter cannot match as Python does — drop the + after the repeat",
  overflow: "repeats a part more times than Python's re can count",
  reference:
    "refers back to a group that may not have matched there (inside an optional repeat, an alternative or a negative lookaround), which the filter cannot match as Python does",
  caselessReference:
    "refers back to a group where (?i) ignores case, which cannot be matched as Python does — write the group's text again",
} as const;

/** The flags that change how `^`, `$`, `.` and a character read. */
interface Mode {
  multiline: boolean;
  dotall: boolean;
  /** `(?i)`: only read where the pattern is compiled without `i`. */
  ignoreCase: boolean;
}

/** One parsed item, written for JavaScript. */
interface Piece {
  js: string;
  /** Python's `getwidth()`: the fewest and most characters it reads. */
  min: number;
  max: number;
  /** What a repeat after it meets: Python repeats neither an anchor nor a repeat. */
  kind: "anchor" | "repeat" | "unit";
  /** JavaScript cannot repeat it as written (a lookaround). */
  wrap?: boolean;
  /** The capture groups it opens, `[from, to)`. */
  groups: [number, number];
}

const width = (pieces: readonly Piece[]) => ({
  min: pieces.reduce((sum, piece) => sum + piece.min, 0),
  max: pieces.reduce((sum, piece) => sum + piece.max, 0),
});

/** `a * b` for widths, where a part that reads nothing reads nothing however often. */
const times = (a: number, b: number) => (a === 0 || b === 0 ? 0 : a * b);

/**
 * `i`, `I`, the dotless `ı` (U+0131) and the dotted `İ` (U+0130): one letter
 * to Python's `re.IGNORECASE`, which lowers `İ` to `i` and pairs `i` with
 * `ı`. JavaScript's `iu` folding keeps `ı` and `İ` apart from `i` and from
 * each other, so "yapi" missed "Yapı Kredi". Under `i`, the `i` in
 * {@link I_LETTERS} also covers `I`.
 */
const I_CODES = [0x49, 0x69, 0x130, 0x131];
const I_LETTERS = "i\u0131\u0130";

/**
 * `re/_casefix.py` (Python 3.12): lowercase letters that share an uppercase,
 * which ignore-case reads as one another although each is its own lowercase.
 */
const CASE_FIX_GROUPS: readonly (readonly number[])[] = [
  [0x69, 0x131],
  [0x73, 0x17f],
  [0xb5, 0x3bc],
  [0x345, 0x3b9, 0x1fbe],
  [0x390, 0x1fd3],
  [0x3b0, 0x1fe3],
  [0x3b2, 0x3d0],
  [0x3b5, 0x3f5],
  [0x3b8, 0x3d1],
  [0x3ba, 0x3f0],
  [0x3c0, 0x3d6],
  [0x3c1, 0x3f1],
  [0x3c2, 0x3c3],
  [0x3c6, 0x3d5],
  [0x432, 0x1c80],
  [0x434, 0x1c81],
  [0x43e, 0x1c82],
  [0x441, 0x1c83],
  [0x442, 0x1c84, 0x1c85],
  [0x44a, 0x1c86],
  [0x463, 0x1c87],
  [0x1c88, 0xa64b],
  [0x1e61, 0x1e9b],
  [0xfb05, 0xfb06],
];

/** `_sre.unicode_tolower`: the first character of the code point's lowercase. */
const lowerOf = (code: number): number =>
  String.fromCodePoint(code).toLowerCase().codePointAt(0)!;

/** Every `[code, its lowercase]` that differ, found on first use. */
let lowered: [number, number][] | undefined;

function loweredPairs(): readonly [number, number][] {
  if (lowered === undefined) {
    lowered = [];
    // No character past U+1FFFF has a case.
    for (let code = 0; code < 0x20000; code += 1) {
      if (code >= 0xd800 && code <= 0xdfff) continue;
      const lower = lowerOf(code);
      if (lower !== code) lowered.push([code, lower]);
    }
  }
  return lowered;
}

/**
 * The characters outside `has` that Python's ignore-case reads as one of its
 * characters (`_compiler._optimize_charset` with `fixup` and `fixes`): those
 * whose lowercase is an item's lowercase, or a lowercase `_casefix` pairs
 * with it. In order, with none when no item has a case.
 */
function caseVariants(has: (code: number) => boolean): number[] {
  const pairs = loweredPairs();
  const ownLower = (code: number) => has(code) && lowerOf(code) === code;
  const targets = new Set<number>();
  for (const [code, lower] of pairs) if (has(code)) targets.add(lower);
  for (const group of CASE_FIX_GROUPS) {
    if (group.some((code) => targets.has(code) || ownLower(code))) {
      for (const code of group) targets.add(code);
    }
  }
  const variants = new Set<number>();
  for (const [code, lower] of pairs) {
    if (!has(code) && (targets.has(lower) || ownLower(lower))) {
      variants.add(code);
    }
  }
  for (const code of targets) if (!has(code)) variants.add(code);
  return [...variants].sort((a, b) => a - b);
}

/** A code point as a JavaScript pattern character outside a class. */
function escapedLiteral(code: number): string {
  const char = String.fromCodePoint(code);
  if ("^$\\.*+?()[]{}|/".includes(char)) return `\\${char}`;
  return printable(code) ? char : `\\u{${code.toString(16)}}`;
}

/** {@link escapedLiteral} for the flags `iu`, where `i` also reads `ı` and `İ`. */
function literal(code: number): string {
  return I_CODES.includes(code) ? `[${I_LETTERS}]` : escapedLiteral(code);
}

/** A code point as a character inside a JavaScript class. */
function classLiteral(code: number): string {
  const char = String.fromCodePoint(code);
  if ("\\]^-[".includes(char)) return `\\${char}`;
  return printable(code) ? char : `\\u{${code.toString(16)}}`;
}

function printable(code: number): boolean {
  return (
    (code >= 0x20 && code < 0x7f) ||
    (code > 0xa0 &&
      code !== 0x2028 &&
      code !== 0x2029 &&
      (code < 0xd800 || code > 0xdfff))
  );
}

/** `re/_parser.py` `Tokenizer`: one character, or a backslash and the next. */
class Source {
  private readonly chars: string[];
  private index = 0;
  public next: string | undefined;
  private nextLength = 0;

  public constructor(pattern: string) {
    this.chars = Array.from(pattern);
    this.advance();
  }

  private advance(): void {
    let index = this.index;
    const char = this.chars[index];
    if (char === undefined) {
      this.next = undefined;
      this.nextLength = 0;
      return;
    }
    let token = char;
    if (char === "\\") {
      index += 1;
      const escaped = this.chars[index];
      if (escaped === undefined) {
        throw new PythonPatternError("bad escape (end of pattern)");
      }
      token += escaped;
    }
    this.index = index + 1;
    this.next = token;
    this.nextLength = token === char ? 1 : 2;
  }

  public match(char: string): boolean {
    if (this.next !== char) return false;
    this.advance();
    return true;
  }

  public get(): string | undefined {
    const token = this.next;
    this.advance();
    return token;
  }

  public getWhile(count: number, charset: ReadonlySet<string>): string {
    let result = "";
    for (let i = 0; i < count; i += 1) {
      const token = this.next;
      if (token === undefined || !charset.has(token)) break;
      result += token;
      this.advance();
    }
    return result;
  }

  public getUntil(terminator: string, name: string): string {
    let result = "";
    for (;;) {
      const token = this.get();
      if (token === undefined) {
        throw new PythonPatternError(
          result
            ? `missing ${terminator}, unterminated name`
            : `missing ${name}`,
        );
      }
      if (token === terminator) {
        if (!result) throw new PythonPatternError(`missing ${name}`);
        return result;
      }
      result += token;
    }
  }

  public tell(): number {
    return this.index - this.nextLength;
  }

  public seek(index: number): void {
    this.index = index;
    this.advance();
  }
}

function checkGroupName(name: string): void {
  if (!IDENTIFIER.test(name)) {
    throw new PythonPatternError(`bad character in group name ${name}`);
  }
}

/**
 * The JavaScript pattern, for {@link PATTERN_FLAGS}, that matches what Python's
 * `re.compile(pattern, re.IGNORECASE).search` matches; with `ignoreCase:
 * false`, for the flags `u`, what `re.compile(pattern).search` matches.
 *
 * @throws PythonPatternError when Python's `re` refuses the pattern.
 * @throws UnsupportedPatternError for a construct with no faithful form.
 */
export function translatePythonPattern(
  pattern: string,
  { ignoreCase = true }: { ignoreCase?: boolean } = {},
): string {
  return new Translator(pattern, ignoreCase).translate();
}

class Translator {
  private readonly source: Source;
  /** Compiled with `i`, which ignores case throughout. */
  private readonly caseless: boolean;
  /** `state.flags` that matter here; set by global flags at the start. */
  private verbose = false;
  private template = false;
  private mode: Mode;
  /** Each group's width once it is closed; index 0 is the whole match. */
  private readonly groupWidths: ({ min: number; max: number } | undefined)[] = [
    undefined,
  ];
  private readonly groupNames = new Map<string, number>();
  private lookbehindGroups: number | undefined;
  private readonly conditionGroups = new Set<number>();
  /** Groups that can be unset where a later reference reads them. */
  private readonly optionalGroups = new Set<number>();
  private refusal: string | undefined;

  public constructor(pattern: string, caseless: boolean) {
    this.source = new Source(pattern);
    this.caseless = caseless;
    this.mode = { multiline: false, dotall: false, ignoreCase: caseless };
  }

  private get groups(): number {
    return this.groupWidths.length;
  }

  public translate(): string {
    const whole = this.parseSub(this.verbose, true, this.mode);
    if (this.source.next !== undefined) {
      throw new PythonPatternError("unbalanced parenthesis");
    }
    for (const group of this.conditionGroups) {
      if (group >= this.groups) {
        throw new PythonPatternError(`invalid group reference ${group}`);
      }
    }
    if (this.refusal !== undefined) {
      throw new UnsupportedPatternError(this.refusal);
    }
    return whole.js;
  }

  /** Remember the first unsupported construct; a later Python error still wins. */
  private refuse(message: string): void {
    this.refusal ??= message;
  }

  private markOptional(from: number, to: number): void {
    for (let group = from; group < to; group += 1) {
      this.optionalGroups.add(group);
    }
  }

  /** `_parse_sub`: alternatives separated by `|`. */
  private parseSub(verbose: boolean, top: boolean, mode: Mode): Piece {
    const from = this.groups;
    const branches: Piece[] = [];
    let branchVerbose = verbose;
    for (;;) {
      branches.push(
        this.parseSequence(
          branchVerbose,
          top && branches.length === 0,
          top ? this.mode : mode,
        ),
      );
      if (!this.source.match("|")) break;
      // A later alternative never sees an earlier one's groups set.
      this.markOptional(from, this.groups);
      if (top) branchVerbose = this.verbose;
    }
    if (branches.length === 1) return branches[0]!;
    this.markOptional(from, this.groups);
    return {
      js: branches.map((branch) => branch.js).join("|"),
      min: Math.min(...branches.map((branch) => branch.min)),
      max: Math.max(...branches.map((branch) => branch.max)),
      kind: "unit",
      groups: [from, this.groups],
    };
  }

  /** `_parse`: one alternative, up to `|` or `)`. */
  private parseSequence(verbose: boolean, first: boolean, mode: Mode): Piece {
    const from = this.groups;
    const items: Piece[] = [];
    const unit = (js: string) => this.piece(js, "unit", 1);
    const anchor = (js: string) => this.piece(js, "anchor", 0);
    for (;;) {
      const token = this.source.next;
      if (token === undefined || token === "|" || token === ")") break;
      this.source.get();
      if (verbose) {
        if (WHITESPACE.has(token)) continue;
        if (token === "#") {
          for (;;) {
            const skipped = this.source.get();
            if (skipped === undefined || skipped === "\n") break;
          }
          continue;
        }
      }
      if (token.length > 1 && token.startsWith("\\")) {
        items.push(this.escape(token, mode));
      } else if (!SPECIAL_CHARS.includes(token)) {
        items.push(unit(this.literal(token.codePointAt(0)!, mode)));
      } else if (token === "[") {
        items.push(unit(this.characterClass(mode)));
      } else if ("*+?{".includes(token)) {
        const repeat = this.repeat(token);
        if (repeat === undefined) {
          items.push(unit(escapedLiteral(0x7b)));
          continue;
        }
        const item = items.at(-1);
        if (item === undefined || item.kind === "anchor") {
          throw new PythonPatternError("nothing to repeat");
        }
        if (item.kind === "repeat") {
          throw new PythonPatternError("multiple repeat");
        }
        items[items.length - 1] = this.repeated(item, repeat);
      } else if (token === ".") {
        items.push(unit(mode.dotall ? "[^]" : "[^\\n]"));
      } else if (token === "(") {
        const group = this.group(verbose, mode, first && items.length === 0);
        if (group === "global") {
          verbose = this.verbose;
          mode = this.mode;
        } else if (group !== undefined) {
          items.push(group);
        }
      } else if (token === "^") {
        items.push(anchor(mode.multiline ? "(?<![^\\n])" : "^"));
      } else {
        // `$`: the end, or before a newline that ends the text.
        items.push(anchor(mode.multiline ? "(?=\\n|$)" : "(?=\\n?$)"));
      }
    }
    return {
      js: items.map((item) => item.js).join(""),
      ...width(items),
      kind: "unit",
      groups: [from, this.groups],
    };
  }

  /** A character, as Python reads it where `mode` holds. */
  private literal(code: number, mode: Mode): string {
    if (this.caseless) return literal(code);
    const variants = mode.ignoreCase ? caseVariants((c) => c === code) : [];
    return variants.length === 0
      ? escapedLiteral(code)
      : `[${[code, ...variants].map(classLiteral).join("")}]`;
  }

  /** An item that opens no group and reads `size` characters. */
  private piece(js: string, kind: "anchor" | "unit", size: number): Piece {
    return {
      js,
      min: size,
      max: size,
      kind,
      groups: [this.groups, this.groups],
    };
  }

  /** The bounds a repeat token reads, or `undefined` for a `{` that is text. */
  private repeat(
    token: string,
  ): { min: number; max: number; lazy: boolean } | undefined {
    let min: number;
    let max: number;
    if (token === "?") [min, max] = [0, 1];
    else if (token === "*") [min, max] = [0, MAXREPEAT];
    else if (token === "+") [min, max] = [1, MAXREPEAT];
    else {
      const here = this.source.tell();
      if (this.source.next === "}") return undefined;
      [min, max] = [0, MAXREPEAT];
      let lo = "";
      let hi = "";
      while (DIGITS.has(this.source.next ?? "")) lo += this.source.get();
      if (this.source.match(",")) {
        while (DIGITS.has(this.source.next ?? "")) hi += this.source.get();
      } else {
        hi = lo;
      }
      if (!this.source.match("}")) {
        this.source.seek(here);
        return undefined;
      }
      if (lo) {
        min = Number(lo);
        // Python raises OverflowError, which Fava does not catch.
        if (min >= MAXREPEAT)
          throw new UnsupportedPatternError(REFUSALS.overflow);
      }
      if (hi) {
        max = Number(hi);
        if (max >= MAXREPEAT)
          throw new UnsupportedPatternError(REFUSALS.overflow);
        if (max < min) {
          throw new PythonPatternError("min repeat greater than max repeat");
        }
      }
    }
    let lazy = false;
    if (this.source.match("?")) lazy = true;
    else if (this.source.match("+")) this.refuse(REFUSALS.possessive);
    return { min, max, lazy };
  }

  private repeated(
    item: Piece,
    { min, max, lazy }: { min: number; max: number; lazy: boolean },
  ): Piece {
    // `_compiler`: the deprecated (?t) flag compiles no repeat.
    if (this.template) {
      throw new PythonPatternError("internal: unsupported template operator");
    }
    if (min === 0) this.markOptional(...item.groups);
    const quantifier =
      max === MAXREPEAT
        ? min === 0
          ? "*"
          : min === 1
            ? "+"
            : `{${min},}`
        : min === 0 && max === 1
          ? "?"
          : min === max
            ? `{${min}}`
            : `{${min},${max}}`;
    const body = item.wrap ? `(?:${item.js})` : item.js;
    return {
      js: `${body}${quantifier}${lazy ? "?" : ""}`,
      min: times(item.min, min),
      max: max === MAXREPEAT && item.max > 0 ? Infinity : times(item.max, max),
      kind: "repeat",
      groups: item.groups,
    };
  }

  /**
   * After `(`: a group, a lookaround, a reference, or `undefined` for a
   * comment; `"global"` for flags that apply to the whole pattern.
   */
  private group(
    verbose: boolean,
    mode: Mode,
    atStart: boolean,
  ): Piece | "global" | undefined {
    const from = this.groups;
    let capture = true;
    let atomic = false;
    let name: string | undefined;
    let innerVerbose = verbose;
    let innerMode = mode;
    if (this.source.match("?")) {
      const char = this.source.get();
      if (char === undefined) {
        throw new PythonPatternError("unexpected end of pattern");
      }
      if (char === "P") {
        if (this.source.match("<")) {
          name = this.source.getUntil(">", "group name");
          checkGroupName(name);
        } else if (this.source.match("=")) {
          const reference = this.source.getUntil(")", "group name");
          checkGroupName(reference);
          const group = this.groupNames.get(reference);
          if (group === undefined) {
            throw new PythonPatternError(`unknown group name ${reference}`);
          }
          return this.reference(group, mode);
        } else {
          const next = this.source.get();
          throw new PythonPatternError(
            next === undefined
              ? "unexpected end of pattern"
              : `unknown extension ?P${next}`,
          );
        }
      } else if (char === ":") {
        capture = false;
      } else if (char === "#") {
        for (;;) {
          if (this.source.next === undefined) {
            throw new PythonPatternError("missing ), unterminated comment");
          }
          if (this.source.get() === ")") return undefined;
        }
      } else if (char === "=" || char === "!" || char === "<") {
        return this.lookaround(char, verbose, mode);
      } else if (char === "(") {
        return this.conditional(verbose, mode);
      } else if (char === ">") {
        capture = false;
        atomic = true;
      } else if (FLAGS.has(char) || char === "-") {
        const flags = this.flags(char);
        if (flags === "global") {
          if (!atStart) {
            throw new PythonPatternError(
              "global flags not at the start of the expression",
            );
          }
          return "global";
        }
        capture = false;
        const { add, remove } = flags;
        if (add.includes("a")) this.refuse(REFUSALS.ascii);
        if (remove.includes("i") && this.caseless) {
          this.refuse(REFUSALS.caseSensitive);
        }
        innerVerbose = (verbose || add.includes("x")) && !remove.includes("x");
        innerMode = {
          multiline:
            (mode.multiline || add.includes("m")) && !remove.includes("m"),
          dotall: (mode.dotall || add.includes("s")) && !remove.includes("s"),
          ignoreCase:
            (mode.ignoreCase || add.includes("i")) && !remove.includes("i"),
        };
      } else {
        throw new PythonPatternError(`unknown extension ?${char}`);
      }
    }
    let group: number | undefined;
    if (capture) {
      group = this.groups;
      this.groupWidths.push(undefined);
      if (this.groups > MAXGROUPS) {
        throw new PythonPatternError("too many groups");
      }
      if (name !== undefined) {
        if (this.groupNames.has(name)) {
          throw new PythonPatternError(`redefinition of group name ${name}`);
        }
        this.groupNames.set(name, group);
      }
    }
    const body = this.parseSub(innerVerbose, false, innerMode);
    if (!this.source.match(")")) {
      throw new PythonPatternError("missing ), unterminated subpattern");
    }
    if (group !== undefined) {
      this.groupWidths[group] = { min: body.min, max: body.max };
    }
    if (atomic) this.refuse(REFUSALS.atomic);
    return {
      js: group === undefined ? `(?:${body.js})` : `(${body.js})`,
      min: body.min,
      max: body.max,
      kind: "unit",
      groups: [from, this.groups],
    };
  }

  /** `_parse_flags` after `(?`: global flags, or the flags of a group. */
  private flags(first: string): "global" | { add: string; remove: string } {
    let char: string | undefined = first;
    let add = "";
    let remove = "";
    if (char !== "-") {
      for (;;) {
        if (char === "L") {
          throw new PythonPatternError(
            "bad inline flags: cannot use 'L' flag with a str pattern",
          );
        }
        add += char;
        if (
          TYPE_FLAGS.has(char) &&
          [...add].some((flag) => TYPE_FLAGS.has(flag) && flag !== char)
        ) {
          throw new PythonPatternError(
            "bad inline flags: flags 'a', 'u' and 'L' are incompatible",
          );
        }
        char = this.source.get();
        if (char === undefined) {
          throw new PythonPatternError("missing -, : or )");
        }
        if (char === ")" || char === "-" || char === ":") break;
        if (!FLAGS.has(char)) throw new PythonPatternError("unknown flag");
      }
    }
    if (char === ")") {
      if (add.includes("x")) this.verbose = true;
      if (add.includes("t")) this.template = true;
      if (add.includes("a")) this.refuse(REFUSALS.ascii);
      this.mode = {
        multiline: this.mode.multiline || add.includes("m"),
        dotall: this.mode.dotall || add.includes("s"),
        ignoreCase: this.mode.ignoreCase || add.includes("i"),
      };
      return "global";
    }
    if (add.includes("t")) {
      throw new PythonPatternError(
        "bad inline flags: cannot turn on global flag",
      );
    }
    if (char === "-") {
      char = this.source.get();
      if (char === undefined || !FLAGS.has(char)) {
        throw new PythonPatternError(
          char === undefined ? "missing flag" : "unknown flag",
        );
      }
      for (;;) {
        if (TYPE_FLAGS.has(char)) {
          throw new PythonPatternError(
            "bad inline flags: cannot turn off flags 'a', 'u' and 'L'",
          );
        }
        remove += char;
        char = this.source.get();
        if (char === undefined) throw new PythonPatternError("missing :");
        if (char === ":") break;
        if (!FLAGS.has(char)) throw new PythonPatternError("unknown flag");
      }
    }
    if (remove.includes("t")) {
      throw new PythonPatternError(
        "bad inline flags: cannot turn off global flag",
      );
    }
    if ([...add].some((flag) => remove.includes(flag))) {
      throw new PythonPatternError("bad inline flags: flag turned on and off");
    }
    return { add, remove };
  }

  /** `(?=…)`, `(?!…)`, `(?<=…)`, `(?<!…)`, after `(?` and `char`. */
  private lookaround(char: string, verbose: boolean, mode: Mode): Piece {
    const from = this.groups;
    let kind = char;
    let behind = false;
    let outerLookbehind: number | undefined;
    if (char === "<") {
      const next = this.source.get();
      if (next === undefined) {
        throw new PythonPatternError("unexpected end of pattern");
      }
      if (next !== "=" && next !== "!") {
        throw new PythonPatternError(`unknown extension ?<${next}`);
      }
      kind = `<${next}`;
      behind = true;
      outerLookbehind = this.lookbehindGroups;
      this.lookbehindGroups ??= this.groups;
    }
    const body = this.parseSub(verbose, false, mode);
    if (behind && outerLookbehind === undefined) {
      this.lookbehindGroups = undefined;
    }
    if (!this.source.match(")")) {
      throw new PythonPatternError("missing ), unterminated subpattern");
    }
    if (behind) {
      // `_compiler`: a lookbehind reads a fixed number of characters.
      if (body.min > MAXCODE) {
        throw new PythonPatternError("looks too much behind");
      }
      if (body.min !== body.max) {
        throw new PythonPatternError(
          "look-behind requires fixed-width pattern",
        );
      }
    }
    // A negative lookaround leaves its groups unset.
    if (kind.endsWith("!")) this.markOptional(from, this.groups);
    return {
      js: `(?${kind}${body.js})`,
      min: 0,
      max: 0,
      kind: "unit",
      wrap: true,
      groups: [from, this.groups],
    };
  }

  /** `(?(id)yes|no)`, after `(?(`: parsed as Python does, then refused. */
  private conditional(verbose: boolean, mode: Mode): Piece {
    const from = this.groups;
    const condition = this.source.getUntil(")", "group name");
    let group: number;
    if (/^[0-9]+$/u.test(condition)) {
      group = Number(condition);
      if (!group) throw new PythonPatternError("bad group number");
      if (group >= MAXGROUPS) {
        throw new PythonPatternError(`invalid group reference ${group}`);
      }
      this.conditionGroups.add(group);
    } else {
      checkGroupName(condition);
      const named = this.groupNames.get(condition);
      if (named === undefined) {
        throw new PythonPatternError(`unknown group name ${condition}`);
      }
      group = named;
    }
    this.checkLookbehindGroup(group);
    const yes = this.parseSequence(verbose, false, mode);
    let no: Piece | undefined;
    if (this.source.match("|")) {
      no = this.parseSequence(verbose, false, mode);
      if (this.source.next === "|") {
        throw new PythonPatternError(
          "conditional backref with more than two branches",
        );
      }
    }
    if (!this.source.match(")")) {
      throw new PythonPatternError("missing ), unterminated subpattern");
    }
    this.refuse(REFUSALS.conditional);
    this.markOptional(from, this.groups);
    return {
      js: "(?:)",
      min: no ? Math.min(yes.min, no.min) : 0,
      max: no ? Math.max(yes.max, no.max) : yes.max,
      kind: "unit",
      groups: [from, this.groups],
    };
  }

  /** `state.checkgroup` and `checklookbehindgroup` for a reference. */
  private reference(group: number, mode: Mode): Piece {
    const closed = this.groupWidths[group];
    if (closed === undefined) {
      throw new PythonPatternError("cannot refer to an open group");
    }
    this.checkLookbehindGroup(group);
    if (this.optionalGroups.has(group)) this.refuse(REFUSALS.reference);
    if (mode.ignoreCase && !this.caseless) {
      this.refuse(REFUSALS.caselessReference);
    }
    return {
      js: `(?:\\${group})`,
      ...closed,
      kind: "unit",
      groups: [this.groups, this.groups],
    };
  }

  private checkLookbehindGroup(group: number): void {
    if (this.lookbehindGroups === undefined) return;
    if (group >= this.groups || this.groupWidths[group] === undefined) {
      throw new PythonPatternError("cannot refer to an open group");
    }
    if (group >= this.lookbehindGroups) {
      throw new PythonPatternError(
        "cannot refer to group defined in the same lookbehind subpattern",
      );
    }
  }

  /** `_escape`: an escape outside a class. */
  private escape(token: string, mode: Mode): Piece {
    const anchor = ESCAPED_ANCHORS[token];
    if (anchor !== undefined) return this.piece(anchor, "anchor", 0);
    const category = ESCAPED_CATEGORIES[token];
    if (category !== undefined) return this.piece(category, "unit", 1);
    const unit = (code: number) =>
      this.piece(this.literal(code, mode), "unit", 1);
    const known = ESCAPES[token];
    if (known !== undefined) return unit(known);
    const char = token.slice(1);
    if (char === "0") {
      const digits = char + this.source.getWhile(2, OCTDIGITS);
      return unit(parseInt(digits, 8));
    }
    if (DIGITS.has(char)) {
      // An octal escape of three digits, or a group reference (sigh).
      let digits = char;
      if (DIGITS.has(this.source.next ?? "")) {
        digits += this.source.get();
        if (
          OCTDIGITS.has(digits[0]!) &&
          OCTDIGITS.has(digits[1]!) &&
          OCTDIGITS.has(this.source.next ?? "")
        ) {
          digits += this.source.get();
          const code = parseInt(digits, 8);
          if (code > 0o377) {
            throw new PythonPatternError(
              `octal escape value \\${digits} outside of range 0-0o377`,
            );
          }
          return unit(code);
        }
      }
      const group = Number(digits);
      if (group < this.groups) return this.reference(group, mode);
      throw new PythonPatternError(`invalid group reference ${group}`);
    }
    return unit(this.codeEscape(token));
  }

  /**
   * The escapes outside and inside a class share: `\x`, `\u`, `\U`, `\N`, and
   * a character escaped as itself. Returns its code point.
   */
  private codeEscape(token: string): number {
    const char = token.slice(1);
    const hex = (digits: number): number => {
      const value = this.source.getWhile(digits, HEXDIGITS);
      if (value.length !== digits) {
        throw new PythonPatternError(`incomplete escape ${token}${value}`);
      }
      return parseInt(value, 16);
    };
    if (char === "x") return hex(2);
    if (char === "u") return hex(4);
    if (char === "U") {
      const code = hex(8);
      if (code > 0x10ffff) throw new PythonPatternError(`bad escape ${token}`);
      return code;
    }
    if (char === "N") {
      if (!this.source.match("{")) throw new PythonPatternError("missing {");
      this.source.getUntil("}", "character name");
      // Python looks the name up in its Unicode database; there is none here.
      this.refuse(REFUSALS.named);
      return 0xfffd;
    }
    if (ASCII_LETTER.test(char) || DIGITS.has(char)) {
      throw new PythonPatternError(`bad escape ${token}`);
    }
    return char.codePointAt(0)!;
  }

  /** `_class_escape`: one code point, or a category's class items. */
  private classEscape(token: string): number | string {
    const known = ESCAPES[token];
    if (known !== undefined) return known;
    if (token === "\\b") return 0x08;
    const category = CLASS_CATEGORIES[token];
    if (category !== undefined) return category;
    if (token === "\\W") return token;
    const char = token.slice(1);
    if (OCTDIGITS.has(char)) {
      const digits = char + this.source.getWhile(2, OCTDIGITS);
      const code = parseInt(digits, 8);
      if (code > 0o377) {
        throw new PythonPatternError(
          `octal escape value \\${digits} outside of range 0-0o377`,
        );
      }
      return code;
    }
    return this.codeEscape(token);
  }

  /**
   * After `[`: a class, as one JavaScript atom. `\W` cannot share a JavaScript
   * class with other items, so a class holding both is a lookahead on the
   * others in front of one plain class.
   */
  private characterClass(mode: Mode): string {
    const items: string[] = [];
    /** The characters and ranges it names, as `[first, last]`. */
    const ranges: [number, number][] = [];
    let notWord = false;
    let count = 0;
    const add = (item: number | string) => {
      count += 1;
      if (item === "\\W") notWord = true;
      else if (typeof item !== "number") items.push(item);
      else {
        ranges.push([item, item]);
        items.push(
          this.caseless && I_CODES.includes(item)
            ? I_LETTERS
            : classLiteral(item),
        );
      }
    };
    const negate = this.source.match("^");
    for (;;) {
      const token = this.source.get();
      if (token === undefined) {
        throw new PythonPatternError("unterminated character set");
      }
      if (token === "]" && count > 0) break;
      const first =
        token.startsWith("\\") && token.length > 1
          ? this.classEscape(token)
          : token.codePointAt(0)!;
      if (!this.source.match("-")) {
        add(first);
        continue;
      }
      const that = this.source.get();
      if (that === undefined) {
        throw new PythonPatternError("unterminated character set");
      }
      if (that === "]") {
        add(first);
        add(0x2d);
        break;
      }
      const last =
        that.startsWith("\\") && that.length > 1
          ? this.classEscape(that)
          : that.codePointAt(0)!;
      if (
        typeof first !== "number" ||
        typeof last !== "number" ||
        last < first
      ) {
        throw new PythonPatternError(`bad character range ${token}-${that}`);
      }
      count += 1;
      ranges.push([first, last]);
      items.push(`${classLiteral(first)}-${classLiteral(last)}`);
      if (
        this.caseless &&
        I_CODES.some((code) => first <= code && code <= last)
      ) {
        items.push(I_LETTERS);
      }
    }
    if (!this.caseless && mode.ignoreCase) {
      const has = (code: number) =>
        ranges.some(([first, last]) => first <= code && code <= last);
      items.push(...caseVariants(has).map(classLiteral));
    }
    const others = items.join("");
    if (!notWord) return `[${negate ? "^" : ""}${others}]`;
    if (!others) return negate ? WORD : `[^${WORD_ITEMS}]`;
    // [^…\W] is a word character outside the others; […\W] is anything but a
    // word character outside them.
    return negate
      ? `(?:(?![${others}])${WORD})`
      : `(?:(?!(?![${others}])${WORD})[^])`;
  }
}
