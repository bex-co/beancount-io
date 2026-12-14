import type { BeancountError, DirectiveJson } from "@rustledger/wasm";
import { openAutoAccounts } from "../auto-accounts";
import {
  closeTreeDropsCloses,
  closeTreeSeesAutoOpens,
  inactiveAfterGeneratedCloses,
  inactivePads,
  withoutDroppedCloseErrors,
  withoutDroppedCloses,
  withoutGeneratedCloseErrors,
} from "../generated-closes";
import { markUnbookedDirective } from "../plugins/provenance";

/**
 * w21/737: close_tree's child closes were added after the engine validated,
 * so a posting after one raised nothing; and the engine's auto_accounts
 * opened no account named only by a close, so close_tree's parent read as
 * never opened. The booked stream is scripted here (WASM-free), as rustledger
 * returns it.
 */
const close = (account: string, date = "2024-04-01"): DirectiveJson => ({
  type: "close",
  date,
  account,
});
const transaction = (date: string, accounts: string[]): DirectiveJson => ({
  type: "transaction",
  date,
  flag: "*",
  narration: "",
  tags: [],
  links: [],
  postings: accounts.map((account) => ({
    account,
    units: { number: "1", currency: "USD" },
  })),
});
const located = (errors: BeancountError[]) =>
  errors.map((error) => [error.code, error.line, error.message]);

describe("inactiveAfterGeneratedCloses", () => {
  const source = [
    'plugin "beancount.plugins.close_tree"',
    "2024-04-01 close Assets:Broker",
    '2024-04-01 * "Same day"',
    "  Assets:Broker:VTI  1 USD",
    "  Assets:Cash",
    '2024-05-01 * "Late"',
    "  ! Assets:Broker:VTI  1 USD",
    "  Assets:Broker:VTI  1 USD",
    "  Assets:Cash",
    "2024-01-01 open Assets:Broker:VTI",
    "2025-01-01 open Assets:Broker:Roth",
  ].join("\n");
  const check = (directives: DirectiveJson[]) =>
    located(
      inactiveAfterGeneratedCloses(
        directives,
        { "main.bean": source },
        "main.bean",
      ),
    );

  // w31-routine/338: stock names an account once per transaction, however many of
  // its postings go there, so "Late" is one error, as bean-check 3.2.3 says.
  it("refuses each transaction after a close the source does not write, once per account", () => {
    expect(
      check([
        close("Assets:Broker"),
        close("Assets:Broker:VTI"),
        transaction("2024-04-01", ["Assets:Broker:VTI", "Assets:Cash"]),
        transaction("2024-05-01", [
          "Assets:Broker:VTI",
          "Assets:Broker:VTI",
          "Assets:Cash",
        ]),
      ]),
    ).toEqual([
      [
        "E1003",
        6,
        "Posting to inactive account Assets:Broker:VTI on 2024-05-01 (closed on 2024-04-01)",
      ],
    ]);
  });

  // w31-routine/325: stock validates what booking kept; a transaction it refuses or
  // fails to book is gone, or keeps no posting.
  it("refuses no posting of a transaction booking refused", () => {
    const refused = transaction("2024-05-01", [
      "Assets:Broker:VTI",
      "Assets:Broker:VTI",
      "Assets:Cash",
    ]);
    markUnbookedDirective(refused);
    expect(
      check([close("Assets:Broker"), close("Assets:Broker:VTI"), refused]),
    ).toEqual([]);
  });

  // w21/753: close_tree also closes a child opened after its parent's close;
  // Beancount's date-ordered check leaves the child open and raises one error
  // for the close instead.
  it("leaves a child opened after its parent's close active", () => {
    const opened = (account: string, date: string): DirectiveJson => ({
      type: "open",
      date,
      account,
      currencies: [],
    });
    expect(
      check([
        opened("Assets:Broker", "2024-01-01"),
        close("Assets:Broker"),
        opened("Assets:Broker:VTI", "2024-01-01"),
        close("Assets:Broker:VTI"),
        opened("Assets:Broker:Roth", "2025-01-01"),
        close("Assets:Broker:Roth"),
        transaction("2025-02-01", ["Assets:Broker:Roth", "Assets:Cash"]),
        transaction("2024-05-01", ["Assets:Broker:VTI", "Assets:Cash"]),
      ]),
    ).toEqual([
      // bean-check 3.2.3's words; on the parent's close, line 2.
      ["E1001", 2, "Unopened account Assets:Broker:Roth is being closed"],
      [
        "E1003",
        6,
        "Posting to inactive account Assets:Broker:VTI on 2024-05-01 (closed on 2024-04-01)",
      ],
    ]);
  });

  it("leaves a written close to the engine, which checks it already", () => {
    expect(
      check([
        close("Assets:Broker"),
        transaction("2024-05-01", ["Assets:Broker", "Assets:Cash"]),
      ]),
    ).toEqual([]);
  });

  // w31-routine/106: a `2024/04/01` or `2024-4-1` close is a written one too, and a
  // slash-dated transaction is still where the error goes.
  it("reads opens, closes and transactions in every date spelling", () => {
    const spelled = source
      .replace("2024-04-01 close", "2024/04/01 close")
      .replace("2024-04-01 *", "2024/4/1 *")
      .replace("2024-05-01 *", "2024/05/01 *")
      .replace("2024-01-01 open", "2024-1-1 open");
    expect(spelled).not.toContain("2024-0");
    expect(
      located(
        inactiveAfterGeneratedCloses(
          [
            close("Assets:Broker"),
            close("Assets:Broker:VTI"),
            transaction("2024-05-01", [
              "Assets:Broker:VTI",
              "Assets:Broker:VTI",
              "Assets:Cash",
            ]),
          ],
          { "main.bean": spelled },
          "main.bean",
        ),
      ),
    ).toEqual([
      [
        "E1003",
        6,
        "Posting to inactive account Assets:Broker:VTI on 2024-05-01 (closed on 2024-04-01)",
      ],
    ]);
    expect(
      located(
        inactiveAfterGeneratedCloses(
          [
            close("Assets:Broker:VTI"),
            transaction("2024-05-01", ["Assets:Broker:VTI", "Assets:Cash"]),
          ],
          {
            "main.bean": [
              'plugin "beancount.plugins.close_tree"',
              "2024-01-01 open Assets:Broker:VTI",
              "2024/04/01 close Assets:Broker:VTI",
            ].join("\n"),
          },
          "main.bean",
        ),
      ),
    ).toEqual([]);
  });
});

