import type { BeancountError, DirectiveJson } from "@rustledger/wasm";
import { reconcileOneCommodityErrors } from "../one-commodity";
import { collectLedgerPluginDeclarations } from "../plugins/collect-plugins";
import { markUnbookedDirective } from "../plugins/provenance";

/**
 * w21/736: rustledger's onecommodity honoured none of Beancount's opt-outs,
 * repeated an account once per transaction, and had no location. The booked
 * stream and the engine's errors are scripted here (WASM-free), as rustledger
 * returns them; the expected errors are bean-check 3.2.3's.
 */
const open = (
  account: string,
  currencies: string[] = [],
  meta?: DirectiveJson["meta"],
): DirectiveJson => ({
  type: "open",
  date: "2024-01-01",
  account,
  currencies,
  ...(meta ? { meta } : {}),
});
const transaction = (
  date: string,
  postings: [string, string, string?][],
  narration = "",
): DirectiveJson => ({
  type: "transaction",
  date,
  flag: "*",
  narration,
  tags: [],
  links: [],
  postings: postings.map(([account, currency, cost]) => ({
    account,
    units: { number: "1", currency },
    ...(cost
      ? {
          cost: {
            number: { kind: "per_unit", value: "1" },
            currency: cost,
          },
        }
      : {}),
  })),
});
const rustledgerError = (account: string): BeancountError => ({
  message: `Account '${account}' uses multiple currencies: USD and EUR`,
  code: "PLUGIN",
  phase: "plugin",
  hint: null,
  file: null,
  line: null,
  column: null,
  end_line: null,
  end_column: null,
  severity: "error",
});
const check = (
  entries: DirectiveJson[],
  source: string,
  errors: BeancountError[] = [],
) =>
  reconcileOneCommodityErrors(
    errors,
    entries,
    { "main.bean": source },
    "main.bean",
  ).map((error) => [error.line, error.message]);

const PLUGIN = 'plugin "beancount.plugins.onecommodity"';
const travel = [
  '2024-01-04 * "Trip"',
  "  Expenses:Travel  10 USD",
  "  Equity:Opening",
  '2024-01-05 * "Trip abroad"',
  "  ! Expenses:Travel  10 EUR",
  "  Equity:Opening",
];
const trips = [
  transaction("2024-01-04", [
    ["Expenses:Travel", "USD"],
    ["Equity:Opening", "USD"],
  ]),
  transaction("2024-01-05", [
    ["Expenses:Travel", "EUR"],
    ["Equity:Opening", "EUR"],
  ]),
];

