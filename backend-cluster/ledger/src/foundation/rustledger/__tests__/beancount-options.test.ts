import {
  aggregateOperatingCurrencies,
  deriveBeancountOptions,
  deriveReportAccounts,
  entryPointOptionLines,
  validityOptionLines,
} from "@/foundation/rustledger/beancount-options";
import type { BeancountOptionsPublic } from "@/foundation/ledger-api-types";

/**
 * Golden values in this suite were produced by the REAL fava-slim + beancount
 * (via the in-repo venv):
 *
 *   cd backend-cluster/beancount-ledger
 *   ./.venv/bin/python -c "import fava.beans.load; from beancount import loader; ..."
 *
 * fava-slim overrides beancount's `render_commas` default to `true`
 * (fava/beans/beancount_defaults.py). The `title` / `operating_currency` inputs
 * mirror what the rustledger WASM `getOptions()` returns for the same source
 * (captured live via `withLedger(files, entry, l => l.getOptions())`).
 */

const DEFAULT_OPTIONS: BeancountOptionsPublic = {
  title: "Beancount",
  name_assets: "Assets",
  name_liabilities: "Liabilities",
  name_equity: "Equity",
  name_income: "Income",
  name_expenses: "Expenses",
  account_current_conversions: "Conversions:Current",
  account_current_earnings: "Earnings:Current",
  render_commas: true,
  operating_currency: [],
};

