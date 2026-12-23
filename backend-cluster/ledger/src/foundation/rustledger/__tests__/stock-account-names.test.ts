import type { BeancountError } from "@rustledger/wasm";
import { parseableFiles } from "../parseable-files";
import {
  accountRootChanges,
  isValidLeafAccount,
  isValidRootAccount,
  withStockAccountNameErrors,
  withStockRootOptions,
} from "../stock-account-names";

/**
 * Account names stock Beancount refuses and the engine reads (w31-routine/251). Stock
 * `bean-check` 3.2.3 reports each error expected below on these lines (and
 * Fava 1.31 and `bea check` agree); rustledger 0.24.0 reads every one of
 * these ledgers clean, but the `open` of an account no root names (its
 * E1005). The live engine's reading is pinned in
 * `scripts/stock-account-names.ts`.
 */
const engineError = (
  message: string,
  code: string | null,
  file: string | null = null,
  line: number | null = null,
): BeancountError => ({
  message,
  code,
  phase: "validate",
  hint: null,
  file,
  line,
  column: line === null ? null : 1,
  end_line: null,
  end_column: null,
  severity: "error",
});

const errorsOf = (
  main: string,
  other?: Record<string, string>,
  engine: BeancountError[] = [],
) =>
  withStockAccountNameErrors(
    engine,
    { "main.bean": main, ...other },
    "main.bean",
  ).map((e) => `${e.file}:${e.line}:${e.column} ${e.code} ${e.message}`);

const check = (main: string, other?: Record<string, string>) =>
  errorsOf(main, other);

const invalid = (account: string) => `E1005 Invalid account name: ${account}`;

