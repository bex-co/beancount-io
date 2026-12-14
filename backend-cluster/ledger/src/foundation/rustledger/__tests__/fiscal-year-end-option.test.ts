import type { DirectiveJson, TypedValueJson } from "@rustledger/wasm";
import {
  fiscalYearEndOptionErrors,
  ledgerFiscalYearEnd,
} from "@/foundation/rustledger/fava-options";
import {
  parseDateRange,
  TimeFilterParseError,
} from "@/foundation/rustledger/directive-filter";
import { intervalRanges } from "@/foundation/rustledger/interval-series";
import { BadUserInputError } from "@/shared/errors";

/**
 * w31-routine/326. A `fiscal-year-end` option hosted could not read (`"06-31"`,
 * `"06/30"`, a misspelled `"fiscal-year-ends"`) was dropped without a word,
 * and `time=FY2026` reported calendar 2026 under the fiscal label. The
 * errors are Fava 1.31's `FavaLedger.errors` for the same lines, and the
 * refusals `bea` 0.5.0's (`_require_fiscal_year_end`), in one line.
 */

const option = (date: string, ...values: TypedValueJson[]): DirectiveJson => ({
  type: "custom",
  date,
  custom_type: "fava-option",
  values,
});
const text = (value: string): TypedValueJson => ({ type: "string", value });
const declare = (value: string, date = "2020-01-01") =>
  option(date, text("fiscal-year-end"), text(value));

/** One `main.bean`: the operating currency, then each option line. */
const ledger = (...lines: string[]) => ({
  "main.bean": ['option "operating_currency" "USD"', ...lines, ""].join("\n"),
});
const line = (value: string, date = "2020-01-01", name = "fiscal-year-end") =>
  `${date} custom "fava-option" "${name}" ${value}`;

const errorsOf = (directives: DirectiveJson[], files: Record<string, string>) =>
  fiscalYearEndOptionErrors(directives, files, "main.bean").map((error) => [
    error.file,
    error.line,
    error.message,
  ]);

const INVALID = (value: string) =>
  `Failed to parse fava-option entry: Invalid 'fiscal_year_end' option: '${value}'.`;
const UNKNOWN = (name: string) =>
  `Failed to parse fava-option entry: Unknown option \`${name}\``;