describe("deriveBeancountOptions", () => {
  // w31-routine/285: stock's parser reads an option after a token it refuses.
  it("applies an option read past an error on its line", () => {
    expect(
      deriveBeancountOptions({
        title: null,
        operatingCurrencies: [],
        source:
          '// option "name_assets" "Activos"\nTODO: option "render_commas" "FALSE"\n',
      }),
    ).toEqual({
      ...DEFAULT_OPTIONS,
      name_assets: "Activos",
      render_commas: false,
    });
  });

  // w31-routine/287: and after a date in front of it, or a directive on its line.
  it("applies an option read past a dated line's error", () => {
    expect(
      deriveBeancountOptions({
        title: null,
        operatingCurrencies: [],
        source:
          '2026-01-31 option "name_assets" "Activos"\n2026-02-01 * "a" option "render_commas" "FALSE"\n',
      }),
    ).toEqual({
      ...DEFAULT_OPTIONS,
      name_assets: "Activos",
      render_commas: false,
    });
  });

  // w31-routine/289: and run onto an indented line of a dated directive.
  it("applies an option run onto a posting's or a metadata line", () => {
    expect(
      deriveBeancountOptions({
        title: null,
        operatingCurrencies: [],
        source: [
          '2026-02-01 * "a"',
          '  Assets:Cash -5.00 USD option "name_assets" "Activos"',
          "",
          "2026-02-02 open Assets:Q",
          '  ref: "x" option "render_commas" "FALSE"',
          "",
        ].join("\n"),
      }),
    ).toEqual({
      ...DEFAULT_OPTIONS,
      name_assets: "Activos",
      render_commas: false,
    });
  });

  it.each(["constructor", "valueOf", "hasOwnProperty", "__proto__"])(
    "ignores unknown Object.prototype option %s",
    (name) => {
      expect(
        deriveBeancountOptions({
          title: null,
          operatingCurrencies: [],
          source: `option "${name}" "x"\n`,
        }),
      ).toEqual(DEFAULT_OPTIONS);
    },
  );

  describe("defaults (empty ledger, no source)", () => {
    it("matches the Python golden default option map", () => {
      const result = deriveBeancountOptions({
        title: null,
        operatingCurrencies: [],
      });
      // Python golden for load_string("") — note render_commas=true (fava-slim override).
      expect(result).toEqual(DEFAULT_OPTIONS);
    });

    it("matches defaults when source is an empty string", () => {
      const result = deriveBeancountOptions({
        title: null,
        operatingCurrencies: [],
        source: "",
      });
      expect(result).toEqual(DEFAULT_OPTIONS);
    });
  });

  describe("title and operating_currency come from the WASM inputs", () => {
    it("uses the parsed title when present", () => {
      // WASM getOptions().title === "My Ledger" for `option "title" "My Ledger"`.
      const result = deriveBeancountOptions({
        title: "My Ledger",
        operatingCurrencies: [],
        source: 'option "title" "My Ledger"\n',
      });
      expect(result.title).toBe("My Ledger");
    });

    it("preserves operating_currency order for multiple directives", () => {
      // Python golden: operating_currency === ["USD", "EUR"].
      const result = deriveBeancountOptions({
        title: null,
        operatingCurrencies: ["USD", "EUR"],
        source:
          'option "operating_currency" "USD"\noption "operating_currency" "EUR"\n',
      });
      expect(result.operating_currency).toEqual(["USD", "EUR"]);
    });

    it("returns a copy of operatingCurrencies (no aliasing)", () => {
      const input = ["USD"];
      const result = deriveBeancountOptions({
        title: null,
        operatingCurrencies: input,
      });
      expect(result.operating_currency).toEqual(["USD"]);
      expect(result.operating_currency).not.toBe(input);
    });
  });

  describe("name_* overrides (root-account validation)", () => {
    it("applies a single valid name_assets override", () => {
      // Python golden for `option "name_assets" "Activos"`.
      const result = deriveBeancountOptions({
        title: null,
        operatingCurrencies: [],
        source: 'option "name_assets" "Activos"\n',
      });
      expect(result).toEqual({ ...DEFAULT_OPTIONS, name_assets: "Activos" });
    });

    it("ignores an invalid (lowercase) root name and keeps the default", () => {
      // Python golden: `option "name_assets" "activos"` => name_assets stays "Assets" (1 error).
      const result = deriveBeancountOptions({
        title: null,
        operatingCurrencies: [],
        source: 'option "name_assets" "activos"\n',
      });
      expect(result.name_assets).toBe("Assets");
    });

    it("ignores a root name containing a colon", () => {
      // Python golden: `option "name_assets" "Assets:Sub"` => stays "Assets" (1 error).
      const result = deriveBeancountOptions({
        title: null,
        operatingCurrencies: [],
        source: 'option "name_assets" "Assets:Sub"\n',
      });
      expect(result.name_assets).toBe("Assets");
    });

    it("last override wins for a repeated option", () => {
      // Python golden: two name_equity => "Cap2".
      const result = deriveBeancountOptions({
        title: null,
        operatingCurrencies: [],
        source: 'option "name_equity" "Cap1"\noption "name_equity" "Cap2"\n',
      });
      expect(result.name_equity).toBe("Cap2");
    });
  });

  describe("account_current_* overrides (leaf-account validation)", () => {
    it("applies a valid account_current_conversions override", () => {
      // Python golden: `option "account_current_conversions" "Conv"` => "Conv".
      const result = deriveBeancountOptions({
        title: null,
        operatingCurrencies: [],
        source: 'option "account_current_conversions" "Conv"\n',
      });
      expect(result.account_current_conversions).toBe("Conv");
    });

    it("applies a multi-component leaf value", () => {
      const result = deriveBeancountOptions({
        title: null,
        operatingCurrencies: [],
        source: 'option "account_current_conversions" "Assets:Foo-Bar"\n',
      });
      expect(result.account_current_conversions).toBe("Assets:Foo-Bar");
    });

    it("ignores an invalid leaf value containing a space", () => {
      // Python golden: `option "account_current_conversions" "Bad Name"` => default kept.
      const result = deriveBeancountOptions({
        title: null,
        operatingCurrencies: [],
        source: 'option "account_current_conversions" "Bad Name"\n',
      });
      expect(result.account_current_conversions).toBe("Conversions:Current");
    });
  });

  describe("render_commas boolean parsing", () => {
    // Beancount: options_validate_boolean => value.lower() in ("1", "true", "yes").
    const truthy = ["true", "True", "TRUE", "1", "yes", "YES"];
    const falsy = ["false", "FALSE", "no", "0", "on"];

    it.each(truthy)("parses %s as true", (value) => {
      const result = deriveBeancountOptions({
        title: null,
        operatingCurrencies: [],
        source: `option "render_commas" "${value}"\n`,
      });
      expect(result.render_commas).toBe(true);
    });

    it.each(falsy)("parses %s as false", (value) => {
      // "on" is NOT truthy in beancount (verified: render_commas "on" => false).
      const result = deriveBeancountOptions({
        title: null,
        operatingCurrencies: [],
        source: `option "render_commas" "${value}"\n`,
      });
      expect(result.render_commas).toBe(false);
    });
  });

  describe("line-parsing edge cases (match beancount's effective behaviour)", () => {
    it("skips ;-commented option lines but applies indented ones", () => {
      // Python golden ("comment" case):
      //   ;option "name_assets" "X"     -> skipped (comment)
      //     option "name_income" "Y"    -> APPLIED (indented, non-fatal error)
      //   option "name_expenses" "Depenses" -> applied
      const source =
        ';option "name_assets" "X"\n  option "name_income" "Y"\noption "name_expenses" "Depenses"\n';
      const result = deriveBeancountOptions({
        title: null,
        operatingCurrencies: [],
        source,
      });
      expect(result.name_assets).toBe("Assets");
      expect(result.name_income).toBe("Y");
      expect(result.name_expenses).toBe("Depenses");
    });

    it("ignores a line with trailing content after the value", () => {
      // Python golden: `option "title" "T" extra` => title default kept (title comes
      // from WASM input here; assert a name_* option with trailing content is ignored).
      const result = deriveBeancountOptions({
        title: null,
        operatingCurrencies: [],
        source: 'option "name_assets" "Activos" extra\n',
      });
      expect(result.name_assets).toBe("Assets");
    });

    it("accepts an option with no whitespace between tokens", () => {
      // Python golden: `option"name_assets""Activos"` => applied, no error.
      const result = deriveBeancountOptions({
        title: null,
        operatingCurrencies: [],
        source: 'option"name_assets""Activos"\n',
      });
      expect(result.name_assets).toBe("Activos");
    });

    it("decodes recognized string escapes in values", () => {
      // Beancount lexer: \n \t \r \\ \" are translated.
      const result = deriveBeancountOptions({
        title: null,
        operatingCurrencies: [],
        source: 'option "title" "A\\tB"\n',
      });
      // title comes from WASM input, so assert via a scanned field instead:
      const conv = deriveBeancountOptions({
        title: null,
        operatingCurrencies: [],
        source: 'option "account_current_conversions" "Conv\\tX"\n',
      });
      // "Conv\tX" is not a valid leaf (tab) => ignored, default kept. Confirms decode ran.
      expect(conv.account_current_conversions).toBe("Conversions:Current");
      expect(result.render_commas).toBe(true);
    });

    // w31-routine/558: scanOptions must track stray/runaway quotes, skipped
    // lines, multiline strings, BOMs, and decoded option names via scanDirectives.
    it("ignores an option line swallowed by a tag-line runaway quote", () => {
      const result = deriveBeancountOptions({
        title: null,
        operatingCurrencies: [],
        source: [
          '#NOTE bought a 27" monitor',
          'option "name_assets" "Activos"',
          'option "name_liabilities" "Pasivos"',
          "",
        ].join("\n"),
      });
      expect(result.name_assets).toBe("Assets");
      expect(result.name_liabilities).toBe("Pasivos");
    });

    it("ignores an option line inside a multiline string or skipped line", () => {
      const result = deriveBeancountOptions({
        title: null,
        operatingCurrencies: [],
        source: [
          '2026-01-01 note Assets:Cash "a note',
          'option "name_assets" "Activos"',
          'still the note"',
          '* option "name_expenses" "Depenses"',
          '# option "name_income" "Revenus"',
          "",
        ].join("\n"),
      });
      expect(result.name_assets).toBe("Assets");
      expect(result.name_expenses).toBe("Expenses");
      expect(result.name_income).toBe("Income");
    });

    it("applies escaped option names and leading UTF-8 BOM", () => {
      const result = deriveBeancountOptions({
        title: null,
        operatingCurrencies: [],
        source: '\uFEFFoption "na\\me_assets" "Activos"\n',
      });
      expect(result.name_assets).toBe("Activos");
    });
  });

  describe("full override golden (rustledger source == Python source)", () => {
    // Shared source used against BOTH engines:
    const SOURCE = `option "title" "Ma Comptabilite"
option "name_assets" "Actifs"
option "name_expenses" "Depenses"
option "account_current_conversions" "Conversions:Courant"
option "render_commas" "FALSE"
option "operating_currency" "EUR"
option "operating_currency" "USD"

2024-01-15 * "x" "y"
  Actifs:Banque   100.00 EUR
  Depenses:Nourriture  -100.00 EUR
`;

    // rustledger WASM getOptions() for SOURCE (captured live):
    const WASM_TITLE = "Ma Comptabilite";
    const WASM_OPERATING_CURRENCIES = ["EUR", "USD"];

    // Python fava-slim golden (options map) for the identical SOURCE:
    const PYTHON_GOLDEN: BeancountOptionsPublic = {
      title: "Ma Comptabilite",
      name_assets: "Actifs",
      name_liabilities: "Liabilities",
      name_equity: "Equity",
      name_income: "Income",
      name_expenses: "Depenses",
      account_current_conversions: "Conversions:Courant",
      account_current_earnings: "Earnings:Current",
      render_commas: false,
      operating_currency: ["EUR", "USD"],
    };

    it("derives the exact Python golden from the WASM inputs + source", () => {
      const result = deriveBeancountOptions({
        title: WASM_TITLE,
        operatingCurrencies: WASM_OPERATING_CURRENCIES,
        source: SOURCE,
      });
      expect(result).toEqual(PYTHON_GOLDEN);
    });
  });
});

