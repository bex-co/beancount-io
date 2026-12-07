import {
  blankBlockComments,
  blankStringLiterals,
  matchesWhere,
  type MayStart,
  numberOperandMayStart,
} from "../bql-guard-scans";
import { itemSpans, keyLists } from "../bql-key-lists";
import { DECIMAL_PARTS } from "../integer-overflow-guard";
import {
  COMPARED,
  comparisonMayStart,
  IN_LIST,
} from "../mixed-comparison-guard";

/**
 * w31-routine/379: the guards' linear scans read exactly what the expressions they
 * replace read. Each is checked against that expression on every string of
 * a small alphabet up to a length, and on seeded random longer ones.
 */

/** Every string over `alphabet` from length 0 to `longest`. */
function* strings(alphabet: readonly string[], longest: number) {
  let level = [""];
  yield "";
  for (let length = 1; length <= longest; length += 1) {
    const next: string[] = [];
    for (const prefix of level) {
      for (const ch of alphabet) {
        next.push(prefix + ch);
        yield prefix + ch;
      }
    }
    level = next;
  }
}

/** `count` seeded random strings of `alphabet`, `from` to `to` pieces long. */
function* randomStrings(
  alphabet: readonly string[],
  count: number,
  from: number,
  to: number,
) {
  let seed = 379;
  const next = (n: number) => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed % n;
  };
  for (let i = 0; i < count; i += 1) {
    let text = "";
    const length = from + next(to - from + 1);
    for (let j = 0; j < length; j += 1) text += alphabet[next(alphabet.length)];
    yield text;
  }
}

/** The first input on which `actual` and `expected` disagree, or undefined. */
function firstDisagreement(
  inputs: Iterable<string>,
  actual: (text: string) => unknown,
  expected: (text: string) => unknown,
): { text: string; actual: unknown; expected: unknown } | undefined {
  for (const text of inputs) {
    const a = actual(text);
    const e = expected(text);
    if (JSON.stringify(a) !== JSON.stringify(e)) {
      return { text, actual: a, expected: e };
    }
  }
  return undefined;
}

/** What each match reads: where it starts and its groups. */
const reads = (matches: Iterable<RegExpExecArray | RegExpMatchArray>) =>
  [...matches].map((m) => [m.index, ...m]);

describe("blankStringLiterals", () => {
  const LITERALS = /'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"/g;

  it("writes every literal as the expression does", () => {
    expect(
      firstDisagreement(
        strings(["'", '"', "\\", "a", "\n"], 7),
        blankStringLiterals,
        (text) => text.replace(LITERALS, "''"),
      ),
    ).toBeUndefined();
  });

  it("reads unclosed literals and escapes before line terminators alike", () => {
    expect(
      firstDisagreement(
        randomStrings(
          ["'", '"', "\\", "a", "\r", "\u2028", "\\'"],
          20_000,
          8,
          40,
        ),
        blankStringLiterals,
        (text) => text.replace(LITERALS, "''"),
      ),
    ).toBeUndefined();
  });
});

describe("blankBlockComments", () => {
  const COMMENTS = /\/\*[\s\S]*?\*\//g;

  it("writes every comment as the expression does", () => {
    expect(
      firstDisagreement(
        strings(["/", "*", "a"], 9),
        blankBlockComments,
        (text) => text.replace(COMMENTS, " "),
      ),
    ).toBeUndefined();
  });
});

describe("numberOperandMayStart", () => {
  // The operand `numberOperandMayStart` is written for, as
  // `string-concat-guard.ts` and `date-arithmetic-guard.ts` spell it.
  const OPERAND = String.raw`(?:''|\d{4}-\d{2}-\d{2}|[+-]?(?:\d+(?:\.\d+)?|\.\d+)|true|false|null|(?<![\w.])[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)?(?:\s*\([^()]*\))?)`;
  const PAIR = new RegExp(
    String.raw`(${OPERAND})\s*(?<!\+)\+(?!\+)\s*(${OPERAND})`,
    "gi",
  );
  const scan = (mayStart: (text: string) => MayStart) => (text: string) =>
    reads(matchesWhere(text, PAIR, mayStart(text)));

  it("skips only offsets where the pair cannot match", () => {
    const plain = (text: string) => reads(text.matchAll(PAIR));
    expect(
      firstDisagreement(
        strings(["1", "+", "-", ".", " ", "a", "''"], 6),
        scan(numberOperandMayStart),
        plain,
      ),
    ).toBeUndefined();
    expect(
      firstDisagreement(
        [
          ...randomStrings(
            ["1", "0", "+", "-", ".", " ", "x", "2026-01-01", "''", "-01"],
            20_000,
            4,
            16,
          ),
          "12026-01-01 + 1",
          "1+2026-01-01 + 1",
          "x1.5.5 + ''",
          "-2026-01-08 + 7",
        ],
        scan(numberOperandMayStart),
        plain,
      ),
    ).toBeUndefined();
  });
});

