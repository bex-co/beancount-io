import type { BeancountError, DirectiveJson } from "@rustledger/wasm";
import { reconcileCheckCommodityErrors } from "../check-commodity";
import { reconcileNounusedErrors } from "../nounused";
import { reconcileOneCommodityErrors } from "../one-commodity";
import { beancountPluginRuns } from "../plugins/collect-plugins";
import { markUnbookedDirective } from "../plugins/provenance";
import { reconcileUniquePriceErrors } from "../unique-prices";

/**
 * w21/739: the engine reports nounused and check_commodity as warnings, which
 * the server drops as advice, and its pedantic runs no nounused, so a ledger
 * bean-check refuses read as healthy. The expected errors are bean-check
 * 3.2.3's. The booked stream is scripted here (WASM-free).
 */
const open = (account: string, currencies: string[] = []): DirectiveJson => ({
  type: "open",
  date: "2024-01-01",
  account,
  currencies,
});
const transaction = (
  postings: [string, string, string?][],
  date = "2024-01-02",
): DirectiveJson => ({
  type: "transaction",
  date,
  flag: "*",
  narration: "",
  tags: [],
  links: [],
  postings: postings.map(([account, currency, price]) => ({
    account,
    units: { number: "1", currency },
    ...(price ? { price: { number: "2", currency: price } } : {}),
  })),
});
const warning = (message: string): BeancountError => ({
  message,
  code: "PLUGIN",
  phase: "plugin",
  hint: null,
  file: null,
  line: null,
  column: null,
  end_line: null,
  end_column: null,
  severity: "warning",
});
const source = (plugin: string) =>
  [
    `plugin "beancount.plugins.${plugin}"`,
    "2024-01-01 open Assets:Cash USD",
    "2024-01-01 open Assets:Unused USD",
    "2024-01-01 open Equity:Opening USD",
  ].join("\n");
const stream = [
  open("Assets:Cash", ["USD"]),
  open("Assets:Unused", ["USD"]),
  open("Equity:Opening", ["USD"]),
  transaction([
    ["Assets:Cash", "USD"],
    ["Equity:Opening", "USD"],
  ]),
];
const shown = (errors: BeancountError[]) =>
  errors.map((error) => [error.severity, error.line, error.message]);

describe("reconcileNounusedErrors", () => {
  const check = (plugin: string, errors: BeancountError[] = []) =>
    shown(
      reconcileNounusedErrors(
        errors,
        stream,
        { "main.bean": source(plugin) },
        "main.bean",
      ),
    );

  it("refuses an opened account nothing names, on its open line", () => {
    expect(
      check("nounused", [
        warning("Account 'Assets:Unused' is opened but never used"),
      ]),
    ).toEqual([["error", 3, "Unused account 'Assets:Unused'"]]);
  });

  it("runs under pedantic, which the engine's leaves it out of", () => {
    expect(check("pedantic")).toEqual([
      ["error", 3, "Unused account 'Assets:Unused'"],
    ]);
  });

  it("counts a close as a use, and leaves a ledger without it alone", () => {
    const closed = [
      ...stream,
      { type: "close", date: "2024-02-01", account: "Assets:Unused" },
    ] as DirectiveJson[];
    expect(
      reconcileNounusedErrors(
        [],
        closed,
        { "main.bean": source("nounused") },
        "main.bean",
      ),
    ).toEqual([]);
    const advice = warning("Account 'Assets:Unused' is opened but never used");
    expect(check("leafonly", [advice])).toEqual([
      ["warning", null, advice.message],
    ]);
  });

  // w31-routine/204: stock books before its plugins run, so an account named only by
  // a sale that failed to book (one larger than the lots) is unused.
  it("skips a transaction the ledger refused, which stock's plugins never see", () => {
    const sale = transaction([
      ["Assets:Cash", "USD"],
      ["Assets:Unused", "USD"],
    ]);
    markUnbookedDirective(sale);
    const unused = (directives: DirectiveJson[]) =>
      shown(
        reconcileNounusedErrors(
          [],
          directives,
          { "main.bean": source("nounused") },
          "main.bean",
        ),
      );
    expect(unused([...stream, sale])).toEqual([
      ["error", 3, "Unused account 'Assets:Unused'"],
    ]);
    expect(unused([...stream, { ...sale }])).toEqual([]);
  });
});