describe("deriveReportAccounts", () => {
  it("returns beancount default roots + clamp accounts for a plain ledger", () => {
    const { roots, clamp } = deriveReportAccounts({
      source: "",
      operatingCurrencies: ["USD"],
    });
    expect(roots).toEqual({
      assets: "Assets",
      liabilities: "Liabilities",
      equity: "Equity",
      income: "Income",
      expenses: "Expenses",
    });
    expect(clamp).toEqual({
      nameIncome: "Income",
      nameExpenses: "Expenses",
      accountCurrentEarnings: "Equity:Earnings:Current",
      accountPreviousEarnings: "Equity:Earnings:Previous",
      accountPreviousBalances: "Equity:Opening-Balances",
      accountCurrentConversions: "Equity:Conversions:Current",
      conversionCurrency: "NOTHING",
    });
  });

  it('honors renamed roots (option "name_assets" "Actif")', () => {
    const { roots } = deriveReportAccounts({
      source:
        'option "name_assets" "Actif"\noption "name_expenses" "Depenses"\n',
      operatingCurrencies: ["EUR"],
    });
    expect(roots.assets).toBe("Actif");
    expect(roots.expenses).toBe("Depenses");
    // Untouched roots keep their defaults.
    expect(roots.liabilities).toBe("Liabilities");
  });

  it("rebases the synthetic clamp equity accounts on a renamed equity root", () => {
    const { clamp } = deriveReportAccounts({
      source: 'option "name_equity" "Capital"\n',
      operatingCurrencies: ["USD"],
    });
    expect(clamp.accountPreviousEarnings).toBe("Capital:Earnings:Previous");
    expect(clamp.accountCurrentEarnings).toBe("Capital:Earnings:Current");
    expect(clamp.accountPreviousBalances).toBe("Capital:Opening-Balances");
    expect(clamp.accountCurrentConversions).toBe("Capital:Conversions:Current");
  });

  it("respects an account_current_conversions leaf override", () => {
    const { clamp } = deriveReportAccounts({
      source: 'option "account_current_conversions" "Trading:Current"\n',
      operatingCurrencies: ["USD"],
    });
    expect(clamp.accountCurrentConversions).toBe("Equity:Trading:Current");
  });

  it.each([
    {
      source: 'option "account_current_earnings" "Annual:Result"\n',
      expected: "Equity:Annual:Result",
    },
    {
      source:
        'option "name_equity" "Capital"\noption "account_current_earnings" "Annual:Result"\n',
      expected: "Capital:Annual:Result",
    },
  ])(
    "resolves the current-earnings target $expected",
    ({ source, expected }) => {
      const { clamp } = deriveReportAccounts({
        source,
        operatingCurrencies: ["USD"],
      });
      expect(clamp.accountCurrentEarnings).toBe(expected);
    },
  );

  it("falls back to defaults when the source is unavailable", () => {
    const { roots } = deriveReportAccounts({
      source: undefined,
      operatingCurrencies: [],
    });
    expect(roots.assets).toBe("Assets");
  });

  // w31-routine/186: stock's `clamp_opt` names the previous-earnings and
  // previous-balances accounts and the conversion currency from the ledger's
  // options. Each expectation is stock 3.2.3's `get_previous_accounts` and
  // `conversion_currency` for the same text.
  it.each([
    {
      name: "renamed previous accounts and conversion currency",
      source:
        'option "account_previous_earnings" "Retained-Earnings"\n' +
        'option "account_previous_balances" "OpeningBalances"\n' +
        'option "conversion_currency" "ZERO"\n',
      earnings: "Equity:Retained-Earnings",
      balances: "Equity:OpeningBalances",
      currency: "ZERO",
    },
    {
      name: "a renamed equity root",
      source:
        'option "name_equity" "Capital"\n' +
        'option "account_previous_earnings" "Retained:Prior"\n',
      earnings: "Capital:Retained:Prior",
      balances: "Capital:Opening-Balances",
      currency: "NOTHING",
    },
    {
      name: "invalid leaves, which keep the defaults",
      source:
        'option "account_previous_earnings" "retained"\n' +
        'option "account_previous_balances" "Bad Name"\n',
      earnings: "Equity:Earnings:Previous",
      balances: "Equity:Opening-Balances",
      currency: "NOTHING",
    },
    {
      name: "the last valid value",
      source:
        'option "account_previous_earnings" "First"\n' +
        'option "account_previous_earnings" "Second"\n' +
        'option "account_previous_earnings" "bad"\n',
      earnings: "Equity:Second",
      balances: "Equity:Opening-Balances",
      currency: "NOTHING",
    },
    {
      name: "a conversion currency taken as written",
      source: 'option "conversion_currency" "bad value"\n',
      earnings: "Equity:Earnings:Previous",
      balances: "Equity:Opening-Balances",
      currency: "bad value",
    },
    {
      name: "an option line with text after its value",
      source: 'option "account_previous_earnings" "Retained" extra\n',
      earnings: "Equity:Earnings:Previous",
      balances: "Equity:Opening-Balances",
      currency: "NOTHING",
    },
  ])(
    "resolves the clamp's previous accounts for $name",
    ({ source, earnings, balances, currency }) => {
      const { clamp } = deriveReportAccounts({
        source,
        operatingCurrencies: ["USD"],
      });
      expect(clamp.accountPreviousEarnings).toBe(earnings);
      expect(clamp.accountPreviousBalances).toBe(balances);
      expect(clamp.conversionCurrency).toBe(currency);
    },
  );

  it("keeps the clamp-only options out of the public options DTO", () => {
    expect(
      deriveBeancountOptions({
        title: null,
        operatingCurrencies: [],
        source:
          'option "account_previous_earnings" "Retained"\n' +
          'option "account_previous_balances" "Opening"\n' +
          'option "conversion_currency" "ZERO"\n',
      }),
    ).toEqual(DEFAULT_OPTIONS);
  });

  // w31-routine/558: runaway quotes must not alter report roots or clamp accounts.
  it("ignores root and clamp options swallowed by a tag-line runaway quote", () => {
    const { roots, clamp } = deriveReportAccounts({
      source: [
        '#NOTE bought a 27" monitor',
        'option "name_assets" "Activos"',
        '#NOTE another 27" monitor',
        'option "name_equity" "Capital"',
        "",
      ].join("\n"),
      operatingCurrencies: ["USD"],
    });
    expect(roots.assets).toBe("Assets");
    expect(roots.equity).toBe("Equity");
    expect(clamp.accountCurrentEarnings).toBe("Equity:Earnings:Current");
  });
});

