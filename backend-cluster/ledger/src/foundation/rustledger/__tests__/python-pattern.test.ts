import { readFileSync } from "fs";
import path from "path";
import {
  PATTERN_FLAGS,
  PythonPatternError,
  translatePythonPattern,
  UnsupportedPatternError,
} from "../python-pattern";
import {
  CASE_UNSUPPORTED,
  PYTHON_ANSWERS,
  PYTHON_CASE_ANSWERS,
  PYTHON_REFUSES,
  UNSET_REFERENCES,
  UNSUPPORTED,
} from "./python-pattern-cases";

/**
 * w31-routine/278: a filter pattern is read as Python 3.12's `re` reads a `str`
 * pattern, as Fava 1.31's `Match` compiles it (`re.IGNORECASE`). Each row's
 * answer is `bool(re.compile(pattern, re.IGNORECASE).search(text))` on
 * Python 3.12.
 */
const search = (pattern: string, text: string): boolean =>
  new RegExp(translatePythonPattern(pattern), PATTERN_FLAGS).test(text);

describe("translatePythonPattern", () => {
  it.each(PYTHON_ANSWERS)(
    "searches %j in %j as Python's re does",
    (pattern, text, expected) => {
      expect(search(pattern, text)).toBe(expected);
    },
  );

  it.each(PYTHON_REFUSES)(
    "reports %j as a pattern Python's re refuses",
    (pattern) => {
      // Fava then compares the value as plain text.
      expect(() => translatePythonPattern(pattern)).toThrow(PythonPatternError);
    },
  );

  it.each(UNSUPPORTED)("refuses %j, naming %j", (pattern, name) => {
    expect(() => translatePythonPattern(pattern)).toThrow(
      UnsupportedPatternError,
    );
    expect(() => translatePythonPattern(pattern)).toThrow(name);
  });

  // JavaScript reads a reference to a group that did not match as empty
  // text; Python's re fails it. `(a)?b\1` finds "b" in JavaScript, not Python.
  it.each(UNSET_REFERENCES)(
    "refuses %j, whose group may not have matched",
    (pattern) => {
      expect(() => translatePythonPattern(pattern)).toThrow("refers back");
    },
  );

  it("still reads a reference to a group that always matched first", () => {
    expect(search("(a)\\1|b", "aa")).toBe(true);
    expect(search("(?:(a)\\1)+", "aa")).toBe(true);
    expect(search("(?P<x>ab)c(?P=x)", "abcab")).toBe(true);
    expect(search("(?=(a))\\1", "a")).toBe(true);
  });

  it("refuses the first unsupported construct unless Python refuses the pattern", () => {
    expect(() => translatePythonPattern("(?a)\\w(")).toThrow(
      PythonPatternError,
    );
  });
});

/**
 * w31-routine/317: Beancount's `onecommodity` and `check_commodity` compile their
 * patterns with `re.compile(pattern)`, where case counts; `(?i)` and
 * `(?i:…)` ignore it as Python's ignore-case does.
 */
describe("translatePythonPattern where case counts", () => {
  const caseSensitive = (pattern: string) =>
    translatePythonPattern(pattern, { ignoreCase: false });

  it.each(PYTHON_CASE_ANSWERS)(
    "searches %j in %j as Python's re does",
    (pattern, text, expected) => {
      expect(new RegExp(caseSensitive(pattern), "u").test(text)).toBe(expected);
    },
  );

  it.each(PYTHON_REFUSES)(
    "reports %j as a pattern Python's re refuses",
    (pattern) => {
      expect(() => caseSensitive(pattern)).toThrow(PythonPatternError);
    },
  );

  it.each([
    ...UNSUPPORTED.filter(([pattern]) => pattern !== "(?-i:Latte)"),
    ...CASE_UNSUPPORTED,
  ])("refuses %j, naming %j", (pattern, name) => {
    expect(() => caseSensitive(pattern)).toThrow(UnsupportedPatternError);
    expect(() => caseSensitive(pattern)).toThrow(name);
  });
});

/**
 * backend-v2 keeps its own copy of the port and of the table, for the
 * `account` argument of the register, holdings and capital gains (w31-routine/280),
 * and of the limits on how complex such a pattern may be (w31-routine/387). Packages
 * import nothing from each other, so the copies are compared here.
 */
describe("backend-v2's copy", () => {
  const copy = (file: string) =>
    path.resolve(
      __dirname,
      "../../../../../backend-v2/src/features/ledger/utils",
      file,
    );

  it.each([
    ["../python-pattern.ts", "python-pattern.ts"],
    ["./python-pattern-cases.ts", "__tests__/python-pattern-cases.ts"],
    ["../pattern-complexity.ts", "pattern-complexity.ts"],
    ["./pattern-complexity.test.ts", "__tests__/pattern-complexity.test.ts"],
    ["./growth.ts", "__tests__/growth.ts"],
  ])("of %s is the same file", (here, there) => {
    expect(readFileSync(copy(there), "utf8")).toBe(
      readFileSync(path.resolve(__dirname, here), "utf8"),
    );
  });
});