describe("reconcileCheckCommodityErrors", () => {
  const check = (
    plugin: string,
    directives: DirectiveJson[] = stream,
    errors: BeancountError[] = [],
  ) =>
    shown(
      reconcileCheckCommodityErrors(
        errors,
        directives,
        { "main.bean": plugin },
        "main.bean",
      ),
    );
  const declared = 'plugin "beancount.plugins.check_commodity"';

  it("refuses each undeclared currency once, naming its first account", () => {
    expect(
      check(declared, stream, [
        warning("commodity 'USD' used but not declared"),
      ]),
    ).toEqual([
      ["error", null, "Missing Commodity directive for 'USD' in 'Assets:Cash'"],
    ]);
  });

  // 0.25 words both as Beancount does, beside the check's own (w6/m14).
  it.each([
    [
      "'nope'",
      "Invalid configuration for check_commodity plugin; skipping.",
      "Invalid configuration for check_commodity plugin; skipping.",
    ],
    [
      "{'Assets:(': 'USD'}",
      "Invalid regexp: 'USD' for Assets:(",
      "Invalid regexp: 'USD' for Assets:(",
    ],
  ])("reports a config it cannot read once: %s", (config, engine, stock) => {
    const reported = check(`${declared} "${config}"`, stream, [
      { ...warning(engine), severity: "error" },
    ]).map(([, , message]) => message);
    expect(reported.filter((message) => message === stock)).toHaveLength(1);
  });

  it("reads prices after accounts, and skips declared commodities", () => {
    const directives: DirectiveJson[] = [
      { type: "commodity", date: "2024-01-01", currency: "USD" },
      open("Assets:Cash"),
      transaction([["Assets:Cash", "VTI", "USD"]]),
      {
        type: "price",
        date: "2024-01-03",
        currency: "BND",
        amount: { number: "80", currency: "VTI" },
      },
    ];
    expect(check(declared, directives)).toEqual([
      ["error", null, "Missing Commodity directive for 'VTI' in 'Assets:Cash'"],
      [
        "error",
        null,
        "Missing Commodity directive for 'BND' in 'Price Directive Context'",
      ],
    ]);
  });

  it("honours its ignore patterns, matched from the start", () => {
    expect(check(`${declared} "{'Assets:.*': 'US'}"`)).toEqual([
      [
        "error",
        null,
        "Missing Commodity directive for 'USD' in 'Equity:Opening'",
      ],
    ]);
    expect(check(`${declared} "[1]"`)).toEqual([
      [
        "error",
        null,
        "Invalid configuration for check_commodity plugin; skipping.",
      ],
    ]);
  });

  // w31-routine/237: the config is a Python dict, often written one key per line
  // with a trailing comma, its strings read with Python's escapes.
  it("reads an ignore dict as Python does, written over several lines or not", () => {
    const equityOnly = [
      [
        "error",
        null,
        "Missing Commodity directive for 'USD' in 'Equity:Opening'",
      ],
    ];
    expect(check(`${declared} "{\n  'Assets:.*': 'US',\n}"`)).toEqual(
      equityOnly,
    );
    expect(check(`${declared} "{'Assets:.*': 'US',}"`)).toEqual(equityOnly);
    expect(check(`${declared} "{'Assets:\\\\w+': 'US'}"`)).toEqual(equityOnly);
  });

  it("refuses an ignore pattern too complex to run, and checks without it", () => {
    expect(check(`${declared} "{'Assets:(A+)+B': 'USD'}"`)).toEqual([
      [
        "error",
        null,
        "Invalid regexp: 'Assets:(A+)+B' for check_commodity: pattern is too complex: a repeated part can match the same text in more than one way, as in (a+)+ or (a|a)*",
      ],
      ["error", null, "Missing Commodity directive for 'USD' in 'Assets:Cash'"],
    ]);
  });

  /**
   * w31-routine/317: stock compiles each key and value with `re.compile` and matches
   * from the start, case counting. Each row's errors are bean-check 3.2.3's.
   */
  describe("reads its patterns as Python's re does", () => {
    const uses: DirectiveJson[] = [
      { type: "commodity", date: "2024-01-01", currency: "USD" },
      transaction([
        ["Assets:Qa:Multi", "QAX"],
        ["Expenses:Café", "QAY"],
        ["Equity:Opening", "QAZ"],
      ]),
    ];
    const missing = (currency: string, account: string) => [
      "error",
      null,
      `Missing Commodity directive for '${currency}' in '${account}'`,
    ];
    const qax = missing("QAX", "Assets:Qa:Multi");
    const qay = missing("QAY", "Expenses:Café");
    const qaz = missing("QAZ", "Equity:Opening");
    // The dict as Python reads it, in a Beancount string.
    const declare = (dict: string) =>
      `${declared} "${dict.replaceAll("\\", "\\\\")}"`;

    it.each([
      ["{'(?i)assets:qa': 'QAX'}", [qaz, qay]],
      ["{'Assets:Qa:Multi\\\\Z': 'QAX'}", [qaz, qay]],
      ["{'Expenses:\\\\w+$': 'QAY'}", [qax, qaz]],
      ["{'Equity': 'QA[^\\\\W\\\\d]'}", [qax, qay]],
      ["{'(?P<a>Assets)': 'QA(?P<b>X)'}", [qaz, qay]],
      ["{'assets:qa': 'QAX'}", [qax, qaz, qay]],
    ])("ignores what %s matches", (dict, errors) => {
      expect(check(declare(dict), uses)).toEqual(errors);
    });

    it("refuses a pattern Python refuses in stock's words", () => {
      expect(check(declare("{'[': 'QAX'}"), uses)).toEqual([
        ["error", null, "Invalid regexp: 'QAX' for ["],
        qax,
        qaz,
        qay,
      ]);
    });

    it("refuses a construct it cannot match as Python does, and checks without it", () => {
      expect(check(declare("{'Assets': '(?a)QAX'}"), uses)).toEqual([
        [
          "error",
          null,
          "Invalid regexp: '(?a)QAX' for check_commodity: pattern uses (?a), Python's ASCII-only mode, which the filter cannot match as Python does — write [A-Za-z0-9_] for an ASCII \\w",
        ],
        qax,
        qaz,
        qay,
      ]);
    });
  });

  it("runs under pedantic, and not without either", () => {
    expect(check('plugin "beancount.plugins.pedantic"')).toEqual([
      ["error", null, "Missing Commodity directive for 'USD' in 'Assets:Cash'"],
    ]);
    expect(check("")).toEqual([]);
  });

  // w31-routine/204: a commodity a refused sale alone used in an account is not
  // used there in stock, whose plugins run after booking.
  it("skips a transaction the ledger refused, which stock's plugins never see", () => {
    const sale = transaction([["Assets:Broker", "QAZ", "USD"]]);
    markUnbookedDirective(sale);
    const directives: DirectiveJson[] = [
      { type: "commodity", date: "2024-01-01", currency: "USD" },
      sale,
      transaction([["Assets:Cash", "QAZ"]], "2024-01-03"),
    ];
    expect(check(declared, directives)).toEqual([
      ["error", null, "Missing Commodity directive for 'QAZ' in 'Assets:Cash'"],
    ]);
    expect(check(declared, [directives[0]!, sale])).toEqual([]);
  });
});