describe("an account stock refuses and the engine reads", () => {
  // Caseless (`Lo`) and titlecase (`Lt`) letters, which the engine starts a
  // part with and stock's first part does not.
  it.each([
    ["Chinese", "食物"],
    ["Korean", "식비"],
    ["Japanese", "カフェ"],
    ["Hebrew", "אוכל"],
    ["Arabic", "طعام"],
    ["Thai", "อาหาร"],
    ["Devanagari", "खाना"],
    ["titlecase", "ǅx"],
    ["mixed", "食Food"],
    // A lowercase letter, which the engine starts a part with since 0.25.
    ["lowercase", "éx"],
  ])(
    "is reported on every line that writes a first part in %s",
    (_label, part) => {
      const account = `Expenses:${part}`;
      const lines = [
        "2026-01-01 open Assets:Cash USD",
        `2026-08-30 open ${account} USD`,
        '2026-08-30 * "lunch"',
        `  ${account}  12.00 USD`,
        "  Assets:Cash",
        `2026-08-31 balance ${account}  12.00 USD`,
      ];
      expect(check(`${lines.join("\n")}\n`)).toEqual([
        `main.bean:2:17 ${invalid(account)}`,
        `main.bean:4:3 ${invalid(account)}`,
        `main.bean:6:20 ${invalid(account)}`,
      ]);
    },
  );

  it("is reported once per account, wherever it stands", () => {
    const account = "Expenses:食物";
    const lines = [
      `2026-08-30 open ${account}`,
      `2026-08-30 note ${account} "x"`,
      '2026-08-30 * "t"',
      `  ${account}  5.00 USD`,
      "  ! Assets:Cash  -5.00 USD",
      `    ref: ${account}`,
      `2026-08-31 pad ${account} Expenses:ǅx`,
      `2026-08-31 document ${account} "statement.pdf"`,
      `2026-08-31 custom "budget" ${account} "monthly" 10 USD`,
      `2026-08-31 close ${account}`,
      `pushmeta acct: ${account}`,
    ];
    expect(check(`${lines.join("\n")}\n`)).toEqual([
      `main.bean:1:17 ${invalid(account)}`,
      `main.bean:2:17 ${invalid(account)}`,
      `main.bean:4:3 ${invalid(account)}`,
      `main.bean:6:10 ${invalid(account)}`,
      // Stock reports both accounts of a pad.
      `main.bean:7:16 ${invalid(account)}`,
      `main.bean:7:28 ${invalid("Expenses:ǅx")}`,
      `main.bean:8:21 ${invalid(account)}`,
      `main.bean:9:28 ${invalid(account)}`,
      `main.bean:10:18 ${invalid(account)}`,
      `main.bean:11:16 ${invalid(account)}`,
    ]);
  });

  it("is reported under a root no option names, but where the engine's E1005 names it", () => {
    const lines = [
      "2026-01-01 open Assets:Cash USD",
      "2026-01-01 open Foo:Bar USD",
      '2026-01-02 * "x"',
      "  Foo:Bar  1 USD",
      "  Assets:Cash",
      "2026-01-03 close Foo:Bar",
    ];
    const e1005 = engineError(
      'Invalid account name "Foo:Bar": account must start with one of: Assets, Liabilities, Equity, Income, Expenses. To use a different root name, rename a type via an option, e.g. `option "name_income" "Revenue"`',
      "E1005",
      "main.bean",
      2,
    );
    expect(errorsOf(`${lines.join("\n")}\n`, undefined, [e1005])).toEqual([
      `main.bean:2:1 E1005 ${e1005.message}`,
      `main.bean:4:3 ${invalid("Foo:Bar")}`,
      `main.bean:6:18 ${invalid("Foo:Bar")}`,
    ]);
  });

  it("is reported in an included file, and not in a file nothing loads", () => {
    expect(
      check('include "food.bean"\n', {
        "food.bean": "\n2026-01-01 open Expenses:식비 USD\n",
        "draft.bean": "2026-01-01 open Expenses:식비 USD\n",
      }),
    ).toEqual([`food.bean:2:17 ${invalid("Expenses:식비")}`]);
  });

  it("reads a CRLF file", () => {
    expect(
      check(
        '2026-01-01 open Assets:Cash\r\n2026-01-02 * "x"\r\n  Expenses:食物  1 USD\r\n  Assets:Cash\r\n',
      ),
    ).toEqual([`main.bean:3:3 ${invalid("Expenses:食物")}`]);
  });

  it.each([
    // Stock checks the first part after the root only.
    "2026-01-01 open Expenses:Food:食物 USD",
    "2026-01-01 open Expenses:Food:ǅx USD",
    // An uppercase letter or a digit, in any script.
    "2026-01-01 open Expenses:Ölkosten USD",
    "2026-01-01 open Expenses:Еда USD",
    "2026-01-01 open Expenses:Ǆx USD",
    "2026-01-01 open Expenses:1食物 USD",
    // A later part in another script's digits, which the engine reads as
    // written since 0.25 (w6/m14), and a root it cannot start, its own parse
    // error.
    "2026-01-01 open Assets:Bank:۱۲۳۴ USD",
    "2026-01-01 open éxpenses:Food USD",
    // Not an account: a string, a comment, a tag or a link.
    '2026-01-01 note Assets:Cash "moved to Expenses:食物"',
    "2026-01-01 open Assets:Cash USD ; was Expenses:食物",
    '2026-01-01 * "t" #Expenses:食物 ^Expenses:食物\n  Assets:Cash  1 USD\n  Assets:Other',
    // A line Beancount skips, a dated line inside a multi-line string, and an
    // undated line.
    "* Expenses:食物 heading",
    '2026-01-01 * "first\n2026-01-01 open Expenses:食物 USD\nlast"\n  Assets:Cash  1 USD\n  Assets:Other',
    "include Expenses:食物",
  ])("leaves alone: %j", (text) => {
    expect(check(`${text}\n`)).toEqual([]);
  });
});

/**
 * w31-routine/335: the engine checks every `open` against the entry point's roots,
 * wherever the `open` and the option stand (its E1005), where stock checks
 * an account against the roots its own file has set by that line. Stock
 * `bean-check` 3.2.3 reads each ledger below as the test expects.
 */
