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
 * w31-routine/280: the register, holdings and capital gains read an `account` value
 * that is no account name as `bea report` does, with Python 3.12's
 * `re.compile(value, re.IGNORECASE).search`. This copy of the ledger service's
 * port answers the shared table as the ledger's copy does.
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
      expect(() => translatePythonPattern(pattern)).toThrow(PythonPatternError);
    },
  );

  it.each(UNSUPPORTED)("refuses %j, naming %j", (pattern, name) => {
    expect(() => translatePythonPattern(pattern)).toThrow(
      UnsupportedPatternError,
    );
    expect(() => translatePythonPattern(pattern)).toThrow(name);
  });

  it.each(UNSET_REFERENCES)(
    "refuses %j, whose group may not have matched",
    (pattern) => {
      expect(() => translatePythonPattern(pattern)).toThrow("refers back");
    },
  );
});

/**
 * w31-routine/317: the ledger service reads Beancount's `onecommodity` and
 * `check_commodity` patterns where case counts; this copy answers that table
 * as the ledger's copy does.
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

  it.each(CASE_UNSUPPORTED)("refuses %j, naming %j", (pattern, name) => {
    expect(() => caseSensitive(pattern)).toThrow(UnsupportedPatternError);
    expect(() => caseSensitive(pattern)).toThrow(name);
  });
});

/**
 * The ledger service keeps the port for the journal's `filter` and `account`
 * (w31-routine/278), and the limits on how complex such a pattern may be, which this
 * package holds the register, holdings and capital gains' `account` to
 * (w31-routine/387). Packages import nothing from each other, so the copies are
 * compared here.
 */
describe("the ledger service's copy", () => {
  const copy = (file: string) =>
    path.resolve(
      __dirname,
      "../../../../../../ledger/src/foundation/rustledger",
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
