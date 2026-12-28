import {
  blankCommentsAndStrings,
  matchesWhere,
  type MayStart,
  numberOperandMayStart,
  withQuotedColumnsBare,
} from "../bql-guard-scans";
import { itemSpans, keyLists } from "../bql-key-lists";
import { COMPARED, comparisonMayStart } from "../mixed-comparison-guard";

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

/**
 * Independent character-by-character reference lexer matching BQL's own rules
 * (`bql-scan.ts`, `beanquery 0.2.0`, `@rustledger/wasm`): no backslash escapes
 * in string literals, block comments only outside strings, and stop at the
 * first unclosed string or comment leaving the remainder untouched.
 */
function referenceBlankCommentsAndStrings(
  query: string,
  keepOffsets = false,
): string {
  let out = "";
  let i = 0;
  while (i < query.length) {
    const ch = query[i] as string;
    if (ch === "'" || ch === '"') {
      let j = i + 1;
      while (j < query.length && query[j] !== ch) j += 1;
      if (j >= query.length) return out + query.slice(i);
      out += `'${keepOffsets ? " ".repeat(j - i - 1) : ""}'`;
      i = j + 1;
    } else if (ch === "/" && query[i + 1] === "*") {
      let j = i + 2;
      while (
        j + 1 < query.length &&
        !(query[j] === "*" && query[j + 1] === "/")
      ) {
        j += 1;
      }
      if (j + 1 >= query.length) return out + query.slice(i);
      out += " ".repeat(keepOffsets ? j + 2 - i : 1);
      i = j + 2;
    } else {
      out += ch;
      i += 1;
    }
  }
  return out;
}

describe("blankCommentsAndStrings (w31-routine/540)", () => {
  it("matches the BQL reference lexer exhaustively over comment and quote tokens", () => {
    for (const keepOffsets of [false, true]) {
      expect(
        firstDisagreement(
          strings(["'", '"', "\\", "/*", "*/", "a"], 5),
          (text) => blankCommentsAndStrings(text, keepOffsets),
          (text) => referenceBlankCommentsAndStrings(text, keepOffsets),
        ),
      ).toBeUndefined();
      expect(
        firstDisagreement(
          strings(["'", '"', "/", "*", "\\", "a"], 6),
          (text) => blankCommentsAndStrings(text, keepOffsets),
          (text) => referenceBlankCommentsAndStrings(text, keepOffsets),
        ),
      ).toBeUndefined();
    }
  });

  it("matches the BQL reference lexer on random mixed inputs and preserves length when keepOffsets is true", () => {
    const inputs = [
      ...randomStrings(
        ["'", '"', "\\", "\\'", '\\"', "/*", "*/", "/", "*", "a", "\n", "\r"],
        20_000,
        4,
        40,
      ),
    ];
    for (const keepOffsets of [false, true]) {
      expect(
        firstDisagreement(
          inputs,
          (text) => blankCommentsAndStrings(text, keepOffsets),
          (text) => referenceBlankCommentsAndStrings(text, keepOffsets),
        ),
      ).toBeUndefined();
    }
    for (const text of inputs) {
      expect(blankCommentsAndStrings(text, true)).toHaveLength(text.length);
    }
  });

  it("treats comment delimiters inside strings and trailing backslashes by BQL rules", () => {
    expect(
      blankCommentsAndStrings("SELECT '/*', 2026-06-31, '*/' FROM postings"),
    ).toBe("SELECT '', 2026-06-31, '' FROM postings");
    expect(
      blankCommentsAndStrings(
        "SELECT \"/*\", '*/', '2026-06-31' FROM postings",
      ),
    ).toBe("SELECT '', '', '' FROM postings");
    expect(
      blankCommentsAndStrings("SELECT '\\', * AS x, 'y' FROM postings"),
    ).toBe("SELECT '', * AS x, '' FROM postings");
    expect(blankCommentsAndStrings("SELECT '\\', 'id' FROM postings")).toBe(
      "SELECT '', '' FROM postings",
    );
    expect(blankCommentsAndStrings("SELECT 'select * as x\\'")).toBe(
      "SELECT ''",
    );
    expect(blankCommentsAndStrings("SELECT /* don't */ 'id'")).toBe(
      "SELECT   ''",
    );
    expect(blankCommentsAndStrings('SELECT "/* don\'t */" /* c */')).toBe(
      "SELECT ''  ",
    );
    // `/*/` is not closed; `/**/` is an empty closed comment.
    expect(blankCommentsAndStrings("SELECT /*/ 1")).toBe("SELECT /*/ 1");
    expect(blankCommentsAndStrings("SELECT /**/ 1")).toBe("SELECT   1");
    expect(blankCommentsAndStrings("SELECT /**/ 1", true)).toBe(
      "SELECT      1",
    );
    // Unclosed strings or comments leave the remainder untouched.
    expect(blankCommentsAndStrings("SELECT 'unclosed /* c */")).toBe(
      "SELECT 'unclosed /* c */",
    );
    expect(blankCommentsAndStrings("SELECT /* unclosed 'x'")).toBe(
      "SELECT /* unclosed 'x'",
    );
    expect(
      blankCommentsAndStrings(
        "SELECT '/*', 79228162514264337593543950335 + 5 - 5, '*/'",
        true,
      ),
    ).toBe("SELECT '  ', 79228162514264337593543950335 + 5 - 5, '  '");
  });
});