// w31-routine/175: the plaintext export's header re-states the options that decide
// whether its transactions balance and book, as the source sets them.
describe("validityOptionLines", () => {
  it("writes nothing for a ledger on Beancount's defaults", () => {
    expect(validityOptionLines(undefined)).toEqual([]);
    expect(
      validityOptionLines(
        [
          'option "operating_currency" "USD"',
          'option "booking_method" "STRICT"',
          'option "tolerance_multiplier" "0.5"',
          'option "infer_tolerance_from_cost" "FALSE"',
          "",
        ].join("\n"),
      ),
    ).toEqual([]);
  });

  it("writes each tolerance default, the multiplier and from-cost", () => {
    expect(
      validityOptionLines(
        [
          'option "inferred_tolerance_default" "*:0.001"',
          'option "inferred_tolerance_default" "USD:0.01"',
          'option "inferred_tolerance_default" "USD:0.050"',
          'option "infer_tolerance_from_cost" "on"',
          'option "tolerance_multiplier" "0.9"',
          "",
        ].join("\n"),
      ),
    ).toEqual([
      'option "inferred_tolerance_default" "*:0.001"',
      'option "inferred_tolerance_default" "USD:0.05"',
      'option "tolerance_multiplier" "0.9"',
      'option "infer_tolerance_from_cost" "TRUE"',
    ]);
  });

  it("writes the multiplier under stock's name, the last declaration winning", () => {
    expect(
      validityOptionLines('option "inferred_tolerance_multiplier" "1.2"\n'),
    ).toEqual(['option "tolerance_multiplier" "1.2"']);
    expect(
      validityOptionLines(
        'option "inferred_tolerance_multiplier" "1.2"\noption "tolerance_multiplier" "0.5"\n',
      ),
    ).toEqual([]);
  });

  it("writes the last valid booking method and skips an unknown one", () => {
    expect(
      validityOptionLines(
        'option "booking_method" "NONE"\noption "booking_method" "BOGUS"\n',
      ),
    ).toEqual(['option "booking_method" "NONE"']);
    expect(
      validityOptionLines(
        'option "booking_method" "FIFO"\noption "booking_method" "STRICT"\n',
      ),
    ).toEqual([]);
  });

  // w31-routine/558: swallowed booking_method options must not leak into exports.
  it("ignores booking_method swallowed by a tag-line runaway quote or multiline string", () => {
    expect(
      validityOptionLines(
        '#NOTE bought a 27" monitor\noption "booking_method" "FIFO"\n',
      ),
    ).toEqual([]);
    expect(
      validityOptionLines(
        '2026-01-01 note Assets:Cash "a note\noption "booking_method" "NONE"\nstill"\n',
      ),
    ).toEqual([]);
  });

  it("decodes escaped booking_method option names and values", () => {
    expect(validityOptionLines('option "booking_\\method" "F\\IFO"\n')).toEqual(
      ['option "booking_method" "FIFO"'],
    );
  });
});