describe("fiscalYearEndOptionErrors (Fava 1.31's errors, at the line)", () => {
  it.each(["06-31", "06/30", "6-30", "garbage", "00-31", "25-31"])(
    "lists %s as Fava does",
    (value) => {
      expect(errorsOf([declare(value)], ledger(line(`"${value}"`)))).toEqual([
        ["main.bean", 2, INVALID(value)],
      ]);
    },
  );

  it("reads a missing value as the empty string", () => {
    const directive = option("2020-01-01", text("fiscal-year-end"));
    expect(errorsOf([directive], ledger(line("")))).toEqual([
      ["main.bean", 2, INVALID("")],
    ]);
  });

  it("refuses a value Python does not hold as a str, and reads an account as one", () => {
    const number = option("2020-01-01", text("fiscal-year-end"), {
      type: "number",
      value: "630",
    });
    const account = option("2020-01-01", text("fiscal-year-end"), {
      type: "account",
      value: "Assets:Checking",
    });
    expect(errorsOf([number], ledger(line("630")))).toEqual([
      [
        "main.bean",
        2,
        "Failed to parse fava-option entry: Expected string value for option `fiscal_year_end`",
      ],
    ]);
    expect(errorsOf([account], ledger(line("Assets:Checking")))).toEqual([
      ["main.bean", 2, INVALID("Assets:Checking")],
    ]);
  });

  it("lists a near miss of the name as an unknown option", () => {
    for (const name of ["fiscal-year-ends", "Fiscal-Year-End", "fiscal_end"]) {
      const directive = option("2020-01-01", text(name), text("06-30"));
      expect(
        errorsOf([directive], ledger(line('"06-30"', "2020-01-01", name))),
      ).toEqual([["main.bean", 2, UNKNOWN(name.replace(/-/g, "_"))]]);
    }
  });

  it("leaves the options it does not judge alone", () => {
    // fiscal-year-start scores 0.71 and year-end 0.70 against
    // fiscal-year-end (difflib), under bea's 0.8; the others are known.
    const directives = [
      declare("06-30"),
      option("2020-01-01", text("fiscal-year-start"), text("07-01")),
      option("2020-01-01", text("year-end"), text("06-30")),
      option("2020-01-01", text("currency-column"), text("wide")),
      option("2020-01-01", text("invert-gains-losses-colors"), text("true")),
    ];
    expect(errorsOf(directives, ledger(line('"06-30"')))).toEqual([]);
  });

  it("places each of two same-day declarations at its own line", () => {
    const files = ledger(line('"06-30"'), line('"06-31"'));
    expect(errorsOf([declare("06-30"), declare("06-31")], files)).toEqual([
      ["main.bean", 3, INVALID("06-31")],
    ]);
  });

  it("places a declaration in an included file, written with slashes", () => {
    const files = {
      "main.bean":
        'option "operating_currency" "USD"\ninclude "options.bean"\n',
      "options.bean": `; options\n\n${line('"06/30"', "2020/1/1")}\n`,
    };
    expect(errorsOf([declare("06/30")], files)).toEqual([
      ["options.bean", 3, INVALID("06/30")],
    ]);
  });

  // w31-routine/551: stock Beancount and rustledger need no space before or
  // between quoted strings and unescape the custom type (`cunescape`).
  it.each([
    '2020-01-01 custom"fava-option" "fiscal-year-end" "06-31"',
    '2020-01-01 custom"fava-option""fiscal-year-end""06-31"',
    String.raw`2020-01-01 custom "fava-opt\ion" "fiscal-year-end" "06-31"`,
  ])(
    "locates a declaration without spaces or with escaped type: %s",
    (written) => {
      expect(errorsOf([declare("06-31")], ledger(written))).toEqual([
        ["main.bean", 2, INVALID("06-31")],
      ]);
    },
  );

  // w31-routine/568: date-glued, indented, BOM-prefixed, and recovered
  // `custom "fava-option"` entries are parsed by stock Beancount and rustledger
  // and must retain their file and line in FAVA_OPTION diagnostics.
  it.each([
    ["date-glued", '2020-01-01custom "fava-option" "fiscal-year-end" "99-99"'],
    [
      "date-glued tight",
      '2020-01-01custom"fava-option""fiscal-year-end""99-99"',
    ],
    ["indented", '  2020-01-01 custom "fava-option" "fiscal-year-end" "99-99"'],
    [
      "indented date-glued",
      '  2020-01-01custom "fava-option" "fiscal-year-end" "99-99"',
    ],
    [
      "recovered after junk",
      'junk 2020-01-01 custom "fava-option" "fiscal-year-end" "99-99"',
    ],
    [
      "recovered after tag",
      '#TODO 2020-01-01 custom "fava-option" "fiscal-year-end" "99-99"',
    ],
    [
      "recovered after option trailer",
      'option "title" "x" 2020-01-01 custom "fava-option" "fiscal-year-end" "99-99"',
    ],
  ])(
    "locates %s fava-option error to file:line (w31-routine/568)",
    (_label, written) => {
      expect(errorsOf([declare("99-99")], ledger(written))).toEqual([
        ["main.bean", 2, INVALID("99-99")],
      ]);
    },
  );

  it("locates a BOM-prefixed fava-option on line 1 (w31-routine/568)", () => {
    const files = {
      "main.bean":
        '\uFEFF2020-01-01custom "fava-option" "fiscal-year-end" "99-99"\n',
    };
    expect(errorsOf([declare("99-99")], files)).toEqual([
      ["main.bean", 1, INVALID("99-99")],
    ]);
  });
});