describe("openAutoAccounts", () => {
  const AUTO = 'plugin "beancount.plugins.auto_accounts"\n';
  const source = (plugins: string) => ({
    "main.bean": [
      `${plugins}2024-01-02 open Assets:Broker:VTI`,
      '2024-02-02 note Assets:OnlyNote "hi"',
      "2024-04-01 close Assets:Broker",
    ].join("\n"),
  });
  const neverOpened = (account: string): BeancountError => ({
    message: `Account ${account} was never opened`,
    code: "E1001",
    phase: "validate",
    hint: null,
    file: "main.bean",
    line: 6,
    column: 1,
    end_line: null,
    end_column: null,
    severity: "error",
  });
  const stream: DirectiveJson[] = [
    {
      type: "open",
      date: "2024-01-02",
      account: "Assets:Broker:VTI",
      currencies: [],
    },
    transaction("2024-01-02", ["Assets:Broker:VTI"]),
    {
      type: "note",
      date: "2024-02-02",
      account: "Assets:OnlyNote",
      comment: "hi",
    },
    close("Assets:Broker"),
  ];
  const unknown: BeancountError = {
    ...neverOpened("x"),
    message: "Invalid reference to unknown account 'Assets:OnlyNote'",
  };

  it("opens an account named only by a close or a note, on its first use", () => {
    const { directives, errors } = openAutoAccounts(
      stream,
      [neverOpened("Assets:Broker"), unknown],
      source(AUTO),
      "main.bean",
    );
    expect(errors).toEqual([]);
    expect(
      directives.flatMap((directive) =>
        directive.type === "open" ? [[directive.date, directive.account]] : [],
      ),
    ).toEqual([
      ["2024-01-02", "Assets:Broker:VTI"],
      ["2024-02-02", "Assets:OnlyNote"],
      ["2024-04-01", "Assets:Broker"],
    ]);
  });

  it("keeps the error without the plugin", () => {
    expect(
      openAutoAccounts(
        stream,
        [neverOpened("Assets:Broker")],
        source(""),
        "main.bean",
      ).errors,
    ).toEqual([neverOpened("Assets:Broker")]);
  });

  // w31-routine/155: `auto` runs auto_accounts.
  it("opens it under auto too", () => {
    expect(
      openAutoAccounts(
        stream,
        [neverOpened("Assets:Broker")],
        source('plugin "beancount.plugins.auto"\n'),
        "main.bean",
      ).errors,
    ).toEqual([]);
  });
});