describe("the engine's E1005 on an open", () => {
  const e1005 = (account: string, roots: string, file: string, line: number) =>
    engineError(
      `Invalid account name "${account}": account must start with one of: ${roots}. To use a different root name, rename a type via an option, e.g. \`option "name_income" "Revenue"\``,
      "E1005",
      file,
      line,
    );
  const DEFAULT = "Assets, Liabilities, Equity, Income, Expenses";
  const AKTIVA = "Aktiva, Liabilities, Equity, Income, Expenses";

  it.each([
    [
      "an included file's own root",
      'include "b.bean"\n',
      'option "name_assets" "Aktiva"\n\n2026-01-01 open Aktiva:Bank EUR\n',
      [e1005("Aktiva:Bank", DEFAULT, "b.bean", 3)],
    ],
    [
      "Beancount's root, in an included file that does not rename it",
      'option "name_assets" "Aktiva"\noption "name_expenses" "Ausgaben"\ninclude "b.bean"\n',
      "2026-01-01 open Assets:Bank\n2026-01-01 open Expenses:Food\n",
      [
        e1005(
          "Assets:Bank",
          "Aktiva, Liabilities, Equity, Income, Ausgaben",
          "b.bean",
          1,
        ),
        e1005(
          "Expenses:Food",
          "Aktiva, Liabilities, Equity, Income, Ausgaben",
          "b.bean",
          2,
        ),
      ],
    ],
    [
      "a root an included file renames back",
      'include "b.bean"\n',
      'option "name_assets" "Aktiva"\n2026-01-01 open Aktiva:Bank\noption "name_assets" "Assets"\n2026-01-01 open Assets:Other\n',
      [e1005("Aktiva:Bank", DEFAULT, "b.bean", 2)],
    ],
  ])("gives way to %s", (_label, main, included, engine) => {
    expect(errorsOf(main, { "b.bean": included }, engine)).toEqual([]);
  });

  it("gives way above the entry point's own option, which renames from its line on", () => {
    const main = [
      "2026-01-01 open Assets:Kasse",
      '2026-01-02 * "x"',
      "  Assets:Kasse  10 EUR",
      "  Equity:Opening",
      'option "name_assets" "Aktiva"',
    ].join("\n");
    expect(
      errorsOf(`${main}\n`, undefined, [
        e1005("Assets:Kasse", AKTIVA, "main.bean", 1),
      ]),
    ).toEqual([]);
  });

  it("stands where stock refuses the account too", () => {
    const engine = [
      e1005("Foo:Bar", DEFAULT, "main.bean", 1),
      // A root the included file renames below the line.
      e1005("Aktiva:Bank", DEFAULT, "b.bean", 1),
      // Not in a file the entry point loads, nor placed.
      e1005("Aktiva:Draft", DEFAULT, "draft.bean", 2),
      e1005("Aktiva:Nowhere", DEFAULT, "main.bean", 0),
    ];
    expect(
      errorsOf(
        '2026-01-01 open Foo:Bar\ninclude "b.bean"\n',
        {
          "b.bean":
            '2026-01-01 open Aktiva:Bank\noption "name_assets" "Aktiva"\n',
          "draft.bean":
            'option "name_assets" "Aktiva"\n2026-01-01 open Aktiva:Draft\n',
        },
        engine,
      ),
    ).toEqual(
      engine.map((e) => `${e.file}:${e.line}:${e.column} E1005 ${e.message}`),
    );
  });

  it("stands where the file's options name the root but stock refuses the first part", () => {
    const engine = [e1005("Aktiva:银行", DEFAULT, "b.bean", 2)];
    expect(
      errorsOf(
        'include "b.bean"\n',
        {
          "b.bean":
            'option "name_assets" "Aktiva"\n2026-01-01 open Aktiva:银行\n',
        },
        engine,
      ),
    ).toEqual([`b.bean:2:1 E1005 ${engine[0]!.message}`]);
  });
});