describe("ledgerFiscalYearEnd (bea's reading)", () => {
  const read = (directives: DirectiveJson[], files = ledger()) =>
    ledgerFiscalYearEnd(directives, files, "main.bean");

  it("gives the year end in force as MM-DD, the calendar year without one", () => {
    expect(read([declare("06-30")])).toBe("06-30");
    expect(read([])).toBe("12-31");
  });

  it("reads a valid last line over an invalid earlier one", () => {
    const files = ledger(line('"06-31"'), line('"06-30"', "2021-01-01"));
    expect(
      read([declare("06-31"), declare("06-30", "2021-01-01")], files),
    ).toBe("06-30");
  });

  it("does not fall back to a valid earlier line when the last is invalid", () => {
    const files = ledger(line('"06-30"'), line('"06-31"', "2021-01-01"));
    expect(
      read([declare("06-30"), declare("06-31", "2021-01-01")], files),
    ).toEqual({
      problem: "is invalid",
      reasons: [`main.bean:3: ${INVALID("06-31")}`],
    });
  });

  it("names a near miss when nothing declares the option", () => {
    const misspelled = option(
      "2020-01-01",
      text("fiscal-year-ends"),
      text("06-30"),
    );
    const files = ledger(line('"06-30"', "2020-01-01", "fiscal-year-ends"));
    expect(read([misspelled], files)).toEqual({
      problem: "looks misspelled",
      reasons: [
        `main.bean:2: ${UNKNOWN("fiscal_year_ends")}. It looks like fiscal-year-end.`,
      ],
    });
    expect(read([misspelled, declare("06-30")], files)).toBe("06-30");
  });
});

describe("a fiscal period under an unreadable option (w31-routine/326)", () => {
  const unreadable = ledgerFiscalYearEnd(
    [declare("06-31")],
    ledger(line('"06-31"')),
    "main.bean",
  );
  const TODAY = "2026-12-04";

  it("refuses FY2026 and every other fiscal spelling, in bea's words", () => {
    expect(() => parseDateRange("FY2026", unreadable, TODAY)).toThrow(
      new TimeFilterParseError(
        "FY2026",
        `The ledger's fiscal-year-end option is invalid, so the fiscal period in time "FY2026" is undefined. main.bean:2: ${INVALID("06-31")} Declare the year end as MM-DD, such as "06-30", or name the period by calendar dates.`,
      ),
    );
    for (const time of [
      "fy2026-Q1",
      "fiscal_year",
      "fiscal_quarter-1",
      "2025-01 - FY2026",
    ]) {
      expect(() => parseDateRange(time, unreadable, TODAY)).toThrow(
        /fiscal-year-end option is invalid.*main\.bean:2/,
      );
    }
  });

  it("keeps calendar periods, and an expression that does not parse", () => {
    expect(parseDateRange("2026", unreadable, TODAY)).toEqual({
      begin: "2026-01-01",
      end: "2027-01-01",
    });
    expect(parseDateRange("year-1", unreadable, TODAY)).toEqual({
      begin: "2025-01-01",
      end: "2026-01-01",
    });
    expect(() => parseDateRange("FY2026 garbage", unreadable, TODAY)).toThrow(
      /^Failed to parse date: FY2026 garbage — time takes a year/,
    );
  });

  it("answers FY2026 by the year end once it reads", () => {
    expect(parseDateRange("FY2026", "06-30", TODAY)).toEqual({
      begin: "2025-07-01",
      end: "2026-07-01",
    });
  });

  it("refuses the fiscal intervals, naming the option, and keeps the calendar ones", () => {
    const fiscal = () =>
      intervalRanges(
        "2025-12-31",
        "2026-10-01",
        "fiscal_year",
        true,
        unreadable,
      );
    expect(fiscal).toThrow(BadUserInputError);
    expect(fiscal).toThrow(
      `The ledger's fiscal-year-end option is invalid, so the periods interval "fiscal_year" groups by are undefined. main.bean:2: ${INVALID("06-31")} Declare the year end as MM-DD, such as "06-30", or pass year.`,
    );
    expect(() =>
      intervalRanges(
        "2025-12-31",
        "2026-10-01",
        "fiscal_quarter",
        true,
        unreadable,
      ),
    ).toThrow(/groups by are undefined.*or pass quarter\.$/);
    expect(
      intervalRanges("2025-12-31", "2026-10-01", "year", true, unreadable).map(
        (range) => range.end,
      ),
    ).toEqual(["2026-01-01", "2027-01-01"]);
  });

  it("ends an unlocated reason with a full stop before the hint", () => {
    const number = option("2020-01-01", text("fiscal-year-end"), {
      type: "number",
      value: "630",
    });
    const option630 = ledgerFiscalYearEnd([number], {}, "main.bean");
    expect(() => parseDateRange("FY2026", option630, TODAY)).toThrow(
      "Failed to parse fava-option entry: Expected string value for option `fiscal_year_end`. Declare the year end",
    );
  });
});