// w21/756: after a close Beancount allows only balances, documents and notes;
// the engine checked transactions only, so a pad into a closed account passed.
describe("inactivePads", () => {
  const pad = (date: string): DirectiveJson => ({
    type: "pad",
    date,
    account: "Assets:Broker:VTI",
    source_account: "Equity:Opening",
  });
  const source = [
    "2024-04-01 close Assets:Broker",
    "2024-03-01 pad Assets:Broker:VTI Equity:Opening",
    "2024-05-01 pad Assets:Broker:VTI Equity:Opening",
  ].join("\n");
  const check = (directives: DirectiveJson[]) =>
    located(inactivePads(directives, { "main.bean": source }, "main.bean"));

  it("refuses a pad after close_tree's close, or a written one, on its line", () => {
    const opened: DirectiveJson = {
      type: "open",
      date: "2024-01-01",
      account: "Assets:Broker:VTI",
      currencies: [],
    };
    const late = [
      ["E1003", 3, "Invalid reference to inactive account 'Assets:Broker:VTI'"],
    ];
    expect(
      check([
        opened,
        close("Assets:Broker:VTI"),
        pad("2024-03-01"),
        pad("2024-05-01"),
      ]),
    ).toEqual(late);
  });

  it("leaves a pad before the close, and an open account, alone", () => {
    expect(check([pad("2024-05-01")])).toEqual([]);
    expect(check([close("Assets:Broker:VTI"), pad("2024-03-01")])).toEqual([]);
  });

  // w31-routine/107: the engine dates `2024/05/01` and `2024-5-1` as `2024-05-01`.
  it.each(["2024/05/01", "2024-5-1"])(
    "puts the error on a pad dated %s",
    (date) => {
      const written = source.replace("2024-05-01", date);
      expect(
        located(
          inactivePads(
            [close("Assets:Broker:VTI"), pad("2024-03-01"), pad("2024-05-01")],
            { "main.bean": written },
            "main.bean",
          ),
        ),
      ).toEqual([
        [
          "E1003",
          3,
          "Invalid reference to inactive account 'Assets:Broker:VTI'",
        ],
      ]);
    },
  );

  // w31-routine/569: inactivePads must locate date-glued, indented,
  // BOM-prefixed, syntax-recovered, and glued-comment pads consistently with
  // padLocator / E2003 Unused Pad entry.
  const locatedWithFile = (errors: BeancountError[]) =>
    errors.map((error) => [
      error.code,
      error.file,
      error.line,
      error.column,
      error.message,
    ]);

  it.each([
    ["date-glued", "2024-05-01pad Assets:Broker:VTI Equity:Opening"],
    ["slash date-glued", "2024/05/01pad Assets:Broker:VTI Equity:Opening"],
    ["unpadded date-glued", "2024-5-1pad Assets:Broker:VTI Equity:Opening"],
    [
      "space-indented after blank line",
      "  2024-05-01 pad Assets:Broker:VTI Equity:Opening",
    ],
    [
      "tab-indented after blank line",
      "\t2024-05-01 pad Assets:Broker:VTI Equity:Opening",
    ],
    [
      "indented and date-glued",
      "  2024-05-01pad Assets:Broker:VTI Equity:Opening",
    ],
    ["slash-recovered", "// 2024-05-01 pad Assets:Broker:VTI Equity:Opening"],
    [
      "slash-recovered and date-glued",
      "// 2024-05-01pad Assets:Broker:VTI Equity:Opening",
    ],
    [
      "tag-recovered",
      "#review 2024-05-01 pad Assets:Broker:VTI Equity:Opening",
    ],
    [
      "option-trailer recovered",
      'option "title" "T" 2024-05-01 pad Assets:Broker:VTI Equity:Opening',
    ],
    [
      "glued trailing semicolon comment",
      "2024-05-01 pad Assets:Broker:VTI Equity:Opening;note",
    ],
  ])(
    "locates a %s inactive pad to its exact file and line (w31-routine/569)",
    (_label, padLine) => {
      const written = [
        "2024-01-01 open Assets:Broker:VTI",
        "2024-01-01 open Equity:Opening",
        "2024-04-01 close Assets:Broker:VTI",
        "",
        padLine,
        "",
      ].join("\n");
      expect(
        locatedWithFile(
          inactivePads(
            [close("Assets:Broker:VTI"), pad("2024-05-01")],
            { "main.bean": written },
            "main.bean",
          ),
        ),
      ).toEqual([
        [
          "E1003",
          "main.bean",
          5,
          1,
          "Invalid reference to inactive account 'Assets:Broker:VTI'",
        ],
      ]);
    },
  );

  it.each([
    [
      "BOM-prefixed on line 1",
      {
        "main.bean": [
          "\uFEFF2024-05-01 pad Assets:Broker:VTI Equity:Opening",
          "2024-04-01 close Assets:Broker:VTI",
        ].join("\n"),
      },
      "main.bean",
      1,
    ],
    [
      "BOM-prefixed date-glued on line 1",
      {
        "main.bean": [
          "\uFEFF2024-05-01pad Assets:Broker:VTI Equity:Opening",
          "2024-04-01 close Assets:Broker:VTI",
        ].join("\n"),
      },
      "main.bean",
      1,
    ],
    [
      "BOM-prefixed indented on line 1",
      {
        "main.bean": [
          "\uFEFF  2024-05-01 pad Assets:Broker:VTI Equity:Opening",
          "2024-04-01 close Assets:Broker:VTI",
        ].join("\n"),
      },
      "main.bean",
      1,
    ],
    [
      "BOM-prefixed in included file",
      {
        "main.bean": [
          'include "pad.bean"',
          "2024-04-01 close Assets:Broker:VTI",
        ].join("\n"),
        "pad.bean": "\uFEFF2024-05-01 pad Assets:Broker:VTI Equity:Opening\n",
      },
      "pad.bean",
      1,
    ],
  ])(
    "locates a %s inactive pad (w31-routine/569)",
    (_label, files, expectedFile, expectedLine) => {
      expect(
        locatedWithFile(
          inactivePads(
            [close("Assets:Broker:VTI"), pad("2024-05-01")],
            files,
            "main.bean",
          ),
        ),
      ).toEqual([
        [
          "E1003",
          expectedFile,
          expectedLine,
          1,
          "Invalid reference to inactive account 'Assets:Broker:VTI'",
        ],
      ]);
    },
  );

  it("ignores pad-like comments, multiline strings, and refused-line decoys and locates twin non-column-0 pads (w31-routine/569)", () => {
    const files = {
      "main.bean": [
        "2024-04-01 close Assets:Broker:VTI",
        "2024-04-01 close Equity:Opening",
        "; 2024-05-01 pad Assets:Broker:VTI Equity:Opening",
        '2024-01-01 note Assets:Broker:VTI "multiline',
        "2024-05-01 pad Assets:Broker:VTI Equity:Opening",
        'end"',
        "2024-05-01 pad Assets:Broker:VTI Equity:Opening",
        "remember to check",
        "",
        "2024-05-01pad Assets:Broker:VTI Equity:Opening",
        "// 2024-05-01 pad Assets:Broker:VTI Equity:Opening",
        "",
      ].join("\n"),
    };
    expect(
      locatedWithFile(
        inactivePads(
          [
            close("Assets:Broker:VTI"),
            close("Equity:Opening"),
            pad("2024-05-01"),
            pad("2024-05-01"),
          ],
          files,
          "main.bean",
        ),
      ),
    ).toEqual([
      [
        "E1003",
        "main.bean",
        10,
        1,
        "Invalid reference to inactive account 'Assets:Broker:VTI'",
      ],
      [
        "E1003",
        "main.bean",
        10,
        1,
        "Invalid reference to inactive account 'Equity:Opening'",
      ],
      [
        "E1003",
        "main.bean",
        11,
        1,
        "Invalid reference to inactive account 'Assets:Broker:VTI'",
      ],
      [
        "E1003",
        "main.bean",
        11,
        1,
        "Invalid reference to inactive account 'Equity:Opening'",
      ],
    ]);
  });
});