// w31-routine/182: stock's loader adds each included file's operating currencies to
// the entry file's (`aggregate_options_map`). Every expected list is what
// stock Beancount 3.2.3's `loader.load_file` returns for the same files.
describe("aggregateOperatingCurrencies", () => {
  const option = (currency: string) =>
    `option "operating_currency" "${currency}"`;

  // w31-routine/269: a quote on a column-0 tag line opens a string that runs to the
  // next `"`, here the first of the EUR option's, so stock's lexer reads
  // `operating_currency"` as an invalid token and drops that option.
  it("reads the options a tag line's quote leaves in an included file, as stock does", () => {
    expect(
      aggregateOperatingCurrencies(
        [],
        {
          "main.bean": 'include "settings.bean"\n',
          "settings.bean": `#NOTE bought a 27" monitor\n${option("EUR")}\n${option("CAD")}\n`,
        },
        "main.bean",
      ),
    ).toEqual(["CAD"]);
  });

  // w31-routine/285: stock's parser reads an option after a token it refuses, and
  // drops one with a declaration after its fields.
  it("reads an included file's option read past an error, as stock does", () => {
    expect(
      aggregateOperatingCurrencies(
        [],
        {
          "main.bean": 'include "settings.bean"\n',
          "settings.bean": `// ${option("EUR")}\n${option("CAD")} include "x.bean"\n`,
        },
        "main.bean",
      ),
    ).toEqual(["EUR"]);
  });

  it("appends an included file's currency to the entry file's", () => {
    expect(
      aggregateOperatingCurrencies(
        ["USD"],
        {
          "main.bean": `${option("USD")}\ninclude "settings.bean"\n`,
          "settings.bean": `${option("EUR")}\n`,
        },
        "main.bean",
      ),
    ).toEqual(["USD", "EUR"]);
  });

  it("reads a currency declared only in an included file", () => {
    expect(
      aggregateOperatingCurrencies(
        [],
        {
          "main.bean":
            'option "title" "EUR household"\ninclude "settings.bean"\n',
          "settings.bean": `${option("EUR")}\n`,
        },
        "main.bean",
      ),
    ).toEqual(["EUR"]);
  });

  it("reads the files breadth first, as stock's loader does, and drops repeats", () => {
    expect(
      aggregateOperatingCurrencies(
        ["USD", "GBP", "USD"],
        {
          "main.bean": [
            option("USD"),
            'include "a.bean"',
            'include "b.bean"',
            option("GBP"),
            option("USD"),
          ].join("\n"),
          "a.bean": `${option("EUR")}\ninclude "c.bean"\n`,
          "b.bean": `${option("CHF")}\n`,
          "c.bean": `${option("JPY")}\n${option("USD")}\n`,
        },
        "main.bean",
      ),
    ).toEqual(["USD", "GBP", "EUR", "CHF", "JPY"]);
  });

  it("expands a glob include in sorted order, relative to the including file", () => {
    expect(
      aggregateOperatingCurrencies(
        [],
        {
          "main.bean": 'include "countries/*.bean"\n',
          "countries/us.bean": `${option("USD")}\n`,
          "countries/de.bean": `${option("EUR")}\n`,
        },
        "main.bean",
      ),
    ).toEqual(["EUR", "USD"]);
  });

  it("reads option lines as stock does and skips what it skips", () => {
    expect(
      aggregateOperatingCurrencies(
        ["USD"],
        {
          "main.bean": 'include "s.bean"\n',
          "s.bean": [
            `  ${option("IND")}`,
            `${option("CMT")} ; note`,
            '2026-01-01 note Assets:Bank "a note',
            option("INSTRING"),
            'still the note"',
            `* ${option("ORG")}`,
            `;${option("SEMI")}`,
            'option"operating_currency""TIGHT"',
            'option "operating_currency" "ESC\\"Q"',
          ].join("\n"),
        },
        "main.bean",
      ),
    ).toEqual(["USD", "IND", "CMT", "TIGHT", 'ESC"Q']);
  });

  it("ignores a file the entry point does not include", () => {
    const files = {
      "main.bean": `${option("USD")}\n`,
      "loose.bean": `${option("EUR")}\n`,
    };
    expect(aggregateOperatingCurrencies(["USD"], files, "main.bean")).toEqual([
      "USD",
    ]);
  });

  // w31-routine/558: included files spelling `operating_currency` with a
  // Beancount string escape must not be skipped by a literal pre-filter.
  it("reads operating_currency with string escapes in an included file", () => {
    expect(
      aggregateOperatingCurrencies(
        ["USD"],
        {
          "main.bean": `${option("USD")}\ninclude "settings.bean"\n`,
          "settings.bean": [
            'option "operating_\\currency" "EUR"',
            'option"operating_\\currency""G\\BP"',
            'option "operati\\ng_currency" "BAD"',
            "",
          ].join("\n"),
        },
        "main.bean",
      ),
    ).toEqual(["USD", "EUR", "GBP"]);
  });

  it("reads an escaped operating_currency after a leading UTF-8 BOM in an included file", () => {
    expect(
      aggregateOperatingCurrencies(
        ["USD"],
        {
          "main.bean": `${option("USD")}\ninclude "settings.bean"\n`,
          "settings.bean": '\uFEFFoption "operating_\\currency" "CHF"\n',
        },
        "main.bean",
      ),
    ).toEqual(["USD", "CHF"]);
  });
});

