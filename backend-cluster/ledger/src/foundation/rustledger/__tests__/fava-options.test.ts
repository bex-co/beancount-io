import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { DirectiveJson } from "@rustledger/wasm";
import {
  formatFiscalYearEnd,
  locateCustomEntries,
  parseFavaOptions,
} from "@/foundation/rustledger/fava-options";
import golden from "./fava-options.golden.json";

/**
 * GOLDEN VALUES (fava-options.golden.json) were produced by the REAL fava-slim +
 * beancount via the in-repo venv:
 *
 *   cd backend-cluster/beancount-ledger
 *   ./.venv/bin/python -c "
 *     from beancount import loader
 *     from fava.core.fava_options import parse_options
 *     from fava.beans.abc import Custom
 *     entries, _e, _o = loader.load_string(SOURCE)
 *     opts, _errs = parse_options([e for e in entries if isinstance(e, Custom)])
 *     # -> project onto the FavaOptionsPublic subset (reports.py)"
 *
 * i.e. exactly what the `getLedgerFavaOptions` endpoint returns as
 * `FavaOptionsPublic` (reports.py -> ledger.fava_options).
 *
 * DIRECTIVE FIXTURES below mirror the REAL rustledger WASM parse of the same
 * sources: rustledger emits each positional value as a `TypedValueJson`
 * (`{ type: "string", value }` for a quoted string, `{ type: "amount", value: {
 * number, currency } }` for `100.00 USD`, etc.). Both halves are hard-coded here
 * so the pure mapper is asserted against a Fava-exact target without loading WASM
 * under jest.
 */

/** rustledger custom directive for `custom "TYPE" "a" "b" ...` with string values. */
function customStrings(
  customType: string,
  date: string,
  ...strings: string[]
): DirectiveJson {
  return {
    type: "custom",
    date,
    custom_type: customType,
    values: strings.map((value) => ({ type: "string", value })),
  };
}

/** A non-custom directive, to prove it is ignored. */
const OPEN_DIRECTIVE: DirectiveJson = {
  type: "open",
  date: "2024-01-01",
  account: "Assets:Checking",
  currencies: ["USD"],
};