// w21/775: close_tree runs at its place among the plugins. Declared before
// auto_accounts it sees only the written opens: it closes no child the source
// does not open, and drops the close of a parent the source does not open.
describe("close_tree before auto_accounts", () => {
  const CLOSE_TREE = 'plugin "beancount.plugins.close_tree"';
  const AUTO = 'plugin "beancount.plugins.auto_accounts"';
  const ledger = (plugins: string[], ...lines: string[]) => ({
    "main.bean": [
      ...plugins,
      '2024-01-02 * "Buy"',
      "  Assets:Broker:VTI  1 USD",
      "  Assets:Cash",
      "2024-04-01 close Assets:Broker",
      '2024-05-01 * "Late"',
      "  Assets:Broker:VTI  1 USD",
      "  Assets:Cash",
      ...lines,
    ].join("\n"),
  });
  // The engine's stream closes the child whatever the order.
  const stream = [
    transaction("2024-01-02", ["Assets:Broker:VTI", "Assets:Cash"]),
    close("Assets:Broker"),
    close("Assets:Broker:VTI"),
    transaction("2024-05-01", ["Assets:Broker:VTI", "Assets:Cash"]),
  ];
  const late = [
    "E1003",
    7,
    "Posting to inactive account Assets:Broker:VTI on 2024-05-01 (closed on 2024-04-01)",
  ];
  const posted = (files: Record<string, string>) =>
    located(inactiveAfterGeneratedCloses(stream, files, "main.bean"));

  it("closes no child the source does not open, as bean-check", () => {
    expect(posted(ledger([CLOSE_TREE, AUTO]))).toEqual([]);
    expect(posted(ledger([AUTO, CLOSE_TREE]))).toEqual([late]);
    expect(
      posted(ledger(['plugin "beancount.plugins.auto"', CLOSE_TREE])),
    ).toEqual([late]);
    expect(
      posted(ledger([CLOSE_TREE, AUTO], "2024-01-01 open Assets:Broker:VTI")),
    ).toEqual([late]);
  });

  it("allows a pad into such a child", () => {
    const pads = (plugins: string[]) =>
      located(
        inactivePads(
          [
            close("Assets:Broker"),
            close("Assets:Broker:VTI"),
            {
              type: "pad",
              date: "2024-05-01",
              account: "Assets:Broker:VTI",
              source_account: "Equity:Opening",
            },
          ],
          {
            "main.bean": [
              ...plugins,
              "2024-04-01 close Assets:Broker",
              "2024-05-01 pad Assets:Broker:VTI Equity:Opening",
            ].join("\n"),
          },
          "main.bean",
        ),
      );
    expect(pads([CLOSE_TREE, AUTO])).toEqual([]);
    expect(pads([AUTO, CLOSE_TREE])).toEqual([
      ["E1003", 4, "Invalid reference to inactive account 'Assets:Broker:VTI'"],
    ]);
  });

  const engineError = (message: string, line: number): BeancountError => ({
    message,
    code: "E1003",
    phase: "validate",
    hint: null,
    file: "main.bean",
    line,
    column: 1,
    end_line: null,
    end_column: null,
    severity: "error",
  });
  // The engine checks the written close of a parent close_tree drops.
  const parentErrors = [
    engineError("Account Assets:Broker was never opened", 6),
    engineError("Account Assets:Broker was never opened", 8),
    engineError(
      "Posting to inactive account Assets:Broker on 2024-05-01 (closed on 2024-04-01)",
      7,
    ),
    engineError("Cannot close account Assets:Broker with non-zero balance", 6),
    engineError("Account Assets:Cash was never opened", 9),
  ];
  // Two lines before the entries, so the close is on line 6.
  const kept = (plugins: string[], ...lines: string[]) =>
    withoutDroppedCloseErrors(
      parentErrors,
      ledger([...plugins, ";", ";"].slice(0, 2), ...lines),
      "main.bean",
    ).map((error) => [error.line, error.message]);

  it("drops the engine's errors about a parent close close_tree drops", () => {
    // Only its close's own "never opened": a posting's is still one.
    expect(kept([CLOSE_TREE])).toEqual([
      [8, "Account Assets:Broker was never opened"],
      [9, "Account Assets:Cash was never opened"],
    ]);
    expect(kept([CLOSE_TREE, AUTO])).toEqual(kept([CLOSE_TREE]));
  });

  it("keeps them when the close stands", () => {
    expect(kept([])).toHaveLength(parentErrors.length);
    expect(kept([AUTO, CLOSE_TREE])).toHaveLength(parentErrors.length);
    expect(kept([CLOSE_TREE], "2024-01-01 open Assets:Broker")).toHaveLength(
      parentErrors.length,
    );
  });
});