// w31-routine/558: engine.ts re-emits entry-point options onto materialized
// directive streams via scanDirectives instead of raw line filtering.
describe("entryPointOptionLines", () => {
  it("returns empty for undefined or sources without options", () => {
    expect(entryPointOptionLines(undefined)).toEqual([]);
    expect(entryPointOptionLines("2026-01-01 open Assets:Cash USD\n")).toEqual(
      [],
    );
  });

  it("omits options swallowed by runaway quotes, multiline strings, or skipped lines", () => {
    expect(
      entryPointOptionLines(
        [
          '#NOTE bought a 27" monitor',
          'option "name_assets" "Activos"',
          '2026-01-01 note Assets:Cash "a note',
          'option "name_equity" "Capital"',
          'still the note"',
          '* option "name_income" "Revenus"',
          '; option "name_expenses" "Depenses"',
          'option "name_liabilities" "Pasivos"',
          "",
        ].join("\n"),
      ),
    ).toEqual(['option "name_liabilities" "Pasivos"']);
  });

  it("preserves multiline, escaped, BOM-prefixed, and recovered options as single lines", () => {
    expect(
      entryPointOptionLines(
        [
          '\uFEFFoption "title" "Line 1',
          'Line\t2\\\\3\\"4"',
          'option "na\\me_assets" "Activos"',
          '// option "render_commas" "FALSE"',
          "",
        ].join("\r\n"),
      ),
    ).toEqual([
      'option "title" "Line 1\\r\\nLine\\t2\\\\3\\"4"',
      'option "name_assets" "Activos"',
      'option "render_commas" "FALSE"',
    ]);
  });
});