describe("reconcileOneCommodityErrors", () => {
  it("reports each account once, on its last entry, in Beancount's words", () => {
    expect(
      check(
        [open("Expenses:Travel"), ...trips],
        [PLUGIN, ...travel].join("\n"),
        [rustledgerError("Expenses:Travel"), rustledgerError("Equity:Opening")],
      ),
    ).toEqual([
      [5, "More than one currency in account 'Expenses:Travel': USD,EUR"],
      [5, "More than one currency in account 'Equity:Opening': USD,EUR"],
    ]);
  });

  it("replaces 0.25's own words for units and costs (w6/m14)", () => {
    const engine = (kind: string) => ({
      ...rustledgerError("Expenses:Travel"),
      message: `More than one ${kind}currency in account 'Expenses:Travel': EUR,USD`,
    });
    expect(
      check(
        [open("Expenses:Travel"), ...trips],
        [PLUGIN, ...travel].join("\n"),
        [engine(""), engine("cost ")],
      ),
    ).toEqual([
      [5, "More than one currency in account 'Expenses:Travel': USD,EUR"],
      [5, "More than one currency in account 'Equity:Opening': USD,EUR"],
    ]);
  });

  // w31-routine/107: the last entry is the last by date, however each is written. As
  // text, `2024/01/04` sorts after `2024-01-05`.
  it.each([
    ["2024-01-04", "2024/01/05"],
    ["2024/01/04", "2024-01-05"],
    ["2024-1-4", "2024-1-5"],
  ])("places the error on the later entry: %s then %s", (first, later) => {
    const written = [
      PLUGIN,
      travel[0]!.replace("2024-01-04", first),
      ...travel.slice(1, 3),
      travel[3]!.replace("2024-01-05", later),
      ...travel.slice(4),
    ];
    expect(
      check([open("Expenses:Travel"), ...trips], written.join("\n"), [
        rustledgerError("Expenses:Travel"),
      ]),
    ).toEqual([
      [5, "More than one currency in account 'Expenses:Travel': USD,EUR"],
      [5, "More than one currency in account 'Equity:Opening': USD,EUR"],
    ]);
  });

  it("skips a transaction the ledger refused, which stock's plugins never see (w31-routine/203)", () => {
    const [usdTrip, eurTrip] = trips;
    const refused = { ...eurTrip! };
    markUnbookedDirective(refused);
    expect(
      check(
        [open("Expenses:Travel"), usdTrip!, refused],
        [PLUGIN, ...travel].join("\n"),
        [rustledgerError("Expenses:Travel")],
      ),
    ).toEqual([]);
  });

  it("skips an account opened onecommodity: FALSE", () => {
    expect(
      check(
        [
          open("Expenses:Travel", [], { onecommodity: false }),
          open("Equity:Opening", [], { onecommodity: false }),
          ...trips,
        ],
        [PLUGIN, ...travel].join("\n"),
        [rustledgerError("Expenses:Travel")],
      ),
    ).toEqual([]);
  });

  it("skips an account opened with several currencies", () => {
    expect(
      check(
        [
          open("Expenses:Travel", ["USD", "EUR"]),
          open("Equity:Opening", ["USD", "EUR"]),
          ...trips,
        ],
        [PLUGIN, ...travel].join("\n"),
      ),
    ).toEqual([]);
  });

  it("checks only the accounts its pattern matches from their start", () => {
    const entries = [open("Expenses:Travel"), open("Equity:Opening"), ...trips];
    expect(
      check(entries, [`${PLUGIN} "Expenses:Tra"`, ...travel].join("\n")),
    ).toEqual([
      [5, "More than one currency in account 'Expenses:Travel': USD,EUR"],
    ]);
    // `re.match` anchors at the start only: "Travel" matches no account.
    expect(
      check(entries, [`${PLUGIN} "Travel"`, ...travel].join("\n")),
    ).toEqual([]);
  });

  it("reports a pattern too complex to run, and keeps the engine's check", () => {
    const entries = [open("Expenses:Travel"), open("Equity:Opening"), ...trips];
    expect(
      check(entries, [`${PLUGIN} "Expenses:(A+)+B"`, ...travel].join("\n"), [
        rustledgerError("Expenses:Travel"),
      ]),
    ).toEqual([
      [null, "Account 'Expenses:Travel' uses multiple currencies: USD and EUR"],
      [
        null,
        "Invalid regexp: 'Expenses:(A+)+B' for onecommodity: pattern is too complex: a repeated part can match the same text in more than one way, as in (a+)+ or (a|a)*",
      ],
    ]);
  });

  /**
   * w31-routine/317: stock compiles the pattern with `re.compile(config)`, so `\Z` is
   * the name's end, `\w` reads `é`, inline flags and named groups compile,
   * and case counts. The engine's `RegExp` read `\Z` as the letter Z and
   * refused `(?i)`, which left its own check flagging every account.
   */
  describe("reads its pattern as Python's re does", () => {
    const qa = [
      '2026-08-02 * "usd"',
      "  Assets:Qa:Multi  10.00 USD",
      "  Expenses:Qa:Café  1.00 USD",
      "  Equity:Qa:Fx  -11.00 USD",
      '2026-08-03 * "eur"',
      "  Assets:Qa:Multi  10.00 EUR",
      "  Expenses:Qa:Café  1.00 EUR",
      "  Equity:Qa:Fx  -11.00 EUR",
    ];
    const accounts = ["Assets:Qa:Multi", "Expenses:Qa:Café", "Equity:Qa:Fx"];
    const entries = [
      ...accounts.map((account) => open(account)),
      ...["USD", "EUR"].map((currency, day) =>
        transaction(
          `2026-08-0${day + 2}`,
          accounts.map((account) => [account, currency]),
          currency.toLowerCase(),
        ),
      ),
    ];
    // A Beancount string, whose backslashes are doubled.
    const declare = (config: string) =>
      `${PLUGIN} "${config.replaceAll("\\", "\\\\")}"`;
    const engine = accounts.map(rustledgerError);

    // Each row's accounts are bean-check 3.2.3's.
    it.each([
      ["Assets:Qa:Multi\\Z", ["Assets:Qa:Multi"]],
      ["(?i)assets:qa:multi", ["Assets:Qa:Multi"]],
      ["Expenses:Qa:\\w+$", ["Expenses:Qa:Café"]],
      ["\\AAssets", ["Assets:Qa:Multi"]],
      ["(?P<root>Assets):", ["Assets:Qa:Multi"]],
      ["(?x) Assets : Qa : Multi", ["Assets:Qa:Multi"]],
      ["(?s).*Multi", ["Assets:Qa:Multi"]],
      ["(?i:ASSETS)", ["Assets:Qa:Multi"]],
      ["Expenses:Qa:[^\\W\\d]+$", ["Expenses:Qa:Café"]],
      ["assets", []],
      ["Assets:Qa:Multi$", ["Assets:Qa:Multi"]],
    ])("checks what %j matches from the start", (config, checked) => {
      expect(
        check(entries, [declare(config), ...qa].join("\n"), engine),
      ).toEqual(
        checked.map((account) => [
          6,
          `More than one currency in account '${account}': USD,EUR`,
        ]),
      );
    });

    it("fails on the plugin line for a pattern Python refuses, as stock's plugin does", () => {
      expect(check(entries, [declare("["), ...qa].join("\n"), engine)).toEqual([
        [
          1,
          `Error applying plugin "beancount.plugins.onecommodity": invalid regexp '[': unterminated character set`,
        ],
      ]);
      // Another declaration still runs.
      expect(
        check(
          entries,
          [declare("("), declare("Equity"), ...qa].join("\n"),
          engine,
        ),
      ).toEqual([
        [
          1,
          `Error applying plugin "beancount.plugins.onecommodity": invalid regexp '(': missing ), unterminated subpattern`,
        ],
        [7, "More than one currency in account 'Equity:Qa:Fx': USD,EUR"],
      ]);
    });

    it("reports a construct it cannot match as Python does, and keeps the engine's check", () => {
      expect(
        check(entries, [declare("(?a)Assets"), ...qa].join("\n"), engine),
      ).toEqual([
        ...engine.map((error) => [null, error.message]),
        [
          null,
          "Invalid regexp: '(?a)Assets' for onecommodity: pattern uses (?a), Python's ASCII-only mode, which the filter cannot match as Python does — write [A-Za-z0-9_] for an ASCII \\w",
        ],
      ]);
    });
  });

  /**
   * w31-routine/317: stock skips an account whose open has `not
   * meta.get("onecommodity", True)`, Python's truthiness. The engine writes a
   * number as text, so the open's own line tells `0` from `"0"`. Each row's
   * answer is bean-check 3.2.3's.
   */
  it.each([
    ["0", "0", true],
    ["0.00", "0.00", true],
    ["-0", "0", true],
    ["1 - 1", "0", true],
    ["0 USD", { number: "0", currency: "USD" }, true],
    ["NULL", null, true],
    ["", null, true],
    ["FALSE", false, true],
    ['""', "", true],
    ['"0"', "0", false],
    ['"FALSE"', "FALSE", false],
    ["TRUE", true, false],
    ["1", "1", false],
    ["1 USD", { number: "1", currency: "USD" }, false],
    ["2024-01-01", "2024-01-01", false],
    ["USD", "USD", false],
  ] as const)(
    "reads onecommodity: %s as Python's truthiness does",
    (written, value, exempt) => {
      const source = [
        PLUGIN,
        "2024-01-01 open Expenses:Travel",
        `  onecommodity: ${written}`,
        ...travel,
      ].join("\n");
      const entries = [
        open("Expenses:Travel", [], { onecommodity: value }),
        ...trips,
      ];
      expect(check(entries, source)).toEqual(
        [...(exempt ? [] : ["Expenses:Travel"]), "Equity:Opening"].map(
          (account) => [
            7,
            `More than one currency in account '${account}': USD,EUR`,
          ],
        ),
      );
    },
  );

  // Stock's pushmeta reaches transactions alone; the engine's reaches opens.
  it("does not read an opt-out the open takes from pushmeta", () => {
    const source = [
      PLUGIN,
      "pushmeta onecommodity: FALSE",
      "2024-01-01 open Expenses:Travel",
      "popmeta onecommodity:",
      ...travel,
    ].join("\n");
    const entries = [
      open("Expenses:Travel", [], { onecommodity: false }),
      ...trips,
    ];
    expect(check(entries, source)).toEqual([
      [8, "More than one currency in account 'Expenses:Travel': USD,EUR"],
      [8, "More than one currency in account 'Equity:Opening': USD,EUR"],
    ]);
  });

  it("checks cost currencies, and places balances before the day's entries", () => {
    const source = [
      PLUGIN,
      '2024-01-02 * "Buy in USD"',
      "  Assets:Broker  1 VTI {100 USD}",
      "  Assets:Cash",
      '2024-01-03 * "Buy in EUR"',
      "  Assets:Broker  1 VTI {90 EUR}",
      "  Assets:Cash",
      '2024-01-03 * "Later that day"',
      "  Assets:Savings  10 USD",
      "  Assets:Cash",
      "2024-01-03 balance Assets:Savings  10 EUR",
    ].join("\n");
    expect(
      check(
        [
          transaction("2024-01-02", [["Assets:Broker", "VTI", "USD"]]),
          transaction("2024-01-03", [["Assets:Broker", "VTI", "EUR"]]),
          transaction("2024-01-03", [["Assets:Savings", "USD"]]),
          {
            type: "balance",
            date: "2024-01-03",
            account: "Assets:Savings",
            amount: { number: "10", currency: "EUR" },
          },
        ],
        source,
      ),
    ).toEqual([
      [8, "More than one currency in account 'Assets:Savings': USD,EUR"],
      [5, "More than one cost currency in account 'Assets:Broker': USD,EUR"],
    ]);
  });

  // w31-routine/204: stock places the error on the last entry its plugin reads, the
  // booked one: a refused transaction holds nothing, and an elided posting
  // dropped for a zero residual is not held.
  describe("places the error on the last entry as booked", () => {
    const usd = transaction(
      "2024-01-04",
      [
        ["Expenses:Travel", "USD"],
        ["Equity:Opening", "USD"],
      ],
      "Trip",
    );
    const eur = transaction(
      "2024-01-05",
      [
        ["Expenses:Travel", "EUR"],
        ["Equity:Opening", "EUR"],
      ],
      "Trip abroad",
    );
    const MIXED = [
      [5, "More than one currency in account 'Expenses:Travel': USD,EUR"],
      [5, "More than one currency in account 'Equity:Opening': USD,EUR"],
    ];

    it("not on a transaction the ledger refused", () => {
      const source = [
        PLUGIN,
        ...travel,
        '2024-01-06 * "Refused"',
        "  Expenses:Travel  1 GBP {}",
        "  Equity:Opening",
      ].join("\n");
      const refused = transaction(
        "2024-01-06",
        [["Expenses:Travel", "GBP", "USD"]],
        "Refused",
      );
      markUnbookedDirective(refused);
      expect(check([usd, eur, refused], source)).toEqual(MIXED);
    });

    it("not on an elided posting stock dropped for a zero residual", () => {
      const source = [
        PLUGIN,
        ...travel,
        '2024-01-06 * "Conversion"',
        "  Assets:Cash  -1 QAW @ 11 USD",
        "  Assets:Bank  11 USD",
        "  Equity:Opening",
      ].join("\n");
      const conversion = transaction(
        "2024-01-06",
        [
          ["Assets:Cash", "QAW"],
          ["Assets:Bank", "USD"],
        ],
        "Conversion",
      );
      expect(check([usd, eur, conversion], source)).toEqual(MIXED);
    });

    it("telling twins apart by their order, and reading the text of one it cannot find", () => {
      const source = [
        PLUGIN,
        ...travel,
        '2024-01-05 * "Trip abroad"',
        "  Expenses:Travel  1 GBP {}",
        "  Equity:Opening",
      ].join("\n");
      const twin = transaction(
        "2024-01-05",
        [["Expenses:Travel", "GBP", "USD"]],
        "Trip abroad",
      );
      markUnbookedDirective(twin);
      expect(check([usd, eur, twin], source)).toEqual(MIXED);
      // With no entry for the third block, its lines are read as written.
      expect(check([usd, eur], source)).toEqual([
        [8, "More than one currency in account 'Expenses:Travel': USD,EUR"],
        [8, "More than one currency in account 'Equity:Opening': USD,EUR"],
      ]);
    });
  });

  it("leaves the engine's errors alone without Beancount's plugin", () => {
    expect(
      check(trips, travel.join("\n"), [rustledgerError("Expenses:Travel")]),
    ).toEqual([
      [null, "Account 'Expenses:Travel' uses multiple currencies: USD and EUR"],
    ]);
  });
});

describe("collectLedgerPluginDeclarations", () => {
  it("keeps each plugin's config, decoded", () => {
    expect(
      collectLedgerPluginDeclarations(
        'plugin "a"\nplugin "b" "Expenses:\\"Q\\""\n',
      ),
    ).toEqual([
      { name: "a", config: null },
      { name: "b", config: 'Expenses:"Q"' },
    ]);
  });
});