// w31-routine/310: Beancount's close_tree keeps a written close only of an account it
// sees opened. Its docstring closes `Assets:Brokerage`, which nothing opens,
// over two opened children: the stream holds the children's closes alone, so
// Fava's accounts, the attributes and the entry counts never name the parent.
describe("withoutDroppedCloses", () => {
  const CLOSE_TREE = 'plugin "beancount.plugins.close_tree"';
  const AUTO = 'plugin "beancount.plugins.auto_accounts"';
  const open = (account: string): DirectiveJson => ({
    type: "open",
    date: "2025-01-01",
    account,
    currencies: [],
  });
  const source = (plugins: string[], ...lines: string[]) => ({
    "main.bean": [
      ...plugins,
      "2025-01-01 open Assets:Brokerage:AAPL",
      "2025-01-01 open Assets:Brokerage:ORNG",
      ...lines,
      "2025-06-30 close Assets:Brokerage",
    ].join("\n"),
  });
  // The engine's stream: the written close, then close_tree's.
  const stream = [
    open("Assets:Brokerage:AAPL"),
    open("Assets:Brokerage:ORNG"),
    close("Assets:Brokerage", "2025-06-30"),
    close("Assets:Brokerage:AAPL", "2025-06-30"),
    close("Assets:Brokerage:ORNG", "2025-06-30"),
  ];
  const closed = (files: Record<string, string>, directives = stream) =>
    withoutDroppedCloses(directives, files, "main.bean").flatMap((directive) =>
      directive.type === "close" ? [directive.account] : [],
    );

  it("drops the close of a parent nothing opens, as close_tree does", () => {
    expect(closed(source([CLOSE_TREE]))).toEqual([
      "Assets:Brokerage:AAPL",
      "Assets:Brokerage:ORNG",
    ]);
    // An include's close too; every close of it, and a grandparent's.
    expect(
      closed(
        {
          "main.bean": [
            CLOSE_TREE,
            'include "closes.bean"',
            "2025-01-01 open Assets:Brokerage:AAPL",
            "2025-01-01 open Assets:Brokerage:ORNG",
          ].join("\n"),
          "closes.bean": [
            "2025-06-30 close Assets:Brokerage",
            "2025-07-30 close Assets:Brokerage",
            "2025-06-30 close Assets",
          ].join("\n"),
        },
        [
          ...stream,
          close("Assets", "2025-06-30"),
          close("Assets:Brokerage", "2025-07-30"),
        ],
      ),
    ).toEqual(["Assets:Brokerage:AAPL", "Assets:Brokerage:ORNG"]);
  });

  it("keeps a close of an account opened when close_tree runs", () => {
    const every = [
      "Assets:Brokerage",
      "Assets:Brokerage:AAPL",
      "Assets:Brokerage:ORNG",
    ];
    expect(
      closed(source([CLOSE_TREE], "2025-01-01 open Assets:Brokerage"), [
        open("Assets:Brokerage"),
        ...stream,
      ]),
    ).toEqual(every);
    // auto_accounts declared first opens it on its close; `auto` runs it.
    expect(closed(source([AUTO, CLOSE_TREE]))).toEqual(every);
    expect(
      closed(source(['plugin "beancount.plugins.auto"', CLOSE_TREE])),
    ).toEqual(every);
    // Without close_tree, a written close stands, an error of its own.
    expect(closed(source([]))).toEqual(every);
  });

  it("drops a child's close the engine made where close_tree sees it unopened", () => {
    // Declared before auto_accounts, close_tree sees only the written opens.
    const files = {
      "main.bean": [
        CLOSE_TREE,
        AUTO,
        "2025-01-01 open Assets:Brokerage:AAPL",
        "2025-06-30 close Assets:Brokerage",
      ].join("\n"),
    };
    expect(
      closed(files, [
        open("Assets:Brokerage:AAPL"),
        open("Assets:Brokerage:VTI"),
        close("Assets:Brokerage", "2025-06-30"),
        close("Assets:Brokerage:AAPL", "2025-06-30"),
        close("Assets:Brokerage:VTI", "2025-06-30"),
      ]),
    ).toEqual(["Assets:Brokerage:AAPL"]);
  });

  it("drops the never-opened error of each close of it the source writes", () => {
    const files = {
      "main.bean": [
        CLOSE_TREE,
        "2025-01-01 open Assets:Brokerage:AAPL",
        "2025-06-30 close Assets:Brokerage",
        "2025-07-30 close Assets:Brokerage",
        '2025-08-01 * "Late"',
        "  Assets:Brokerage  5 USD",
        "  Equity:Opening",
      ].join("\n"),
    };
    const neverOpened = (line: number): BeancountError => ({
      message: "Account Assets:Brokerage was never opened",
      code: "E1001",
      phase: "validate",
      hint: null,
      file: "main.bean",
      line,
      column: 1,
      end_line: null,
      end_column: null,
      severity: "error",
    });
    // A posting to it after the close is still one: bean-check's "unknown
    // account" (w23-routine/067 keeps the engine's words for it).
    expect(
      withoutDroppedCloseErrors(
        [neverOpened(3), neverOpened(4), neverOpened(5)],
        files,
        "main.bean",
      ),
    ).toEqual([neverOpened(5)]);
  });
});