describe("numberOperandMayStart", () => {
  // The operand `numberOperandMayStart` is written for, as
  // `string-concat-guard.ts` spells it.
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
});

describe("keyLists", () => {
  const CLAUSE = /\b(group\s+by|order\s+by|pivot\s+by)\b/gi;
  const CLAUSE_AT = /^(?:group|order|pivot)\s+by(?![\w$])/i;
  const LIMIT_AFTER = /^\s+[+-]?\d/;
  const NON_HAVING_PUNCT = new Set([
    ",",
    ".",
    ")",
    "]",
    ";",
    "=",
    "!",
    "<",
    ">",
    "~",
    "*",
    "/",
    "%",
    "[",
  ]);
  const NON_HAVING_WORDS = new Set([
    "as",
    "and",
    "or",
    "in",
    "is",
    "like",
    "between",
    "asc",
    "desc",
    "by",
    "on",
  ]);
  const PREFIX_WORDS = new Set([
    "and",
    "or",
    "not",
    "in",
    "is",
    "like",
    "between",
  ]);

  function findClauseStarts(
    text: string,
  ): { clause: "group by" | "order by" | "pivot by"; from: number }[] {
    const out: {
      clause: "group by" | "order by" | "pivot by";
      from: number;
    }[] = [];
    for (const m of text.matchAll(CLAUSE)) {
      const start = m.index as number;
      const from = start + m[0].length;
      if (text[start - 1] === "$" || text[from] === "$") continue;
      let prev = start - 1;
      while (prev >= 0 && /\s/.test(text[prev] as string)) prev -= 1;
      if (prev >= 0 && (text[prev] === "." || text[prev] === "#")) continue;
      const c = (m[1] as string).toLowerCase().replace(/\s+/g, " ") as
        "group by" | "order by" | "pivot by";
      out.push({ clause: c, from });
    }
    return out;
  }

  /** Independent per-list reference scan from `from` (w31-routine/379, w31-routine/548). */
  function referenceItems(
    text: string,
    from: number,
    clause: "group by" | "order by" | "pivot by",
  ): string[] {
    const items: string[] = [];
    let depth = 0;
    let start = from;
    let end = text.length;
    let role: "prefix" | "qual" | "value" = "prefix";
    let prevWord = "";
    for (let i = from; i < text.length; i += 1) {
      const ch = text[i] as string;
      if (ch === "(") {
        depth += 1;
        continue;
      }
      if (ch === ")") {
        if (depth > 0) {
          depth -= 1;
          if (depth === 0) {
            role = "value";
            prevWord = "";
          }
          continue;
        }
        end = i;
        break;
      }
      if (depth > 0) continue;
      if (ch === ";") {
        end = i;
        break;
      }
      if (ch === ",") {
        items.push(text.slice(start, i).trim());
        start = i + 1;
        role = "prefix";
        prevWord = "";
        continue;
      }
      if (/\s/.test(ch)) continue;
      if (/[\w$]/.test(ch)) {
        let j = i + 1;
        while (j < text.length && /[\w$]/.test(text[j] as string)) j += 1;
        if (role !== "qual" && ch !== "$" && CLAUSE_AT.test(text.slice(i))) {
          end = i;
          break;
        }
        const word = text.slice(i, j).toLowerCase();
        if (
          role === "value" &&
          word === "limit" &&
          LIMIT_AFTER.test(text.slice(j))
        ) {
          end = i;
          break;
        }
        if (role === "value" && word === "having" && clause === "group by") {
          let k = j;
          while (k < text.length && /\s/.test(text[k] as string)) k += 1;
          if (k > j && k < text.length) {
            const nextCh = text[k] as string;
            let ok = !NON_HAVING_PUNCT.has(nextCh);
            if (ok && /[A-Za-z_]/.test(nextCh)) {
              let kEnd = k + 1;
              while (kEnd < text.length && /[\w$]/.test(text[kEnd] as string)) {
                kEnd += 1;
              }
              ok = !NON_HAVING_WORDS.has(text.slice(k, kEnd).toLowerCase());
            }
            if (ok) {
              end = i;
              break;
            }
          }
        }
        if (role === "qual") {
          role = "value";
        } else if (PREFIX_WORDS.has(word)) {
          role =
            role === "prefix" && word !== "not" && prevWord !== "not"
              ? "value"
              : "prefix";
        } else {
          role = "value";
        }
        prevWord = word;
        i = j - 1;
      } else if (ch === "." || ch === "#") {
        role = "qual";
        prevWord = "";
      } else if (ch === "'" || ch === '"' || ch === "]") {
        role = "value";
        prevWord = "";
      } else {
        role = "prefix";
        prevWord = "";
      }
    }
    items.push(text.slice(start, end).trim());
    return items;
  }

  it("splits each list as reading it independently from its start does", () => {
    expect(
      firstDisagreement(
        randomStrings(
          [
            "(",
            ")",
            ",",
            ";",
            " ",
            ".",
            "#",
            "+",
            "-",
            "'x'",
            "1",
            "x",
            "group by ",
            "order by ",
            "pivot by ",
            "having",
            "limit",
            "desc",
            "asc",
            "not ",
            "and ",
            "f(",
          ],
          30_000,
          2,
          20,
        ),
        (text) =>
          keyLists(text).map((list) =>
            [...itemSpans(list)].map(({ start, end }) =>
              text.slice(start, end).trim(),
            ),
          ),
        (text) =>
          findClauseStarts(text).map(({ from, clause }) =>
            referenceItems(text, from, clause),
          ),
      ),
    ).toBeUndefined();
  });

  it("keeps limit/having aliases and attributes inside key lists while honoring real HAVING/LIMIT clauses (w31-routine/548)", () => {
    const read = (text: string) =>
      keyLists(text).map((list) => ({
        clause: list.clause,
        items: [...itemSpans(list)].map(({ start, end }) =>
          text.slice(start, end).trim(),
        ),
      }));

    expect(
      read(
        "SELECT account AS limit, count(*) GROUP BY limit, 9007199254740993",
      ),
    ).toEqual([{ clause: "group by", items: ["limit", "9007199254740993"] }]);
    expect(
      read(
        "SELECT account AS having, count(*) GROUP BY having, 9007199254740993",
      ),
    ).toEqual([{ clause: "group by", items: ["having", "9007199254740993"] }]);
    expect(
      read(
        "SELECT account, count(*) GROUP BY account, entry.limit, 9007199254740993",
      ),
    ).toEqual([
      {
        clause: "group by",
        items: ["account", "entry.limit", "9007199254740993"],
      },
    ]);
    expect(
      read(
        "SELECT account, count(*) GROUP BY account, entry . having, 9007199254740993",
      ),
    ).toEqual([
      {
        clause: "group by",
        items: ["account", "entry . having", "9007199254740993"],
      },
    ]);
    expect(
      read(
        "SELECT account AS limit ORDER BY limit DESC, 9223372036854775808 LIMIT 2",
      ),
    ).toEqual([
      { clause: "order by", items: ["limit DESC", "9223372036854775808"] },
    ]);
    expect(
      read(
        "SELECT account AS having ORDER BY having, 9223372036854775808 LIMIT 2",
      ),
    ).toEqual([
      { clause: "order by", items: ["having", "9223372036854775808"] },
    ]);
    expect(
      read(
        "SELECT year, account AS limit, sum(number) GROUP BY year, limit PIVOT BY limit, 0",
      ),
    ).toEqual([
      { clause: "group by", items: ["year", "limit"] },
      { clause: "pivot by", items: ["limit", "0"] },
    ]);
    expect(
      read(
        "SELECT account AS having, count(*) GROUP BY having HAVING having != '' LIMIT 5",
      ),
    ).toEqual([{ clause: "group by", items: ["having"] }]);
    expect(
      read(
        "SELECT account AS limit, count(*) GROUP BY limit HAVING (count(*) > 0) LIMIT 9007199254740993",
      ),
    ).toEqual([{ clause: "group by", items: ["limit"] }]);
    expect(
      read(
        "SELECT count(*) FROM (SELECT number AS limit) GROUP BY 1 + limit, limit -1, 9007199254740993 LIMIT 2",
      ),
    ).toEqual([
      {
        clause: "group by",
        items: ["1 + limit", "limit -1", "9007199254740993"],
      },
    ]);
    expect(
      read(
        "SELECT count(*) FROM (SELECT number > 0 AS having) GROUP BY NOT having, true AND having, 9007199254740993",
      ),
    ).toEqual([
      {
        clause: "group by",
        items: ["NOT having", "true AND having", "9007199254740993"],
      },
    ]);
  });
});

describe("withQuotedColumnsBare (w6/m14)", () => {
  const columns = new Set(["year", "payee"]);
  it.each([
    ['SELECT "year" = 2024', "SELECT  year  = 2024"],
    ['SELECT "payee", "YEAR", "other"', 'SELECT  payee , "YEAR", "other"'],
    ['SELECT \'"year"\', "year"', "SELECT '\"year\"',  year "],
    ['SELECT 1 /* "year" */, "year"', 'SELECT 1 /* "year" */,  year '],
    ['SELECT "year', 'SELECT "year'],
    ["SELECT year", "SELECT year"],
  ])("rewrites %s as %s, keeping every offset", (query, expected) => {
    const bare = withQuotedColumnsBare(query, columns);
    expect(bare).toBe(expected);
    expect(bare).toHaveLength(query.length);
  });
});