describe("parseFavaOptions", () => {
  it("returns Fava defaults when there are no fava custom directives", () => {
    expect(parseFavaOptions([OPEN_DIRECTIVE])).toEqual(golden.empty);
  });

  it("returns Fava defaults for an empty directive list", () => {
    expect(parseFavaOptions([])).toEqual(golden.empty);
  });

  it("parses the full set of options (Fava-exact golden)", () => {
    const directives: DirectiveJson[] = [
      customStrings(
        "fava-option",
        "2016-01-01",
        "account-journal-include-children",
        "false",
      ),
      customStrings("fava-option", "2016-01-01", "auto-reload", "true"),
      customStrings(
        "fava-option",
        "2016-01-01",
        "collapse-pattern",
        "Assets:.*",
      ),
      customStrings(
        "fava-option",
        "2016-01-01",
        "collapse-pattern",
        "Expenses:Food",
      ),
      customStrings(
        "fava-option",
        "2016-01-01",
        "conversion-currencies",
        "USD EUR CAD",
      ),
      customStrings("fava-option", "2016-01-01", "currency-column", "80"),
      customStrings(
        "fava-option",
        "2016-01-01",
        "default-page",
        "balance_sheet/",
      ),
      customStrings("fava-option", "2016-01-01", "fiscal-year-end", "04-01"),
      customStrings("fava-option", "2016-01-01", "indent", "4"),
      customStrings(
        "fava-option",
        "2016-01-01",
        "invert-income-liabilities-equity",
        "true",
      ),
      customStrings("fava-option", "2016-01-01", "language", "de"),
      customStrings("fava-option", "2016-01-01", "locale", "en_US"),
      customStrings(
        "fava-option",
        "2016-01-01",
        "show-accounts-with-zero-balance",
        "false",
      ),
      customStrings(
        "fava-option",
        "2016-01-01",
        "show-accounts-with-zero-transactions",
        "false",
      ),
      customStrings(
        "fava-option",
        "2016-01-01",
        "show-closed-accounts",
        "true",
      ),
      customStrings("fava-option", "2016-01-01", "sidebar-show-queries", "10"),
      customStrings("fava-option", "2016-01-01", "unrealized", "MyUnrealized"),
      customStrings("fava-option", "2016-01-01", "upcoming-events", "14"),
      customStrings(
        "fava-option",
        "2016-01-01",
        "uptodate-indicator-grey-lookback-days",
        "30",
      ),
      customStrings("fava-option", "2016-01-01", "use-external-editor", "true"),
      OPEN_DIRECTIVE,
    ];
    expect(parseFavaOptions(directives)).toEqual(golden.full);
  });

  it("skips unknown keys, bad ints, invalid FYE, missing values; last-wins on dup; ignores non-fava customs", () => {
    // A `budget` custom (with an amount value) and a `beancountio-option` custom
    // must be ignored entirely. `language` is set to an unvalidated value ("zz").
    const budgetWithAmount: DirectiveJson = {
      type: "custom",
      date: "2016-01-01",
      custom_type: "budget",
      values: [
        { type: "account", value: "Expenses:Food" },
        { type: "string", value: "MONTHLY" },
        { type: "amount", value: { number: "100.00", currency: "USD" } },
      ],
    };
    const directives: DirectiveJson[] = [
      customStrings("fava-option", "2016-01-01", "bogus-option", "x"),
      customStrings("fava-option", "2016-01-01", "currency-column", "notanint"),
      customStrings("fava-option", "2016-01-01", "fiscal-year-end", "13-40"),
      customStrings("fava-option", "2016-01-01", "indent"),
      customStrings("fava-option", "2016-01-01", "sidebar-show-queries", "3"),
      customStrings("fava-option", "2016-01-01", "sidebar-show-queries", "7"),
      customStrings(
        "beancountio-option",
        "2016-01-01",
        "default_file",
        "main.bean",
      ),
      budgetWithAmount,
      customStrings("fava-option", "2016-01-01", "language", "zz"),
    ];
    expect(parseFavaOptions(directives)).toEqual(golden.mixed);
  });

  it("skips a known key whose value is a non-string (amount)", () => {
    // `custom "fava-option" "currency-column" 100.00 USD` -> Python raises
    // NotAStringOptionError, so currency_column keeps its default.
    const directives: DirectiveJson[] = [
      {
        type: "custom",
        date: "2016-01-01",
        custom_type: "fava-option",
        values: [
          { type: "string", value: "currency-column" },
          { type: "amount", value: { number: "100.00", currency: "USD" } },
        ],
      },
      OPEN_DIRECTIVE,
    ];
    expect(parseFavaOptions(directives)).toEqual(golden.nonstring);
  });

  // w31-routine/427: the engine hands an unquoted number or date over as text
  // under its own tag, so a `typeof` check took `"currency-column" 80` as 80
  // while Fava 1.31 refuses it (`NotAStringOptionError`) and keeps 61. Each
  // `values` below is the live engine's parse of the line beside it (`int` is
  // a tag the engine emits that `TypedValueJson` does not declare), and each
  // expected value is Fava 1.31's `parse_options` for the same text.
  const option = (name: string, value: unknown): DirectiveJson =>
    ({
      type: "custom",
      date: "2026-01-01",
      custom_type: "fava-option",
      values: [{ type: "string", value: name }, value],
    }) as DirectiveJson;

  it("refuses a value that is not a str to Python and keeps the default, as Fava 1.31 does (w31-routine/427)", () => {
    const directives = [
      // currency-column 80
      option("currency-column", { type: "int", value: "80" }),
      // indent 4
      option("indent", { type: "int", value: "4" }),
      // sidebar-show-queries 3
      option("sidebar-show-queries", { type: "int", value: "3" }),
      // default-page 12.5
      option("default-page", { type: "number", value: "12.5" }),
      // upcoming-events 2026-01-09
      option("upcoming-events", { type: "date", value: "2026-01-09" }),
      // fiscal-year-end 2026-06-30
      option("fiscal-year-end", { type: "date", value: "2026-06-30" }),
      // auto-reload TRUE
      option("auto-reload", { type: "bool", value: true }),
      // conversion-currencies 10 USD
      option("conversion-currencies", {
        type: "amount",
        value: { number: "10", currency: "USD" },
      }),
      // language 1
      option("language", { type: "int", value: "1" }),
    ];
    expect(parseFavaOptions(directives)).toEqual(golden.empty);
  });

  it("reads an account value as the str it is to Beancount (w31-routine/427)", () => {
    const directives = [
      // default-page Assets:Cash
      option("default-page", { type: "account", value: "Assets:Cash" }),
      // currency-column "80": the quoted control still applies.
      option("currency-column", { type: "string", value: "80" }),
    ];
    expect(parseFavaOptions(directives)).toEqual({
      ...golden.empty,
      default_page: "Assets:Cash",
      currency_column: 80,
    });
  });

  it("keeps a collapse-pattern only when Python's re compiles it (w31-routine/427)", () => {
    const pattern = (value: string) =>
      option("collapse-pattern", { type: "string", value });
    const directives = [
      pattern("Assets:("),
      pattern("a{2}{3}"),
      // JavaScript compiles these two; Python refuses them.
      pattern("(?<=a+)b"),
      pattern(String.raw`\p{L}`),
      pattern("Expenses:.*"),
      // Python compiles these two; JavaScript refuses them.
      pattern("(?P<root>Assets):Cash"),
      pattern("Income:.*+"),
      // collapse-pattern Liabilities:Card
      option("collapse-pattern", {
        type: "account",
        value: "Liabilities:Card",
      }),
      // A pattern deeper than any parser recurses compiles in neither.
      pattern(`${"(".repeat(100000)}${")".repeat(100000)}`),
    ];
    expect(parseFavaOptions(directives)).toEqual({
      ...golden.empty,
      collapse_pattern: [
        "Expenses:.*",
        "(?P<root>Assets):Cash",
        "Income:.*+",
        "Liabilities:Card",
      ],
    });
  });

  describe("collapse-pattern limits", () => {
    const published = (...patterns: string[]) =>
      parseFavaOptions(
        patterns.map((value) =>
          option("collapse-pattern", { type: "string", value }),
        ),
      ).collapse_pattern;

    it.each(["(.|.)*Z", String.raw`^(\w+:?)+$X`, "(a+)+$", ".*Trade.*:V.*"])(
      "drops %s, too complex to match, and keeps the others",
      (pattern) => {
        expect(published("Income:.*", pattern, "Expenses:.*")).toEqual([
          "Income:.*",
          "Expenses:.*",
        ]);
      },
    );

    it("publishes Fava's depth idiom as written, at any depth", () => {
      const patterns = [
        ".*:.*:.*",
        ".*:.*:.*:.*",
        "^.*:.*:.*:.*:.*$",
        "Assets:.*:.*:.*",
        "[^:]+:[^:]+:[^:]+",
      ];
      expect(published(...patterns)).toEqual(patterns);
    });

    it("reads the first 32 entries", () => {
      const patterns = Array.from({ length: 33 }, (_, i) => `Assets:Bank${i}`);
      expect(published(...patterns)).toEqual(patterns.slice(0, 32));
    });

    it("matches the depth idiom as the dashboard does", () => {
      const rewrite = (path: string) =>
        /pattern\.replace\((.+)\);/u.exec(
          readFileSync(join(__dirname, path), "utf8"),
        )?.[1];
      const own = rewrite("../fava-options.ts");
      expect(own).toBeDefined();
      expect(
        rewrite(
          "../../../../../../dashboard/src/features/reports/balance-sheet/collapsed-accounts.ts",
        ),
      ).toBe(own);
    });
  });

  it("rejects 02-29 as a fiscal year end (2001 is non-leap) -> default", () => {
    const directives: DirectiveJson[] = [
      customStrings("fava-option", "2016-01-01", "fiscal-year-end", "02-29"),
    ];
    expect(parseFavaOptions(directives)).toEqual(golden.fye_feb29);
  });

  it("accepts 02-28 as a fiscal year end", () => {
    const directives: DirectiveJson[] = [
      customStrings("fava-option", "2016-01-01", "fiscal-year-end", "02-28"),
    ];
    expect(parseFavaOptions(directives)).toEqual(golden.fye_feb28);
  });

  it("refuses a fiscal year end month outside 1-24 -> default (w31-routine/211)", () => {
    // Fava 1.31's `FiscalYearEnd.__init__` raises "Invalid fiscal year end
    // month", so the option keeps `12-31`, as `bea` does (w5/809).
    for (const value of ["00-31", "25-31", "99-31"]) {
      const directives: DirectiveJson[] = [
        customStrings("fava-option", "2016-01-01", "fiscal-year-end", value),
      ];
      expect(parseFavaOptions(directives).fiscal_year_end).toEqual({
        month: 12,
        day: 31,
      });
    }
  });

  it("accepts months 13-24 as a year end in the next calendar year", () => {
    for (const value of ["13-31", "15-31", "24-31"]) {
      const directives: DirectiveJson[] = [
        customStrings("fava-option", "2016-01-01", "fiscal-year-end", value),
      ];
      const parsed = parseFavaOptions(directives).fiscal_year_end;
      expect(formatFiscalYearEnd(parsed)).toBe(value);
    }
    // The day is checked against the month of the year: `14-29` is
    // February 29, which 2001 does not have.
    const directives: DirectiveJson[] = [
      customStrings("fava-option", "2016-01-01", "fiscal-year-end", "14-29"),
    ];
    expect(parseFavaOptions(directives).fiscal_year_end).toEqual({
      month: 12,
      day: 31,
    });
  });

  it("parses a single conversion currency into a one-element list", () => {
    const directives: DirectiveJson[] = [
      customStrings(
        "fava-option",
        "2016-01-01",
        "conversion-currencies",
        "USD",
      ),
    ];
    expect(parseFavaOptions(directives)).toEqual(golden.conv_single);
  });
});