const optionError = (name: string, kind: "root" | "leaf", repr: string) =>
  `E7002 Error for option '${name}': Invalid ${kind} account name: ${repr}`;

describe("a root option", () => {
  it.each([
    ["支出"],
    ["ǅx"],
    ["expenses"],
    ["Ex penses"],
    ["1Expenses"],
    ["Café"],
  ])(
    "that stock refuses (%j) is reported, and the root stays Expenses",
    (value) => {
      const lines = [
        `option "name_expenses" "${value}"`,
        "2026-01-01 open Assets:Cash USD",
        "2026-01-01 open 支出:Food USD",
        "2026-01-01 open Expenses:Food USD",
      ];
      expect(check(`${lines.join("\n")}\n`)).toEqual([
        `main.bean:1:1 ${optionError("name_expenses", "root", `'${value}'`)}`,
        `main.bean:3:17 ${invalid("支出:Food")}`,
      ]);
    },
  );

  it("that stock takes renames the root from its line on, in its own file", () => {
    const main = [
      'include "other.bean"',
      "2026-01-01 open Gastos:Early USD",
      'option "name_expenses" "Gastos"',
      "2026-01-01 open Gastos:Late USD",
      "2026-01-01 open Expenses:Late USD",
      'option "name_assets" "Активы"',
      "2026-01-01 open Активы:Касса USD",
    ].join("\n");
    const other = [
      'option "name_expenses" "Ausgaben"',
      'option "name_income" "收入"',
      "2026-01-01 open Ausgaben:Food USD",
      "2026-01-01 open Expenses:Food USD",
    ].join("\n");
    expect(check(`${main}\n`, { "other.bean": `${other}\n` })).toEqual([
      `main.bean:2:17 ${invalid("Gastos:Early")}`,
      `main.bean:5:17 ${invalid("Expenses:Late")}`,
      `other.bean:2:1 ${optionError("name_income", "root", "'收入'")}`,
      `other.bean:4:17 ${invalid("Expenses:Food")}`,
    ]);
  });

  it("is read as stock reads its line: indented, escaped, and not with text after it", () => {
    expect(
      check(
        [
          '  option "name_expenses" "支出" ; indented',
          'option "name_income" "it\'s"',
          'option "name_assets" "资产" "trailer"',
          '2026-01-01 note Assets:Cash "',
          'option \\"name_liabilities\\" \\"负债\\"',
          '"',
          "",
        ].join("\n"),
      ),
    ).toEqual([
      `main.bean:1:1 ${optionError("name_expenses", "root", "'支出'")}`,
      `main.bean:2:1 ${optionError("name_income", "root", `"it's"`)}`,
    ]);
  });

  // w31-routine/556: stock decodes string escapes in option names.
  it("decodes string escapes in root option names for valid renames and invalid values", () => {
    const validRename = [
      'option "na\\me_expenses" "Spending"',
      "2026-01-01 open Spending:Food",
      "",
    ].join("\n");
    expect(check(validRename)).toEqual([]);
    expect(accountRootChanges(validRename)).toEqual([
      { line: 1, name: "name_expenses", value: "Spending" },
    ]);

    const invalidRoot = [
      'option "na\\me_expenses" "支出"',
      "2026-01-01 open 支出:Food",
      "2026-01-01 open Expenses:Food",
      "",
    ].join("\n");
    expect(check(invalidRoot)).toEqual([
      `main.bean:1:1 ${optionError("name_expenses", "root", "'支出'")}`,
      `main.bean:2:17 ${invalid("支出:Food")}`,
    ]);

    // Included file with escaped root rename drops the engine's E1005.
    const included =
      'option "na\\me_assets" "Aktiva"\n2026-01-01 open Aktiva:Bank EUR\n';
    const e1005 = engineError(
      'Invalid account name "Aktiva:Bank": account must start with one of: Assets, Liabilities, Equity, Income, Expenses.',
      "E1005",
      "b.bean",
      2,
    );
    expect(
      errorsOf('include "b.bean"\n', { "b.bean": included }, [e1005]),
    ).toEqual([]);
  });

  it("aligns with stray quotes, tag-line runaway strings, and recovered declarations", () => {
    // Stray quote on an earlier line does not swallow an escaped option.
    const afterStrayQuote = [
      '2026-01-01 note Assets:Cash "Dell 27" Monitor"',
      'option "na\\me_expenses" "Spending"',
      "2026-01-01 open Spending:Food",
      "",
    ].join("\n");
    expect(check(afterStrayQuote)).toEqual([]);

    // Runaway string opened on a column-0 tag line swallows the option below it.
    const swallowedByTag = [
      '#NOTE bought a 27" monitor',
      'option "na\\me_expenses" "支出"',
      "",
    ].join("\n");
    expect(check(swallowedByTag)).toEqual([]);

    // Recovered option after a refused prefix still validates.
    const recovered = [
      '// option "na\\me_expenses" "支出"',
      "2026-01-01 open Expenses:Food",
      "",
    ].join("\n");
    expect(check(recovered)).toEqual([
      `main.bean:1:1 ${optionError("name_expenses", "root", "'支出'")}`,
    ]);
  });
});

