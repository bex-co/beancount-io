import type { BeancountError, DirectiveJson } from "@rustledger/wasm";
import { openAutoAccounts } from "../auto-accounts";

/**
 * w31/309: Beancount's auto_accounts opens an account on the first directive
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

  // w31/310: declared before auto_accounts, close_tree drops the close of a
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

// w31/311: declared after auto_accounts, Beancount's close_tree sees every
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
      // Each open auto_accounts makes leads its day (w31/309).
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