describe("formatFiscalYearEnd (#3 — feeds the MM-DD back to the time filter)", () => {
  it("zero-pads month and day", () => {
    expect(formatFiscalYearEnd({ month: 6, day: 30 })).toBe("06-30");
    expect(formatFiscalYearEnd({ month: 12, day: 31 })).toBe("12-31");
  });

  it("round-trips a ledger's fiscal-year-end back to its MM-DD string", () => {
    const directives: DirectiveJson[] = [
      customStrings("fava-option", "2016-01-01", "fiscal-year-end", "06-30"),
    ];
    const parsed = parseFavaOptions(directives).fiscal_year_end;
    expect(formatFiscalYearEnd(parsed)).toBe("06-30");
  });

  it("defaults to 12-31 when no fiscal-year-end is declared", () => {
    const parsed = parseFavaOptions([]).fiscal_year_end;
    expect(formatFiscalYearEnd(parsed)).toBe("12-31");
  });
});

// w31-routine/568: locateCustomEntries must normalize BOM, recovered, indented,
// and date-glued custom blocks so custom diagnostics keep their file:line.
describe("locateCustomEntries (w31-routine/568)", () => {
  const custom = (date: string, type: string) =>
    ({
      type: "custom",
      date,
      custom_type: type,
      values: [],
    }) as Extract<DirectiveJson, { type: "custom" }>;

  const key = {
    written: (text: string) => {
      const m = /^(\d{4}-\d{2}-\d{2})[ \t]*custom[ \t]*"([^"]+)"/u.exec(text);
      return m ? `${m[1]}:${m[2]}` : undefined;
    },
    entry: (entry: Extract<DirectiveJson, { type: "custom" }>) =>
      `${entry.date}:${entry.custom_type}`,
  };

  it("locates BOM-prefixed, date-glued, indented, and recovered custom entries", () => {
    const files = {
      "main.bean": [
        '\uFEFF2026-01-01custom "bom-glued"',
        "",
        '  2026-01-02 custom "indented"',
        // Blank: a date indented under an entry drops it, as in stock (w6/m14).
        "",
        '  2026-01-03custom "indented-glued"',
        "",
        'junk 2026-01-04 custom "recovered-junk"',
        "",
        '#TODO 2026-01-05custom "recovered-tag"',
        "",
        'option "title" "x" 2026-01-06 custom "recovered-option"',
        "",
      ].join("\n"),
    };
    const entries = [
      custom("2026-01-01", "bom-glued"),
      custom("2026-01-02", "indented"),
      custom("2026-01-03", "indented-glued"),
      custom("2026-01-04", "recovered-junk"),
      custom("2026-01-05", "recovered-tag"),
      custom("2026-01-06", "recovered-option"),
    ];
    expect(locateCustomEntries(entries, files, "main.bean", [key])).toEqual([
      { file: "main.bean", line: 1 },
      { file: "main.bean", line: 3 },
      { file: "main.bean", line: 5 },
      { file: "main.bean", line: 7 },
      { file: "main.bean", line: 9 },
      { file: "main.bean", line: 11 },
    ]);
  });
});
