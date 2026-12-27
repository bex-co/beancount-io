import { MAX_PATTERN_LENGTH, patternRefusal } from "../pattern-complexity";
import { grown } from "./growth";

/*
 * The ledger service and backend-v2 each keep `pattern-complexity.ts`, this
 * file and the `growth.ts` it times with, byte for byte; each package's
 * `python-pattern.test.ts` fails when the copies differ (w31-routine/387).
 */

/** The refusal for `source` compiled case-insensitively, as filters are. */
const refusal = (source: string, flags = "i") => {
  new RegExp(source, flags); // every caller checks a pattern that compiled
  return patternRefusal(source, flags);
};

const ONE_TEXT_TWO_WAYS =
  /^too complex: a repeated part can match the same text in more than one way/;
const REPEATS_IN_A_ROW = /^too complex: more than 2 repeats in a row/;
const MANY_WAYS =
  /^too complex: it can match the same text in more than 64 ways$/;
const MANY_CHECKS = /^too complex: it makes too many checks/;
const UNCHECKED = /^too complex to check$/;

describe("patternRefusal", () => {
  it.each([
    "Assets:Cash",
    "^Expenses:(Food|Rent)",
    "Assets:Cash(App)?$",
    "Assets:.*",
    "VT.*",
    "Expenses:.*Food.*",
    ".*Food.*",
    "Expenses:Food$",
    "Assets:.*:.*",
    "Assets:US:(BofA|Chase):(Checking|Savings)",
    "^(?!Expenses).*$",
    "(?<account>Checking)",
    "\\d{4}-\\d{2}-\\d{2}",
    "(\\d{4}-)+",
    "(\\d{1,2}-)+",
    "(a{2})+",
    "(\\s+\\w+)+",
    "(Food:?)+",
    "(ab|cd)*",
    "(a|ab)*",
    ".{0,100}Z",
    "^([^:]+):([^:]+)$",
    "\\w+@\\w+\\.com",
    "^(?=.*Food)(?=.*Rent)",
    "^(?!.*Old).*:Cash$",
    "(?<=Assets:)(\\w+:)+Cash",
    "(?<=\\d{4}-)Q\\d",
    ".*\\b(Food|Rent|Travel)\\b.*",
    "^.*(Food|Drink|Coffee|Lunch|Rent|Gas|Travel|Hotel|Flight|Health).*$",
    ".*Food.*|.*Rent.*|.*Travel.*|.*Gas.*",
    ".*(VTI|VXUS|VOO|VTV|VB|VEA|VWO|BND|BNDX|SPY|QQQ|IVV|IEFA|AGG|GLD|TLT).*",
    "^Активы:(Банк|Наличные)$",
    "[^:]+:\\d{2,100}",
  ])("accepts %s", (source) => {
    expect(refusal(source)).toBeUndefined();
  });

  it("accepts the patterns the search boxes build", () => {
    // Mobile: words joined by `\s+`, accented letters in both spellings, a
    // tag member, an exact payee among its spellings.
    const words = Array.from({ length: 20 }, (_, i) => `word${i}`).join("\\s+");
    expect(refusal(words)).toBeUndefined();
    expect(refusal("caf(?:é|é)\\s+cr(?:è|è)me")).toBeUndefined();
    expect(refusal("Trader\\s+Joe['‘’]s")).toBeUndefined();
    expect(refusal("(?:^|, )japan")).toBeUndefined();
    expect(
      refusal("^\\s*(?:Amazon|AMZN Mktp US|Amazon Prime|Amazon\\.com)\\s*$"),
    ).toBeUndefined();
  });

  it.each([
    "(A+)+B",
    "Assets:(A+)+B",
    "(a*)*",
    "(.*)*",
    "(.+)+Z",
    "(\\w+\\s?)+",
    "([a-z]+:?)+Z",
    "(a*b?)*c",
    "(a{1,3})+$",
    "(x+x+)+y",
  ])("refuses the nested repeat %s", (source) => {
    expect(refusal(source)).toMatch(ONE_TEXT_TWO_WAYS);
  });

  it.each(["(.|.)*Z", "(a|a)*", "(a|aa)*$", "^(a|a?)+$", "(\\d|\\w)+!"])(
    "refuses the repeated overlapping alternatives %s",
    (source) => {
      expect(refusal(source)).toMatch(ONE_TEXT_TWO_WAYS);
    },
  );

  it("reads letters in both cases when the match ignores case", () => {
    expect(refusal("([A-Z][a-z]+)+$", "i")).toMatch(ONE_TEXT_TWO_WAYS);
    expect(refusal("([A-Z][a-z]+)+$", "")).toBeUndefined();
  });

  it.each([".*.*.*Z", "\\w*\\w*\\w*Z", ".*a.*b.*c"])(
    "refuses more than two overlapping repeats in a row: %s",
    (source) => {
      expect(refusal(source)).toMatch(REPEATS_IN_A_ROW);
    },
  );

  it.each([
    "(.|.){32}",
    "(?:[a-z]|[a-z]){1,32}x",
    "a?".repeat(10) + "a".repeat(10),
    "(a|a)".repeat(8),
    "(?:|)".repeat(10) + "x",
  ])("refuses a pattern with many ways to read one text: %s", (source) => {
    expect(refusal(source)).toMatch(MANY_WAYS);
  });

  it("judges a lookaround's body", () => {
    expect(refusal("(?=(a+)+)b")).toMatch(ONE_TEXT_TWO_WAYS);
    expect(refusal("(?<=x(a+)+)b")).toMatch(ONE_TEXT_TWO_WAYS);
    expect(refusal("(?=Assets:)\\w+")).toBeUndefined();
  });

  it.each([
    ["(?:.?){34}!", UNCHECKED],
    ["(?:.?){34,}!", UNCHECKED],
    ["(?:.?){34,60}!", UNCHECKED],
    ["(?:a?)+(?:b?)+(?:c?)+(?:d?)+(?:e?)+(?:f?)+(?:g?)+!", MANY_WAYS],
  ])("counts the passes of %s that read nothing", (source, reason) => {
    expect(refusal(source)).toMatch(reason);
  });

  it.each([
    "(?=.*".repeat(3) + "!" + ")".repeat(3),
    "(?=.*".repeat(25) + "!" + ")".repeat(25),
    "(?:(?=.*.*!)|.)*!",
    "(?<=(?<=(?<=!.*).*).*)",
    // Each lookbehind reads again what the lookahead before it read.
    "a*b(?<=a*b(?=a*b(?<=a*b(?=a*b!))))",
  ])("counts a lookaround's repeats where it stands: %s", (source) => {
    expect(refusal(source)).toMatch(REPEATS_IN_A_ROW);
  });

  it("counts a lookaround's ways to match where it stands", () => {
    const wide = `(?:${"|".repeat(63)})`;
    expect(refusal(`.*.*(?=${wide}(?=${wide}(?!)))`)).toMatch(MANY_WAYS);
  });

  it.each([
    "(?:.|.|.|.|.|.|.|.|.)".repeat(6) + "!",
    "(?:.|.|.|.|.|.)".repeat(4) + ".*.*!",
    "s" + "(?:|)".repeat(28) + "(?!)",
  ])("counts every branch, and the ways to finish: %s", (source) => {
    expect(refusal(source)).toMatch(MANY_WAYS);
  });

  it("limits the checks that read nothing by the ways to reach them", () => {
    expect(refusal(".*.*(?:(?:(?!a)){32}){32}!")).toMatch(MANY_CHECKS);
    expect(refusal(".*.*(?!a)!")).toBeUndefined();
  });

  it("reads the other cases in a wide range outside ASCII", () => {
    for (const source of [
      "(?:s|[\\u0100-\\u0200])+!",
      "(?:k|[\\u2100-\\u2300])+!",
      "(?:[\\u0250-\\u0410]|[\\u0430-\\u0600])+!",
      "(?:ϴ|ϑ)+!",
    ]) {
      expect(refusal(source, "iu")).toMatch(ONE_TEXT_TWO_WAYS);
      expect(refusal(source, "u")).toBeUndefined();
    }
    // Only the `u` flag matches an ASCII letter with one outside ASCII.
    expect(refusal("(?:s|[\\u0100-\\u0200])+!", "i")).toBeUndefined();
  });

  it("reads a backreference as any text", () => {
    expect(refusal("(a)(?:\\1)+$")).toMatch(ONE_TEXT_TWO_WAYS);
    expect(refusal("(\\w)\\1")).toBeUndefined();
  });

  it("refuses a pattern longer than the limit, naming it", () => {
    expect(refusal("a".repeat(MAX_PATTERN_LENGTH))).toBeUndefined();
    expect(refusal("a".repeat(MAX_PATTERN_LENGTH + 1))).toBe(
      `longer than ${MAX_PATTERN_LENGTH} characters`,
    );
  });

  it("counts the length limit in characters, not UTF-16 units", () => {
    // U+20000 is one character in two UTF-16 units: 256 of them are at the
    // limit the refusal names, 257 past it.
    const astral = "𠀀".repeat(MAX_PATTERN_LENGTH);
    expect(refusal(astral)).toBeUndefined();
    expect(refusal(`${astral}𠀀`)).toBe(
      `longer than ${MAX_PATTERN_LENGTH} characters`,
    );
  });

  it("holds a rewritten pattern's length to the text the caller wrote", () => {
    // A filter's Python `\b` runs as a lookaround dozens of characters long.
    const written = "\\b".repeat(MAX_PATTERN_LENGTH / 2);
    const rewritten = "(?=(?<=[a-z])(?![a-z])|(?<![a-z])(?=[a-z]))".repeat(
      MAX_PATTERN_LENGTH / 2,
    );
    new RegExp(rewritten, "iu");
    expect(patternRefusal(rewritten, "iu", written)).toBeUndefined();
    expect(patternRefusal(rewritten, "iu", `${written}x`)).toBe(
      `longer than ${MAX_PATTERN_LENGTH} characters`,
    );
  });

  // A filter's `\w` and `\d` run as `[\p{L}\p{N}_]` and `\p{Nd}` (w31-routine/278).
  // Read as any character, `\p{Nd}+-\p{Nd}+-\p{Nd}+` was three repeats in a
  // row of the same text.
  it("reads a Unicode property as the characters it holds", () => {
    for (const source of [
      "\\p{Nd}+-\\p{Nd}+-\\p{Nd}+",
      "[\\p{L}\\p{N}_]+\\s+[\\p{L}\\p{N}_]+\\s+[\\p{L}\\p{N}_]+",
      "\\P{Nd}+\\p{Nd}+\\P{Nd}+",
    ]) {
      expect(refusal(source, "iu")).toBeUndefined();
    }
    expect(refusal("(\\p{L}|\\p{Lu})+$", "iu")).toMatch(ONE_TEXT_TWO_WAYS);
    expect(refusal("(\\p{Nd}|٣)+$", "iu")).toMatch(ONE_TEXT_TWO_WAYS);
    expect(refusal("(\\p{Nd}|a)+$", "iu")).toBeUndefined();
    expect(refusal("\\p{L}*é*\\p{L}*", "iu")).toMatch(REPEATS_IN_A_ROW);
  });

  // Unrolled, `(?:$){32}` nested five deep is 32^5 repeats, over 33 million,
  // seconds of work. The check stops at its step budget instead, as it does on
  // 2 × 32^3, which it could finish 500 times sooner. So the two refusals
  // take about as long, on any machine.
  it("refuses a pattern it cannot judge within its budget, quickly", async () => {
    const { value, ms, limit } = await grown(
      () => refusal("(?:(?:(?:(?:$){32}){32}){32}){2}"),
      () => refusal("(?:(?:(?:(?:(?:$){32}){32}){32}){32}){32}"),
    );
    expect(value).toBe("too complex to check");
    expect(ms).toBeLessThan(limit);
  });

  it("reads web-compatibility syntax without failing", () => {
    for (const source of [
      "a{",
      "}",
      "]",
      "\\8",
      "\\c",
      "[\\d-z]",
      "[]",
      "[^]",
    ]) {
      expect(refusal(source)).toBeUndefined();
    }
  });
});
