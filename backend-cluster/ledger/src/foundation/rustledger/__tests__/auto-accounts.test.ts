import type { BeancountError, DirectiveJson } from "@rustledger/wasm";
import { openAutoAccounts, withoutUnreadAutoOpens } from "../auto-accounts";
import { markUnbookedDirective } from "../plugins/provenance";

/**
 * w31-routine/309: Beancount's auto_accounts opens an account on the first directive
 * that names it, of any kind. The engine's opens it on its first posting,
 * balance or pad, so a note, document or close dated earlier read as "used on
 * … but not opened until …", where bean-check 3.2.3 reads the ledger clean.
 * The stream and errors are scripted as the engine returns them (WASM-free);
 * `yarn verify:rustledger` checks the live engine.
 */
const AUTO = 'plugin "beancount.plugins.auto_accounts"';
const open = (date: string, account: string): DirectiveJson => ({
  type: "open",
  date,
  account,
  currencies: [],
});
const salary = (
  account = "Assets:Cash",
  date = "2025-01-05",
): DirectiveJson => ({
  type: "transaction",
  date,
  flag: "*",
  narration: "Salary",
  tags: [],
  links: [],
  postings: [
    { account, units: { number: "100.00", currency: "USD" } },
    { account: "Income:Salary", units: { number: "-100.00", currency: "USD" } },
  ],
});
const engineError = (message: string, line: number): BeancountError => ({
  message,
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
const unknown = (account: string, line: number) =>
  engineError(`Invalid reference to unknown account '${account}'`, line);
const run = (
  lines: string[],
  directives: DirectiveJson[],
  errors: BeancountError[],
) =>
  openAutoAccounts(
    directives,
    errors,
    { "main.bean": lines.join("\n") },
    "main.bean",
  );
const opens = (directives: DirectiveJson[]) =>
  directives.flatMap((directive) =>
    directive.type === "open" ? [[directive.date, directive.account]] : [],
  );
const located = (errors: BeancountError[]) =>
  errors.map((error) => [error.code, error.line, error.message]);
const salaryLines = [
  '2025-01-05 * "Salary"',
  "  Assets:Cash  100.00 USD",
  "  Income:Salary",
];

describe("openAutoAccounts on an account the engine opens late", () => {
  const first = (directive: DirectiveJson, written: string) =>
    run(
      ['option "operating_currency" "USD"', AUTO, written, ...salaryLines],
      [
        directive,
        open("2025-01-05", "Assets:Cash"),
        open("2025-01-05", "Income:Salary"),
        salary(),
      ],
      [unknown("Assets:Cash", 3)],
    );

  it.each([
    [
      "note",
      {
        type: "note",
        date: "2025-01-01",
        account: "Assets:Cash",
        comment: "Opened at the branch",
      } as DirectiveJson,
      '2025-01-01 note Assets:Cash "Opened at the branch"',
    ],
    [
      "document",
      {
        type: "document",
        date: "2025-01-01",
        account: "Assets:Cash",
        path: "statement.pdf",
      } as DirectiveJson,
      '2025-01-01 document Assets:Cash "statement.pdf"',
    ],
  ])(
    "opens it on a %s dated before its first posting",
    (_, directive, written) => {
      const { directives, errors } = first(directive, written);
      expect(errors).toEqual([]);
      expect(directives.map((entry) => entry.type)).toEqual([
        "open",
        directive.type,
        "open",
        "transaction",
      ]);
      expect(opens(directives)).toEqual([
        ["2025-01-01", "Assets:Cash"],
        ["2025-01-05", "Income:Salary"],
      ]);
    },
  );

  it("opens it on a note before a balance, and on a note written after the posting", () => {
    const note: DirectiveJson = {
      type: "note",
      date: "2025-01-01",
      account: "Assets:Cash",
      comment: "hi",
    };
    const balance = run(
      [
        AUTO,
        '2025-01-01 note Assets:Cash "hi"',
        "2025-01-05 balance Assets:Cash 0 USD",
      ],
      [
        note,
        open("2025-01-05", "Assets:Cash"),
        {
          type: "balance",
          date: "2025-01-05",
          account: "Assets:Cash",
          amount: { number: "0", currency: "USD" },
        } as DirectiveJson,
      ],
      [unknown("Assets:Cash", 2)],
    );
    expect(balance.errors).toEqual([]);
    expect(opens(balance.directives)).toEqual([["2025-01-01", "Assets:Cash"]]);

    // The stream is in date order whatever the file's.
    const later = run(
      [AUTO, ...salaryLines, '2025-01-01 note Assets:Cash "hi"'],
      [
        note,
        open("2025-01-05", "Assets:Cash"),
        open("2025-01-05", "Income:Salary"),
        salary(),
      ],
      [unknown("Assets:Cash", 5)],
    );
    expect(later.errors).toEqual([]);
    expect(opens(later.directives)[0]).toEqual(["2025-01-01", "Assets:Cash"]);
  });

  it("leads the day with the open, before the day's other entries", () => {
    const { directives } = run(
      [AUTO, '2025-01-01 note Assets:Cash "hi"', ...salaryLines],
      [
        open("2025-01-01", "Assets:Bank"),
        salary("Assets:Bank", "2025-01-01"),
        {
          type: "note",
          date: "2025-01-01",
          account: "Assets:Cash",
          comment: "hi",
        },
        open("2025-01-05", "Assets:Cash"),
        salary(),
      ],
      [unknown("Assets:Cash", 2)],
    );
    expect(directives.map((entry) => entry.type)).toEqual([
      "open",
      "open",
      "transaction",
      "note",
      "transaction",
    ]);
    expect(opens(directives)).toEqual([
      ["2025-01-01", "Assets:Cash"],
      ["2025-01-01", "Assets:Bank"],
    ]);
  });

  it("opens it on a close before its first posting, which the posting is then after", () => {
    const { directives, errors } = run(
      [
        AUTO,
        "2025-01-01 close Liabilities:Card",
        '2025-01-05 * "Charge"',
        "  Liabilities:Card  -10.00 USD",
        "  Expenses:Food",
      ],
      [
        { type: "close", date: "2025-01-01", account: "Liabilities:Card" },
        open("2025-01-05", "Expenses:Food"),
        open("2025-01-05", "Liabilities:Card"),
        {
          ...salary("Liabilities:Card"),
          narration: "Charge",
          postings: [
            {
              account: "Liabilities:Card",
              units: { number: "-10.00", currency: "USD" },
            },
            {
              account: "Expenses:Food",
              units: { number: "10.00", currency: "USD" },
            },
          ],
        } as DirectiveJson,
      ],
      [engineError("Account Liabilities:Card was never opened", 2)],
    );
    expect(opens(directives)).toEqual([
      ["2025-01-01", "Liabilities:Card"],
      ["2025-01-05", "Expenses:Food"],
    ]);
    // bean-check: "Invalid reference to inactive account", on the posting.
    expect(located(errors)).toEqual([
      [
        "E1003",
        3,
        "Posting to inactive account Liabilities:Card on 2025-01-05 (closed on 2025-01-01)",
      ],
    ]);
  });

  it("keeps a written open, and the error of a note before it", () => {
    const stream = [
      {
        type: "note",
        date: "2025-01-01",
        account: "Assets:Cash",
        comment: "hi",
      },
      open("2025-01-03", "Assets:Cash"),
      open("2025-01-05", "Income:Salary"),
      salary(),
    ] as DirectiveJson[];
    const before = unknown("Assets:Cash", 2);
    const { directives, errors } = run(
      [
        AUTO,
        '2025-01-01 note Assets:Cash "hi"',
        "2025-01-03 open Assets:Cash",
        ...salaryLines,
      ],
      stream,
      [before],
    );
    expect(errors).toEqual([before]);
    expect(directives).toEqual(stream);
  });

  it("leaves the engine's open without the plugin", () => {
    const stream = [
      {
        type: "note",
        date: "2025-01-01",
        account: "Assets:Cash",
        comment: "hi",
      },
      open("2025-01-05", "Assets:Cash"),
    ] as DirectiveJson[];
    const before = unknown("Assets:Cash", 1);
    expect(run(['2025-01-01 note Assets:Cash "hi"'], stream, [before])).toEqual(
      {
        directives: stream,
        errors: [before],
      },
    );
  });

  // Declared before close_tree, auto_accounts never sees the child closes it
  // adds: a child named by a note after its parent's close opens on the note,
  // and the close before it is "Unopened account … is being closed".
  it("does not open an account on a close close_tree made", () => {
    const { directives } = run(
      [
        AUTO,
        'plugin "beancount.plugins.close_tree"',
        "2024-04-01 close Assets:Broker",
        '2024-05-01 note Assets:Broker:VTI "x"',
      ],
      [
        { type: "close", date: "2024-04-01", account: "Assets:Broker" },
        { type: "close", date: "2024-04-01", account: "Assets:Broker:VTI" },
        {
          type: "note",
          date: "2024-05-01",
          account: "Assets:Broker:VTI",
          comment: "x",
        },
        open("2024-06-01", "Assets:Broker:VTI"),
      ],
      [
        engineError("Account Assets:Broker was never opened", 3),
        unknown("Assets:Broker:VTI", 4),
      ],
    );
    expect(opens(directives)).toEqual([
      ["2024-04-01", "Assets:Broker"],
      ["2024-05-01", "Assets:Broker:VTI"],
    ]);
  });

  // w31-routine/310: declared before auto_accounts, close_tree drops the close of a
  // parent the source does not open, so auto_accounts never sees it: the
  // parent opens on a later use, or not at all.
  it("does not open an account on a close close_tree dropped", () => {
    const lines = (...more: string[]) => [
      'plugin "beancount.plugins.close_tree"',
      AUTO,
      "2024-01-01 open Assets:Broker:VTI",
      "2024-04-01 close Assets:Broker",
      ...more,
    ];
    const parentClose = engineError(
      "Account Assets:Broker was never opened",
      4,
    );
    const closes = [
      { type: "close", date: "2024-04-01", account: "Assets:Broker" },
      { type: "close", date: "2024-04-01", account: "Assets:Broker:VTI" },
    ] as DirectiveJson[];
    const alone = run(
      lines(),
      [open("2024-01-01", "Assets:Broker:VTI"), ...closes],
      [parentClose],
    );
    expect(opens(alone.directives)).toEqual([
      ["2024-01-01", "Assets:Broker:VTI"],
    ]);
    // withoutDroppedCloseErrors drops it, with the close.
    expect(alone.errors).toEqual([parentClose]);

    const noted = run(
      lines('2024-05-01 note Assets:Broker "x"'),
      [
        open("2024-01-01", "Assets:Broker:VTI"),
        ...closes,
        {
          type: "note",
          date: "2024-05-01",
          account: "Assets:Broker",
          comment: "x",
        },
      ],
      [parentClose, unknown("Assets:Broker", 5)],
    );
    expect(opens(noted.directives)).toEqual([
      ["2024-01-01", "Assets:Broker:VTI"],
      ["2024-05-01", "Assets:Broker"],
    ]);
    expect(noted.errors).toEqual([]);
  });
});

// w31-routine/311: declared after auto_accounts, Beancount's close_tree sees every
// account it opened, and closes each one under a closed parent. The engine's
// closes only the accounts its own run opened, none named only by a note or a
// document, so the snapshot listed such a child open after its parent's close.
describe("openAutoAccounts before close_tree", () => {
  const CLOSE_TREE = 'plugin "beancount.plugins.close_tree"';
  const note = (date: string, account: string): DirectiveJson => ({
    type: "note",
    date,
    account,
    comment: "x",
  });
  const close = (date: string, account: string): DirectiveJson => ({
    type: "close",
    date,
    account,
  });
  const closes = (directives: DirectiveJson[]) =>
    directives.flatMap((directive) =>
      directive.type === "close" ? [[directive.date, directive.account]] : [],
    );

  it("closes a child only a note names with its parent", () => {
    const { directives, errors } = run(
      [
        AUTO,
        CLOSE_TREE,
        "2024-01-01 open Assets:Broker",
        '2024-02-01 note Assets:Broker:VTI "x"',
        '2024-02-01 note Assets:Broker:VTI:Lot "x"',
        "2024-04-01 close Assets:Broker",
      ],
      [
        open("2024-01-01", "Assets:Broker"),
        note("2024-02-01", "Assets:Broker:VTI"),
        note("2024-02-01", "Assets:Broker:VTI:Lot"),
        close("2024-04-01", "Assets:Broker"),
      ],
      [unknown("Assets:Broker:VTI", 4), unknown("Assets:Broker:VTI:Lot", 5)],
    );
    expect(opens(directives)).toEqual([
      ["2024-01-01", "Assets:Broker"],
      ["2024-02-01", "Assets:Broker:VTI"],
      ["2024-02-01", "Assets:Broker:VTI:Lot"],
    ]);
    // After the parent's close, a grandchild too.
    expect(closes(directives)).toEqual([
      ["2024-04-01", "Assets:Broker"],
      ["2024-04-01", "Assets:Broker:VTI"],
      ["2024-04-01", "Assets:Broker:VTI:Lot"],
    ]);
    expect(errors).toEqual([]);
  });

  it("adds it after the closes the engine's close_tree made", () => {
    const { directives } = run(
      [
        AUTO,
        CLOSE_TREE,
        '2024-02-01 note Assets:Broker:VTI "x"',
        '2024-02-01 * "Salary"',
        "  Assets:Broker:AAPL  100.00 USD",
        "  Income:Salary",
        "2024-04-01 close Assets:Broker",
        '2024-05-01 note Assets:Broker "x"',
      ],
      [
        open("2024-02-01", "Assets:Broker:AAPL"),
        open("2024-02-01", "Income:Salary"),
        note("2024-02-01", "Assets:Broker:VTI"),
        salary("Assets:Broker:AAPL", "2024-02-01"),
        close("2024-04-01", "Assets:Broker"),
        close("2024-04-01", "Assets:Broker:AAPL"),
        note("2024-05-01", "Assets:Broker"),
      ],
      [
        unknown("Assets:Broker:VTI", 3),
        engineError("Account Assets:Broker was never opened", 7),
      ],
    );
    expect(
      directives.map((directive) =>
        "account" in directive
          ? `${directive.type} ${directive.account}`
          : directive.type,
      ),
    ).toEqual([
      // Each open auto_accounts makes leads its day (w31-routine/309).
      "open Assets:Broker:VTI",
      "open Assets:Broker:AAPL",
      "open Income:Salary",
      "note Assets:Broker:VTI",
      "transaction",
      "open Assets:Broker",
      "close Assets:Broker",
      "close Assets:Broker:AAPL",
      "close Assets:Broker:VTI",
      "note Assets:Broker",
    ]);
  });

  it("closes it on the first close of a parent, and not one it closes itself", () => {
    const { directives } = run(
      [
        AUTO,
        CLOSE_TREE,
        "2024-01-01 open Assets:Broker",
        "2024-01-01 open Assets:Broker:VTI",
        '2024-02-01 note Assets:Broker:VTI:Lot "x"',
        '2024-02-01 note Assets:Broker:Cash "x"',
        "2024-03-01 close Assets:Broker:VTI",
        "2024-04-01 close Assets:Broker",
        "2024-04-01 close Assets:Broker:Cash",
      ],
      [
        open("2024-01-01", "Assets:Broker"),
        open("2024-01-01", "Assets:Broker:VTI"),
        note("2024-02-01", "Assets:Broker:VTI:Lot"),
        note("2024-02-01", "Assets:Broker:Cash"),
        close("2024-03-01", "Assets:Broker:VTI"),
        close("2024-04-01", "Assets:Broker"),
        close("2024-04-01", "Assets:Broker:Cash"),
      ],
      [unknown("Assets:Broker:VTI:Lot", 5), unknown("Assets:Broker:Cash", 6)],
    );
    expect(closes(directives)).toEqual([
      ["2024-03-01", "Assets:Broker:VTI"],
      ["2024-03-01", "Assets:Broker:VTI:Lot"],
      ["2024-04-01", "Assets:Broker"],
      ["2024-04-01", "Assets:Broker:Cash"],
    ]);
  });

  it("closes none declared after close_tree, which never sees the open", () => {
    const { directives } = run(
      [
        CLOSE_TREE,
        AUTO,
        "2024-01-01 open Assets:Broker",
        '2024-02-01 note Assets:Broker:VTI "x"',
        "2024-04-01 close Assets:Broker",
      ],
      [
        open("2024-01-01", "Assets:Broker"),
        note("2024-02-01", "Assets:Broker:VTI"),
        close("2024-04-01", "Assets:Broker"),
      ],
      [unknown("Assets:Broker:VTI", 4)],
    );
    expect(opens(directives)).toEqual([
      ["2024-01-01", "Assets:Broker"],
      ["2024-02-01", "Assets:Broker:VTI"],
    ]);
    expect(closes(directives)).toEqual([["2024-04-01", "Assets:Broker"]]);
  });

  // Stock's check_drained never makes a zero balance after a close
  // close_tree dropped before it ran, so auto_accounts never reads one.
  it("opens nothing on an entry stock's plugins never make", () => {
    const drained: DirectiveJson = {
      type: "balance",
      date: "2024-04-02",
      account: "Assets:Broker",
      amount: { number: "0", currency: "USD" },
    };
    const lines = [
      CLOSE_TREE,
      AUTO,
      'plugin "beancount.plugins.check_drained"',
      "2024-01-01 open Assets:Broker:VTI",
      "2024-04-01 close Assets:Broker",
      ...salaryLines.map((line) =>
        line.replace("2025-01-05", "2024-05-01").replace("Cash", "Broker"),
      ),
    ];
    const stream = [
      open("2024-01-01", "Assets:Broker:VTI"),
      close("2024-04-01", "Assets:Broker"),
      close("2024-04-01", "Assets:Broker:VTI"),
      drained,
      open("2024-05-01", "Assets:Broker"),
      open("2024-05-01", "Income:Salary"),
      salary("Assets:Broker", "2024-05-01"),
    ];
    const errors = [engineError("Account Assets:Broker was never opened", 5)];
    const engineOpens = (noUse: Set<DirectiveJson>) =>
      opens(
        openAutoAccounts(
          stream,
          errors,
          { "main.bean": lines.join("\n") },
          "main.bean",
          noUse,
        ).directives,
      );
    expect(engineOpens(new Set([drained]))).toEqual([
      ["2024-01-01", "Assets:Broker:VTI"],
      ["2024-05-01", "Assets:Broker"],
      ["2024-05-01", "Income:Salary"],
    ]);
    // Read as a use, the balance opened it the day after its dropped close.
    expect(engineOpens(new Set())[1]).toEqual(["2024-04-02", "Assets:Broker"]);
  });
});

/**
 * w31-routine/366: the engine reads a close before its own open as a close of an
 * account never opened, and the first close after that open as the
 * account's first. Once auto_accounts opened the account on its first use,
 * that error went with the rest, so a second close read clean. bean-check
 * 3.2.3 reports each close after the first, by date, as "Duplicate close
 * directive"; hosted says it in the engine's words for an account it opened
 * itself. The inputs are what the live engine hands `openAutoAccounts` for
 * each ledger.
 */
describe("openAutoAccounts on an account closed twice", () => {
  const close = (date: string): DirectiveJson => ({
    type: "close",
    date,
    account: "Assets:Cash",
  });
  const pay = (date: string): DirectiveJson => ({
    type: "transaction",
    date,
    flag: "*",
    narration: "Pay",
    tags: [],
    links: [],
    postings: [
      { account: "Assets:Cash", units: { number: "5", currency: "USD" } },
      { account: "Income:Pay", units: { number: "-5", currency: "USD" } },
    ],
  });
  const payLines = (date: string) => [
    `${date} * "Pay"`,
    "  Assets:Cash  5 USD",
    "  Income:Pay",
  ];
  const never = (line: number) =>
    engineError("Account Assets:Cash was never opened", line);
  const again = (line: number) => [
    "E1003",
    line,
    "Account Assets:Cash already closed",
  ];
  const inactive = (line: number, on: string, closed: string) => [
    "E1003",
    line,
    `Posting to inactive account Assets:Cash on ${on} (closed on ${closed})`,
  ];

  it("reports the second close of an account only closes name", () => {
    const { directives, errors } = run(
      [
        AUTO,
        "",
        "2026-01-05 close Assets:Cash",
        "",
        "2026-01-14 close Assets:Cash",
      ],
      [close("2026-01-05"), close("2026-01-14")],
      [never(3), never(5)],
    );
    expect(opens(directives)).toEqual([["2026-01-05", "Assets:Cash"]]);
    expect(located(errors)).toEqual([again(5)]);
  });

  it("reports both closes before its first posting, and the posting", () => {
    const { errors } = run(
      [
        AUTO,
        "",
        "2026-01-05 close Assets:Cash",
        "",
        "2026-01-07 close Assets:Cash",
        "",
        ...payLines("2026-01-10"),
      ],
      [
        close("2026-01-05"),
        close("2026-01-07"),
        open("2026-01-10", "Assets:Cash"),
        open("2026-01-10", "Income:Pay"),
        pay("2026-01-10"),
      ],
      [never(3), never(5)],
    );
    expect(located(errors)).toEqual([
      again(5),
      inactive(7, "2026-01-10", "2026-01-05"),
    ]);
  });

  // The engine reads the close after its open as the account's first.
  it("reports a close after the posting the engine opened it on", () => {
    const { errors } = run(
      [
        AUTO,
        "",
        "2026-01-05 close Assets:Cash",
        "",
        ...payLines("2026-01-10"),
        "",
        "2026-01-14 close Assets:Cash",
      ],
      [
        close("2026-01-05"),
        open("2026-01-10", "Assets:Cash"),
        open("2026-01-10", "Income:Pay"),
        pay("2026-01-10"),
        close("2026-01-14"),
      ],
      [never(3)],
    );
    expect(located(errors)).toEqual([
      again(9),
      inactive(5, "2026-01-10", "2026-01-05"),
    ]);
  });

  it("keeps the engine's own error, once, beside the one it missed", () => {
    const { errors } = run(
      [
        AUTO,
        "",
        '2026-01-02 note Assets:Cash "n"',
        "",
        "2026-01-05 close Assets:Cash",
        "",
        ...payLines("2026-01-10"),
        "",
        "2026-01-14 close Assets:Cash",
        "",
        "2026-01-20 close Assets:Cash",
      ],
      [
        {
          type: "note",
          date: "2026-01-02",
          account: "Assets:Cash",
          comment: "n",
        },
        close("2026-01-05"),
        open("2026-01-10", "Assets:Cash"),
        open("2026-01-10", "Income:Pay"),
        pay("2026-01-10"),
        close("2026-01-14"),
        close("2026-01-20"),
      ],
      [
        unknown("Assets:Cash", 3),
        never(5),
        {
          ...never(13),
          message: "Account Assets:Cash already closed",
          code: "E1003",
        },
      ],
    );
    expect(located(errors)).toEqual([
      again(13),
      again(11),
      inactive(7, "2026-01-10", "2026-01-05"),
    ]);
  });

  // Stock keeps the earliest close, wherever it is written.
  it("reports each close after the first by date, not as written", () => {
    const { errors } = run(
      [
        AUTO,
        "",
        "2026-01-14 close Assets:Cash",
        "",
        "2026-01-05 close Assets:Cash",
        "",
        "2026-01-09 close Assets:Cash",
      ],
      [close("2026-01-05"), close("2026-01-09"), close("2026-01-14")],
      [never(5), never(7), never(3)],
    );
    expect(located(errors)).toEqual([again(7), again(3)]);
  });

  // Stock sorts a day's closes by line, whichever file holds them.
  it("reports a close in an included file at its own line", () => {
    const files = {
      "main.bean": [
        AUTO,
        'include "closes.bean"',
        "",
        "",
        "2026-01-05 close Assets:Cash",
        "",
        "2026-01-14 close Assets:Cash",
      ].join("\n"),
      "closes.bean": ["", "2026-01-05 close Assets:Cash"].join("\n"),
    };
    const { errors } = openAutoAccounts(
      [close("2026-01-05"), close("2026-01-05"), close("2026-01-14")],
      [{ ...never(2), file: "closes.bean" }, never(5), never(7)],
      files,
      "main.bean",
    );
    expect(
      errors.map((error) => [error.file, error.line, error.message]),
    ).toEqual([
      ["main.bean", 5, "Account Assets:Cash already closed"],
      ["main.bean", 7, "Account Assets:Cash already closed"],
    ]);
  });

  it("leaves the engine's error where it opened the account before both closes", () => {
    const engine = [
      {
        ...never(9),
        message: "Account Assets:Cash already closed",
        code: "E1003",
      },
    ];
    const { errors } = run(
      [
        AUTO,
        "",
        ...payLines("2026-01-02"),
        "",
        "2026-01-05 close Assets:Cash",
        "",
        "2026-01-14 close Assets:Cash",
      ],
      [
        open("2026-01-02", "Assets:Cash"),
        open("2026-01-02", "Income:Pay"),
        pay("2026-01-02"),
        close("2026-01-05"),
        close("2026-01-14"),
      ],
      engine,
    );
    expect(errors).toEqual(engine);
  });

  // Declared before auto_accounts, close_tree drops every close of an
  // account the source does not open: stock reads no close at all.
  it("reports no close close_tree dropped", () => {
    const { errors } = run(
      [
        'plugin "beancount.plugins.close_tree"',
        AUTO,
        "",
        '2026-01-01 note Assets:Cash "n"',
        "",
        "2026-01-05 close Assets:Cash",
        "",
        "2026-01-14 close Assets:Cash",
      ],
      [
        {
          type: "note",
          date: "2026-01-01",
          account: "Assets:Cash",
          comment: "n",
        },
        close("2026-01-05"),
        close("2026-01-14"),
      ],
      [unknown("Assets:Cash", 4), never(6), never(8)],
    );
    expect(errors).toEqual([]);
  });
});

/**
 * w31-routine/325: stock books before any plugin runs, so its auto_accounts reads no
 * posting of a transaction it refuses before booking or fails to book. The
 * engine's opened each account such a transaction names, on its date.
 */
describe("withoutUnreadAutoOpens", () => {
  const SPLIT = [
    '2025-01-05 * "Split"',
    "  Expenses:Food  10.00 USD",
    "  Assets:Bank:Savings",
    "  Liabilities:Card",
  ];
  const refused = (date = "2025-01-05"): DirectiveJson => {
    const directive: DirectiveJson = {
      ...salary("Expenses:Food", date),
      narration: "Split",
      postings: [
        {
          account: "Expenses:Food",
          units: { number: "10.00", currency: "USD" },
        },
        { account: "Assets:Bank:Savings" },
        { account: "Liabilities:Card" },
      ],
    } as DirectiveJson;
    markUnbookedDirective(directive);
    return directive;
  };
  const close = (date: string, account: string): DirectiveJson => ({
    type: "close",
    date,
    account,
  });
  const keep = (lines: string[], directives: DirectiveJson[]) =>
    withoutUnreadAutoOpens(
      directives,
      { "main.bean": lines.join("\n") },
      "main.bean",
    );

  it("opens no account only it names, and one it names first on its first other use", () => {
    const later = salary("Expenses:Food", "2025-01-09");
    const kept = keep(
      [AUTO, ...SPLIT, '2025-01-09 * "Salary"', "  Expenses:Food  100.00 USD"],
      [
        open("2025-01-05", "Assets:Bank:Savings"),
        open("2025-01-05", "Expenses:Food"),
        open("2025-01-05", "Liabilities:Card"),
        refused(),
        open("2025-01-09", "Income:Salary"),
        later,
      ],
    );
    expect(kept.map((directive) => directive.type)).toEqual([
      "transaction",
      "open",
      "open",
      "transaction",
    ]);
    expect(opens(kept)).toEqual([
      ["2025-01-09", "Expenses:Food"],
      ["2025-01-09", "Income:Salary"],
    ]);
  });

  it("leaves one a note names first to openAutoAccounts, which opens it there", () => {
    const stream = [
      {
        type: "note",
        date: "2025-01-01",
        account: "Expenses:Food",
        comment: "hi",
      } as DirectiveJson,
      open("2025-01-05", "Expenses:Food"),
      refused(),
    ];
    expect(
      opens(
        keep([AUTO, '2025-01-01 note Expenses:Food "hi"', ...SPLIT], stream),
      ),
    ).toEqual([["2025-01-05", "Expenses:Food"]]);
  });

  it("drops the closes close_tree made of an account no longer opened", () => {
    const kept = keep(
      [
        AUTO,
        'plugin "beancount.plugins.close_tree"',
        '2025-01-01 * "Deposit"',
        "  Assets:Bank:Checking  10.00 USD",
        "  Expenses:Food",
        ...SPLIT,
        "2025-02-01 close Assets:Bank",
      ],
      [
        open("2025-01-01", "Assets:Bank:Checking"),
        open("2025-01-01", "Expenses:Food"),
        {
          ...salary("Assets:Bank:Checking", "2025-01-01"),
          narration: "Deposit",
          postings: [
            {
              account: "Assets:Bank:Checking",
              units: { number: "10.00", currency: "USD" },
            },
            {
              account: "Expenses:Food",
              units: { number: "-10.00", currency: "USD" },
            },
          ],
        } as DirectiveJson,
        open("2025-01-05", "Assets:Bank:Savings"),
        open("2025-01-05", "Liabilities:Card"),
        refused(),
        open("2025-02-01", "Assets:Bank"),
        close("2025-02-01", "Assets:Bank"),
        close("2025-02-01", "Assets:Bank:Savings"),
        close("2025-02-01", "Assets:Bank:Checking"),
      ],
    );
    expect(
      kept.flatMap((directive) =>
        directive.type === "close" ? [directive.account] : [],
      ),
    ).toEqual(["Assets:Bank", "Assets:Bank:Checking"]);
    expect(opens(kept).map(([, account]) => account)).toEqual([
      "Assets:Bank:Checking",
      "Expenses:Food",
      "Assets:Bank",
    ]);
  });

  // The engine keeps no posting of a transaction with a group it cannot
  // fill, but opened each account its text names.
  it("drops the open of an account whose posting the engine left out", () => {
    const empty = { ...refused(), postings: [] } as DirectiveJson;
    markUnbookedDirective(empty);
    expect(
      opens(
        keep(
          [AUTO, ...SPLIT],
          [open("2025-01-05", "Assets:Bank:Savings"), empty],
        ),
      ),
    ).toEqual([]);
  });

  it("keeps an open another plugin made, which no posting of its day names", () => {
    const stream = [
      open("2025-01-05", "Equity:Conversions:USD"),
      open("2025-01-05", "Liabilities:Card"),
      refused(),
    ];
    expect(opens(keep([AUTO, ...SPLIT], stream))).toEqual([
      ["2025-01-05", "Equity:Conversions:USD"],
    ]);
  });

  it("leaves the engine's opens without the plugin", () => {
    const stream = [open("2025-01-05", "Liabilities:Card"), refused()];
    expect(keep(SPLIT, stream)).toBe(stream);
  });

  // w31-routine/356: stock drops a blank posting whose transaction already balances
  // before its auto_accounts runs. The engine's opened the posting's account
  // on its date, as written.
  const COFFEE = [
    '2025-01-05 * "Coffee"',
    "  Expenses:Food  4.50 USD",
    "  Assets:Cash  -4.50 USD",
    "  Expenses:Tips",
  ];
  const paid = (
    date: string,
    narration: string,
    postings: Array<[string, string]>,
  ): DirectiveJson => ({
    type: "transaction",
    date,
    flag: "*",
    narration,
    tags: [],
    links: [],
    postings: postings.map(([account, number]) => ({
      account,
      units: { number, currency: "USD" },
    })),
  });
  const coffee = () =>
    paid("2025-01-05", "Coffee", [
      ["Expenses:Food", "4.50"],
      ["Assets:Cash", "-4.50"],
    ]);
  const coffeeOpens = [
    open("2025-01-05", "Assets:Cash"),
    open("2025-01-05", "Expenses:Food"),
    open("2025-01-05", "Expenses:Tips"),
  ];

  it("opens no account only a blank posting stock drops names", () => {
    expect(opens(keep([AUTO, ...COFFEE], [...coffeeOpens, coffee()]))).toEqual([
      ["2025-01-05", "Assets:Cash"],
      ["2025-01-05", "Expenses:Food"],
    ]);
  });

  it("opens one on the first posting to it stock keeps", () => {
    const tip = paid("2025-01-09", "Tip", [
      ["Expenses:Tips", "1.00"],
      ["Assets:Cash", "-1.00"],
    ]);
    const kept = keep(
      [
        AUTO,
        ...COFFEE,
        "",
        '2025-01-09 * "Tip"',
        "  Expenses:Tips  1.00 USD",
        "  Assets:Cash",
      ],
      [...coffeeOpens, coffee(), tip],
    );
    expect(kept.map((directive) => directive.type)).toEqual([
      "open",
      "open",
      "transaction",
      "open",
      "transaction",
    ]);
    expect(opens(kept)).toEqual([
      ["2025-01-05", "Assets:Cash"],
      ["2025-01-05", "Expenses:Food"],
      ["2025-01-09", "Expenses:Tips"],
    ]);
  });

  it("keeps the open of a blank posting stock fills", () => {
    const filled = paid("2025-01-05", "Coffee", [
      ["Expenses:Food", "4.50"],
      ["Expenses:Tips", "-4.50"],
    ]);
    const stream = [
      open("2025-01-05", "Expenses:Food"),
      open("2025-01-05", "Expenses:Tips"),
      filled,
    ];
    expect(
      keep(
        [
          AUTO,
          '2025-01-05 * "Coffee"',
          "  Expenses:Food  4.50 USD",
          "  Expenses:Tips",
        ],
        stream,
      ),
    ).toBe(stream);
  });
});

/**
 * w31-routine/342: `option "documents"` discovery reports a statement of an account
 * never opened, or opened after it, on the option's line. Stock's
 * auto_accounts runs after discovery and opens the account on its first
 * use, the statement included, so bean-check 3.2.3 reads either clean.
 */
describe("openAutoAccounts after option documents discovery", () => {
  const path = "docs/Liabilities/Card/2026-02-01.statement.pdf";
  const statement: DirectiveJson = {
    type: "document",
    date: "2026-02-01",
    account: "Liabilities:Card",
    path,
  };
  const discovered = (state: "unknown" | "inactive"): BeancountError => ({
    ...engineError(
      `Invalid reference to ${state} account 'Liabilities:Card' (document "${path}")`,
      1,
    ),
    phase: "plugin",
  });
  const charge: DirectiveJson = {
    type: "transaction",
    date: "2026-03-01",
    flag: "*",
    narration: "Charge",
    tags: [],
    links: [],
    postings: [
      { account: "Liabilities:Card", units: { number: "-1", currency: "USD" } },
      { account: "Assets:Cash", units: { number: "1", currency: "USD" } },
    ],
  };
  const chargeLines = [
    '2026-03-01 * "Charge"',
    "  Liabilities:Card  -1 USD",
    "  Assets:Cash",
  ];

  it("opens an account only a note names on its first use, and drops both errors", () => {
    const { directives, errors } = run(
      [
        'option "documents" "docs"',
        AUTO,
        "2026-01-01 open Assets:Cash",
        '2026-01-01 note Liabilities:Card "card statement arrived"',
      ],
      [
        open("2026-01-01", "Assets:Cash"),
        {
          type: "note",
          date: "2026-01-01",
          account: "Liabilities:Card",
          comment: "card statement arrived",
        },
        statement,
      ],
      [unknown("Liabilities:Card", 4), discovered("unknown")],
    );
    expect(errors).toEqual([]);
    // Leading its day, as stock's plugin adds it.
    expect(opens(directives)).toEqual([
      ["2026-01-01", "Liabilities:Card"],
      ["2026-01-01", "Assets:Cash"],
    ]);
  });

  it("opens one first charged after the statement on the statement", () => {
    const { directives, errors } = run(
      [
        'option "documents" "docs"',
        AUTO,
        "2026-01-01 open Assets:Cash",
        ...chargeLines,
      ],
      [
        open("2026-01-01", "Assets:Cash"),
        statement,
        open("2026-03-01", "Liabilities:Card"),
        charge,
      ],
      [discovered("inactive")],
    );
    expect(errors).toEqual([]);
    expect(directives.map((entry) => entry.type)).toEqual([
      "open",
      "open",
      "document",
      "transaction",
    ]);
    expect(opens(directives)).toEqual([
      ["2026-01-01", "Assets:Cash"],
      ["2026-02-01", "Liabilities:Card"],
    ]);
  });

  it("keeps a written open after the statement, and its error", () => {
    const stream = [
      open("2026-01-01", "Assets:Cash"),
      statement,
      open("2026-03-01", "Liabilities:Card"),
    ];
    const misdated = discovered("inactive");
    expect(
      run(
        [
          'option "documents" "docs"',
          AUTO,
          "2026-01-01 open Assets:Cash",
          "2026-03-01 open Liabilities:Card",
        ],
        stream,
        [misdated],
      ),
    ).toEqual({ directives: stream, errors: [misdated] });
  });
});