describe("mixedComparisonError's scans", () => {
  it("tries COMPARED only where it can match", () => {
    const plain = (text: string) => reads(text.matchAll(COMPARED));
    const scanned = (text: string) =>
      reads(matchesWhere(text, COMPARED, comparisonMayStart(text)));
    expect(
      firstDisagreement(
        strings(["1", ".", "+", "-", " ", "=", "!", "x", "''"], 5),
        scanned,
        plain,
      ),
    ).toBeUndefined();
    expect(
      firstDisagreement(
        randomStrings(
          [
            "1",
            "2",
            ".",
            "+",
            "-",
            "*",
            " ",
            "=",
            "!=",
            "==",
            "x",
            "''",
            "(",
            ")",
            "2026-01-01",
            "a.b",
            "\n",
          ],
          30_000,
          4,
          24,
        ),
        scanned,
        plain,
      ),
    ).toBeUndefined();
  });

  it("matches IN lists as the expression before w31-routine/379 did", () => {
    const BEFORE =
      /\b((?:\d{4}-\d{2}-\d{2}|\w[\w.]*(?:\s*\([^()]*\))?))\s+(not\s+)?in\s*\(([^()]*)\)/gi;
    expect(
      firstDisagreement(
        [
          ...strings(["1", ".", "a", " in (1)", " ", "("], 6),
          ...randomStrings(
            [
              "1",
              ".",
              "a",
              "_",
              " ",
              " in (",
              " not in (",
              "x)",
              ")",
              "2026-01-01",
              "-",
              "(",
              "f(",
            ],
            20_000,
            3,
            14,
          ),
          ".5 in ('a')",
          "x.2026-01-01 in ('a')",
          "1.2026-01-01 in ('a')",
        ],
        (text) => reads(text.matchAll(IN_LIST)),
        (text) => reads(text.matchAll(BEFORE)),
      ),
    ).toBeUndefined();
  });
});

describe("integerOverflowError's decimal blanking", () => {
  it("blanks what the expression before w31-routine/379 blanked", () => {
    const BEFORE = /\d+\.\d+|\.\d+|\d+\./g;
    expect(
      firstDisagreement(
        strings(["1", ".", "a", " "], 8),
        (text) => text.replace(DECIMAL_PARTS, " "),
        (text) => text.replace(BEFORE, " "),
      ),
    ).toBeUndefined();
  });
});

describe("keyLists", () => {
  const LIST_END = /^(?:having|order\s+by|pivot\s+by|limit)\b/i;
  const CLAUSE = /\b(group\s+by|order\s+by|pivot\s+by)\b/gi;

  /** How a guard read one list's items from its start before w31-routine/379. */
  function itemsBefore(text: string, from: number): string[] {
    const items: string[] = [];
    let depth = 0;
    let start = from;
    let end = text.length;
    for (let i = from; i < text.length; i += 1) {
      const ch = text[i] as string;
      if (ch === "(") depth += 1;
      else if (ch === ")" && depth > 0) depth -= 1;
      else if (depth === 0 && (ch === ")" || ch === ";")) {
        end = i;
        break;
      } else if (depth === 0 && ch === ",") {
        items.push(text.slice(start, i).trim());
        start = i + 1;
      } else if (
        depth === 0 &&
        /\w/.test(ch) &&
        !/\w/.test(text[i - 1] ?? " ") &&
        LIST_END.test(text.slice(i))
      ) {
        end = i;
        break;
      }
    }
    items.push(text.slice(start, end).trim());
    return items;
  }

  const starts = (text: string) =>
    [...text.matchAll(CLAUSE)].map((m) => (m.index as number) + m[0].length);

  it("splits each list as reading it from its start does", () => {
    expect(
      firstDisagreement(
        randomStrings(
          [
            "(",
            ")",
            ",",
            ";",
            " ",
            "1",
            "x",
            "group by ",
            "order by ",
            "pivot by ",
            "having ",
            "limit ",
            "f(",
          ],
          30_000,
          2,
          18,
        ),
        (text) =>
          keyLists(text, starts(text), LIST_END).map((list) =>
            [...itemSpans(list)].map(({ start, end }) =>
              text.slice(start, end).trim(),
            ),
          ),
        (text) => starts(text).map((from) => itemsBefore(text, from)),
      ),
    ).toBeUndefined();
  });
});