describe("pedantic's other checks", () => {
  const PEDANTIC = 'plugin "beancount.plugins.pedantic"\n';

  it("runs its plugins with no config, beside their own declarations", () => {
    expect(
      beancountPluginRuns(
        `${PEDANTIC}plugin "beancount.plugins.onecommodity" "Assets"\n`,
        "onecommodity",
      ),
    ).toEqual([null, "Assets"]);
    expect(beancountPluginRuns(PEDANTIC, "implicit_prices")).toEqual([]);
    expect(beancountPluginRuns(PEDANTIC, "check_drained")).toEqual([null]);
  });

  // w31-routine/155: Beancount's other bundle.
  it("reads auto as auto_accounts and implicit_prices", () => {
    const AUTO = 'plugin "beancount.plugins.auto"\n';
    expect(beancountPluginRuns(AUTO, "auto_accounts")).toEqual([null]);
    expect(beancountPluginRuns(AUTO, "implicit_prices")).toEqual([null]);
    expect(beancountPluginRuns(AUTO, "nounused")).toEqual([]);
  });

  it("holds onecommodity and unique_prices to Beancount's rules", () => {
    const mixed = [
      open("Assets:Cash"),
      transaction([
        ["Assets:Cash", "USD"],
        ["Assets:Cash", "EUR"],
      ]),
    ];
    const files = {
      "main.bean": `${PEDANTIC}2024-01-02 * "Mixed"\n  Assets:Cash  1 USD\n  Assets:Cash  1 EUR\n2024-01-08 price VTI 100 USD\n2024-01-08 price VTI 101 USD\n`,
    };
    expect(
      shown(reconcileOneCommodityErrors([], mixed, files, "main.bean")),
    ).toEqual([
      ["error", 2, "More than one currency in account 'Assets:Cash': USD,EUR"],
    ]);
    // The engine's pedantic raises nothing for these prices.
    const prices: DirectiveJson[] = ["100", "101"].map((number) => ({
      type: "price",
      date: "2024-01-08",
      currency: "VTI",
      amount: { number, currency: "USD" },
    }));
    expect(
      shown(reconcileUniquePriceErrors([], prices, files, "main.bean")),
    ).toEqual([["error", 5, "Disagreeing price entries"]]);
  });
});

// w21/757: close_tree's closes counted as uses whatever the plugin order, so
// an idle child it closed read as used under nounused declared first.
describe("reconcileNounusedErrors and close_tree", () => {
  const ledger = (first: string, second: string) =>
    [
      `plugin "beancount.plugins.${first}"`,
      `plugin "beancount.plugins.${second}"`,
      "2024-01-01 open Assets:Broker",
      "2024-01-01 open Assets:Broker:Idle",
      "2024-04-01 close Assets:Broker",
    ].join("\n");
  // The stream holds close_tree's close of the child.
  const stream: DirectiveJson[] = [
    open("Assets:Broker"),
    open("Assets:Broker:Idle"),
    transaction([["Assets:Broker", "USD"]]),
    { type: "close", date: "2024-04-01", account: "Assets:Broker" },
    { type: "close", date: "2024-04-01", account: "Assets:Broker:Idle" },
  ];
  const run = (first: string, second: string) =>
    shown(
      reconcileNounusedErrors(
        [],
        stream,
        { "main.bean": ledger(first, second) },
        "main.bean",
      ),
    );

  it("does not count close_tree's close when nounused runs first", () => {
    expect(run("nounused", "close_tree")).toEqual([
      ["error", 4, "Unused account 'Assets:Broker:Idle'"],
    ]);
  });

  it("counts it when close_tree runs first, as Beancount does", () => {
    expect(run("close_tree", "nounused")).toEqual([]);
  });
});