describe("a leaf option", () => {
  const LEAVES = [
    "account_previous_balances",
    "account_previous_earnings",
    "account_previous_conversions",
    "account_current_earnings",
    "account_current_conversions",
    "account_unrealized_gains",
    "account_rounding",
  ];

  it.each(LEAVES)("that stock refuses is reported: %s", (name) => {
    const values = [
      "收益",
      "Earnings:本期",
      "ǅx",
      "Earnings:ǅx",
      "earnings",
      "Café",
    ];
    expect(
      check(values.map((value) => `option "${name}" "${value}"\n`).join("")),
    ).toEqual(
      values.map(
        (value, index) =>
          `main.bean:${index + 1}:1 ${optionError(name, "leaf", `'${value}'`)}`,
      ),
    );
  });

  it.each([
    "Opening-Balances",
    "1x",
    "Earnings:Previous",
    "Earnings:1本",
    "Ölkosten",
  ])("that stock takes is left alone: %j", (value) => {
    expect(check(`option "account_current_earnings" "${value}"\n`)).toEqual([]);
  });

  it("replaces the engine's error for the same value, and keeps one for another", () => {
    const engine = [
      engineError("Invalid leaf account name: '收益'", "E7002", "main.bean", 1),
      engineError("Invalid leaf account name: 'rounding'", "E7002"),
    ];
    expect(
      errorsOf(
        'option "account_current_earnings" "收益"\noption "account_previous_earnings" "Earnings:本期"\n',
        undefined,
        engine,
      ),
    ).toEqual([
      "null:null:null E7002 Invalid leaf account name: 'rounding'",
      `main.bean:1:1 ${optionError("account_current_earnings", "leaf", "'收益'")}`,
      `main.bean:2:1 ${optionError("account_previous_earnings", "leaf", "'Earnings:本期'")}`,
    ]);
  });

  // w31-routine/556: escaped leaf option names are decoded and checked.
  it("reports an invalid leaf value when the option name contains string escapes", () => {
    expect(
      check(
        'option "ac\\count_current_earnings" "Earnings:本期"\noption"ac\\count_previous_earnings""收益"\n',
      ),
    ).toEqual([
      `main.bean:1:1 ${optionError("account_current_earnings", "leaf", "'Earnings:本期'")}`,
      `main.bean:2:1 ${optionError("account_previous_earnings", "leaf", "'收益'")}`,
    ]);
  });
});