// w31-routine/310: BQL reads the snapshot's stream where the engine's run keeps a
// close close_tree drops, as stock's `#accounts` and `#entries` leave it out.
describe("closeTreeDropsCloses", () => {
  const CLOSE_TREE = 'plugin "beancount.plugins.close_tree"';
  const AUTO = 'plugin "beancount.plugins.auto_accounts"';
  const drops = (...lines: string[]) =>
    closeTreeDropsCloses({ "main.bean": lines.join("\n") }, "main.bean");
  const OPENS = [
    "2025-01-01 open Assets:Brokerage:AAPL",
    "2025-06-30 close Assets:Brokerage",
  ];

  it("reads a close close_tree drops, or may drop", () => {
    expect(drops(CLOSE_TREE, ...OPENS)).toBe(true);
    // Before auto_accounts, close_tree closes no child only it opens.
    expect(
      drops(CLOSE_TREE, AUTO, ...OPENS, "2025-01-01 open Assets:Brokerage"),
    ).toBe(true);
  });

  it("reads none where every close stands", () => {
    expect(drops(...OPENS)).toBe(false);
    expect(drops(AUTO, CLOSE_TREE, ...OPENS)).toBe(false);
    expect(
      drops(CLOSE_TREE, ...OPENS, "2025-01-01 open Assets:Brokerage"),
    ).toBe(false);
    expect(
      drops(CLOSE_TREE, AUTO, "2025-01-01 open Assets:Brokerage:AAPL"),
    ).toBe(false);
  });
});