describe("withStockRootOptions", () => {
  it("blanks each root option stock refuses, keeping every line", () => {
    const source = [
      'option "name_expenses" "Ausgaben"',
      'option "name_expenses" "支出" ; mine',
      'option "name_income" "Erträge"',
      'option "account_current_earnings" "收益"',
      "2026-01-01 open Ausgaben:Food USD",
      "",
    ].join("\r\n");
    expect(withStockRootOptions(source).split("\r\n")).toEqual([
      'option "name_expenses" "Ausgaben"',
      "",
      'option "name_income" "Erträge"',
      'option "account_current_earnings" "收益"',
      "2026-01-01 open Ausgaben:Food USD",
      "",
    ]);
  });

  it("returns a source whose root options stock takes as it is", () => {
    const source = 'option "name_expenses" "Расходы"\noption "title" "支出"\n';
    expect(withStockRootOptions(source)).toBe(source);
  });

  it("is what parseableFiles hands the engine", () => {
    const main =
      'option "name_expenses" "支出"\n2026-01-01 open Expenses:Food\n';
    expect(parseableFiles({ "main.bean": main }, "main.bean")).toEqual({
      "main.bean": "\n2026-01-01 open Expenses:Food\n",
    });
  });

  // w31-routine/556: escaped invalid root options are blanked while valid ones stay untouched.
  it("blanks escaped invalid root options and keeps escaped valid ones", () => {
    const invalid =
      'option "na\\me_expenses" "支出"\n2026-01-01 open Expenses:Food\n';
    expect(withStockRootOptions(invalid)).toBe(
      "\n2026-01-01 open Expenses:Food\n",
    );
    expect(parseableFiles({ "main.bean": invalid }, "main.bean")).toEqual({
      "main.bean": "\n2026-01-01 open Expenses:Food\n",
    });

    const valid =
      'option "na\\me_expenses" "Spending"\n2026-01-01 open Spending:Food\n';
    expect(withStockRootOptions(valid)).toBe(valid);

    const afterStray =
      '2026-01-01 note Assets:Cash "Dell 27" Monitor"\noption "na\\me_expenses" "支出"\n2026-01-01 open Expenses:Food\n';
    expect(withStockRootOptions(afterStray)).toBe(
      '2026-01-01 note Assets:Cash "Dell 27" Monitor"\n\n2026-01-01 open Expenses:Food\n',
    );
  });
});

describe("Beancount's account rules", () => {
  it.each([
    ["Assets", true],
    ["Ausgaben", true],
    ["Расходы", true],
    ["Ǆx", true],
    ["My-Assets2", true],
    ["支出", false],
    ["ǅx", false],
    ["assets", false],
    ["1Assets", false],
    ["As sets", false],
    ["As:sets", false],
    ["Café", false],
    ["", false],
  ])("is_valid_root(%j) is %s", (value, valid) => {
    expect(isValidRootAccount(value)).toBe(valid);
  });

  it.each([
    ["Opening-Balances", true],
    ["Earnings:Current", true],
    ["401k", true],
    ["Earnings:1本", true],
    ["收益", false],
    ["Earnings:本期", false],
    ["ǅx", false],
    ["earnings", false],
    ["Earnings:", false],
    ["Café", false],
    ["", false],
  ])("is_valid_leaf(%j) is %s", (value, valid) => {
    expect(isValidLeafAccount(value)).toBe(valid);
  });
});

describe("an engine error in a file the map does not hold", () => {
  it("is kept, and the stock errors are still reported", () => {
    const main = "2026-08-30 open Expenses:食物 USD\n";
    const streamError = engineError(
      'Invalid account name "Expenses:食物": account must start with one of: Assets, Liabilities, Equity, Income, Expenses.',
      "E1005",
      "__plugin_transformed__.bean",
      3,
    );
    expect(errorsOf(main, undefined, [streamError])).toEqual([
      `__plugin_transformed__.bean:3:1 E1005 ${streamError.message}`,
      `main.bean:1:17 ${invalid("Expenses:食物")}`,
    ]);
  });
});