// w31-routine/311: declared after auto_accounts, close_tree closes every account it
// opened under a closed parent, one only a note names too; BQL then reads
// the snapshot's stream, which holds those closes.
describe("closeTreeSeesAutoOpens", () => {
  const sees = (...plugins: string[]) =>
    closeTreeSeesAutoOpens(
      {
        "main.bean": plugins
          .map((plugin) => `plugin "beancount.plugins.${plugin}"`)
          .join("\n"),
      },
      "main.bean",
    );

  it("reads auto_accounts or auto declared before close_tree", () => {
    expect(sees("auto_accounts", "close_tree")).toBe(true);
    expect(sees("auto", "check_drained", "close_tree")).toBe(true);
    expect(sees("close_tree", "auto_accounts")).toBe(false);
    expect(sees("auto_accounts")).toBe(false);
    expect(sees("close_tree")).toBe(false);
  });
});

// w21/776: a stream revalidated after the fava plugins holds the engine's
// close_tree closes. Its errors about them were kept in place of these, so a
// late child's located "being closed" became an unlocated "never opened".
describe("withoutGeneratedCloseErrors", () => {
  const revalidated = (
    message: string,
    file: string | null,
    line: number | null,
  ): BeancountError => ({
    message,
    code: "E1003",
    phase: "validate",
    hint: null,
    file,
    line,
    column: null,
    end_line: null,
    end_column: null,
    severity: "error",
  });
  const files = {
    "main.bean": [
      'plugin "beancount.plugins.close_tree"',
      'plugin "fava.plugins.tag_discovered_documents"',
      "2024-04-01 close Assets:Broker",
      "2024-04-01 close Assets:Other:Cash",
    ].join("\n"),
  };
  const errors = [
    revalidated("Account Assets:Broker:Roth was never opened", null, null),
    revalidated(
      "Posting to inactive account Assets:Broker:VTI on 2024-05-01 (closed on 2024-04-01)",
      "main.bean",
      8,
    ),
    revalidated(
      "Cannot close account Assets:Broker:VTI with non-zero balance",
      null,
      null,
    ),
    // A written close, a posting's own never-opened, and another account's.
    revalidated(
      "Posting to inactive account Assets:Other:Cash on 2024-05-01 (closed on 2024-04-01)",
      "main.bean",
      9,
    ),
    revalidated("Account Assets:Broker:Roth was never opened", "main.bean", 9),
    revalidated("Account Assets:Broker:Roth2 was never opened", null, null),
  ];

  it("leaves close_tree's closes to inactiveAfterGeneratedCloses", () => {
    expect(
      withoutGeneratedCloseErrors(
        errors,
        [
          close("Assets:Broker"),
          close("Assets:Broker:VTI"),
          close("Assets:Broker:Roth"),
          close("Assets:Other:Cash"),
        ],
        files,
        "main.bean",
      ),
    ).toEqual(errors.slice(3));
  });
});
