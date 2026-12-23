import type { BeancountError, DirectiveJson } from "@rustledger/wasm";
import { withoutDroppedCloseDrains } from "../check-drained";
import { checkRuns, drainsOfDroppedCloses } from "../check-runs";
import { reconcileLeafOnlyErrors } from "../leafonly";
import { duplicateEntryErrors } from "../noduplicates";
import { reconcileNounusedErrors } from "../nounused";
import { reconcileOneCommodityErrors } from "../one-commodity";
import { markUnbookedDirective } from "../plugins/provenance";

/**
 * w31-routine/205: stock runs its plugins in the order declared, each over the
 * entries the ones before it left, so a check declared before and after
 * `close_tree` or `check_drained` reads their entries only in its later run.
 * The engine runs them all first, so both runs read the same stream. The
 * streams are scripted as the engine returns them, generated entries
 * included (WASM-free); the expected errors are bean-check 3.2.3's on the
 * same text.
 */
const plugins = (...names: string[]) =>
  names.map((name) => `plugin "beancount.plugins.${name}"`);
const open = (account: string, currencies: string[] = []): DirectiveJson => ({
  type: "open",
  date: "2026-11-01",
  account,
  currencies,
});
const close = (account: string): DirectiveJson => ({
  type: "close",
  date: "2026-11-30",
  account,
});
/** A zero balance the day after the close: written, or check_drained's. */
const drained = (account: string, currency: string): DirectiveJson => ({
  type: "balance",
  date: "2026-12-01",
  account,
  amount: { number: "0", currency },
});
const transaction = (
  date: string,
  narration: string,
  postings: [string, string, string][],
): DirectiveJson => ({
  type: "transaction",
  date,
  flag: "*",
  narration,
  tags: [],
  links: [],
  postings: postings.map(([account, number, currency]) => ({
    account,
    units: { number, currency },
  })),
});
const shown = (errors: BeancountError[]) =>
  errors.map((error) => [error.line, error.message]);
const files = (lines: string[]) => ({ "main.bean": lines.join("\n") });

/** A deposit and its withdrawal through `account`, eight lines of text. */
const roundTrip = (account: string) => ({
  text: [
    '2026-11-02 * "deposit"',
    `  ${account}  5 USD`,
    "  Equity:Opening  -5 USD",
    "",
    '2026-11-03 * "withdraw"',
    `  ${account}  -5 USD`,
    "  Equity:Opening  5 USD",
    "",
  ],
  stream: [
    transaction("2026-11-02", "deposit", [
      [account, "5", "USD"],
      ["Equity:Opening", "-5", "USD"],
    ]),
    transaction("2026-11-03", "withdraw", [
      [account, "-5", "USD"],
      ["Equity:Opening", "5", "USD"],
    ]),
  ],
});

describe("nounused before and after close_tree", () => {
  const trip = roundTrip("Assets:Broker");
  const source = (order: string[]) =>
    files([
      ...plugins(...order),
      "",
      "2026-11-01 open Assets:Broker",
      "2026-11-01 open Assets:Broker:Idle",
      "2026-11-01 open Equity:Opening",
      "",
      ...trip.text,
      "2026-11-30 close Assets:Broker",
    ]);
  // The stream holds close_tree's close of the idle child.
  const stream = [
    open("Assets:Broker"),
    open("Assets:Broker:Idle"),
    open("Equity:Opening"),
    ...trip.stream,
    close("Assets:Broker"),
    close("Assets:Broker:Idle"),
  ];
  const check = (order: string[]) =>
    shown(reconcileNounusedErrors([], stream, source(order), "main.bean"));

  it("reports the idle child in the run before close_tree only", () => {
    expect(check(["nounused", "close_tree", "nounused"])).toEqual([
      [6, "Unused account 'Assets:Broker:Idle'"],
    ]);
  });

  it("is unchanged for a check declared once, on either side", () => {
    expect(check(["nounused", "close_tree"])).toEqual([
      [5, "Unused account 'Assets:Broker:Idle'"],
    ]);
    expect(check(["close_tree", "nounused"])).toEqual([]);
  });
});

describe("leafonly before and after close_tree", () => {
  const trip = roundTrip("Assets:Broker:Sub:Lot");
  const source = (order: string[]) =>
    files([
      ...plugins(...order),
      "",
      "2026-11-01 open Assets:Broker:Sub",
      "2026-11-01 open Assets:Broker:Sub:Lot",
      "2026-11-01 open Equity:Opening",
      "",
      ...trip.text,
      "2026-11-30 close Assets:Broker",
    ]);
  // The engine keeps the close of the parent nobody opened, which
  // close_tree drops, and adds the closes of its children.
  const stream = [
    open("Assets:Broker:Sub"),
    open("Assets:Broker:Sub:Lot"),
    open("Equity:Opening"),
    ...trip.stream,
    close("Assets:Broker"),
    close("Assets:Broker:Sub:Lot"),
    close("Assets:Broker:Sub"),
  ];
  const check = (order: string[]) =>
    shown(reconcileLeafOnlyErrors([], stream, source(order), "main.bean"));

  it("reads the dropped close before close_tree and the added one after", () => {
    expect(check(["leafonly", "close_tree", "leafonly"])).toEqual([
      [null, "Non-leaf account 'Assets:Broker' has postings on it"],
      [5, "Non-leaf account 'Assets:Broker:Sub' has postings on it"],
    ]);
  });

  it("reads each side's stream for a check declared once", () => {
    expect(check(["leafonly", "close_tree"])).toEqual([
      [null, "Non-leaf account 'Assets:Broker' has postings on it"],
    ]);
    expect(check(["close_tree", "leafonly"])).toEqual([
      [4, "Non-leaf account 'Assets:Broker:Sub' has postings on it"],
    ]);
  });
});

describe("onecommodity before and after check_drained", () => {
  const body = [
    "2026-11-01 open Assets:Cash",
    "2026-11-01 open Equity:Opening",
    "",
    '2026-11-02 * "eur"',
    "  Assets:Cash  1 EUR",
    "  Equity:Opening  -1 EUR",
    "",
    '2026-11-03 * "usd"',
    "  Assets:Cash  1 USD",
    "  Equity:Opening  -1 USD",
    "",
    '2026-11-04 * "back"',
    "  Assets:Cash  -1 EUR",
    "  Assets:Cash  -1 USD",
    "  Equity:Opening  1 EUR",
    "  Equity:Opening  1 USD",
    "",
    "2026-11-30 close Assets:Cash",
  ];
  // The stream holds check_drained's zero balances, the day after the close.
  const stream = [
    open("Assets:Cash"),
    open("Equity:Opening"),
    transaction("2026-11-02", "eur", [
      ["Assets:Cash", "1", "EUR"],
      ["Equity:Opening", "-1", "EUR"],
    ]),
    transaction("2026-11-03", "usd", [
      ["Assets:Cash", "1", "USD"],
      ["Equity:Opening", "-1", "USD"],
    ]),
    transaction("2026-11-04", "back", [
      ["Assets:Cash", "-1", "EUR"],
      ["Assets:Cash", "-1", "USD"],
      ["Equity:Opening", "1", "EUR"],
      ["Equity:Opening", "1", "USD"],
    ]),
    close("Assets:Cash"),
    drained("Assets:Cash", "EUR"),
    drained("Assets:Cash", "USD"),
  ];
  const MIXED = "More than one currency in account";
  const check = (head: string[]) =>
    shown(
      reconcileOneCommodityErrors(
        [],
        stream,
        files([...head, "", ...body]),
        "main.bean",
      ),
    ).map(([line, message]) => [line, String(message).replace(/: \S+$/u, "")]);

  it("places the later run's error on the close, where its balance sorts", () => {
    expect(
      check(plugins("onecommodity", "check_drained", "onecommodity")),
    ).toEqual([
      [16, `${MIXED} 'Assets:Cash'`],
      [16, `${MIXED} 'Equity:Opening'`],
      [22, `${MIXED} 'Assets:Cash'`],
      [16, `${MIXED} 'Equity:Opening'`],
    ]);
  });

  it("reads none of them inside pedantic, which drains last", () => {
    expect(check(plugins("pedantic"))).toEqual([
      [14, `${MIXED} 'Assets:Cash'`],
      [14, `${MIXED} 'Equity:Opening'`],
    ]);
  });

  it("counts a currency only the open names once drained", () => {
    const usd = [
      "2026-11-01 open Assets:Cash USD",
      "2026-11-01 open Equity:Opening",
      "",
      '2026-11-02 * "eur"',
      "  Assets:Cash  1 EUR",
      "  Equity:Opening  -1 EUR",
      "",
      '2026-11-03 * "back"',
      "  Assets:Cash  -1 EUR",
      "  Equity:Opening  1 EUR",
      "",
      "2026-11-30 close Assets:Cash",
    ];
    const run = (order: string[]) =>
      shown(
        reconcileOneCommodityErrors(
          [],
          [
            open("Assets:Cash", ["USD"]),
            open("Equity:Opening"),
            transaction("2026-11-02", "eur", [
              ["Assets:Cash", "1", "EUR"],
              ["Equity:Opening", "-1", "EUR"],
            ]),
            transaction("2026-11-03", "back", [
              ["Assets:Cash", "-1", "EUR"],
              ["Equity:Opening", "1", "EUR"],
            ]),
            close("Assets:Cash"),
            drained("Assets:Cash", "USD"),
            drained("Assets:Cash", "EUR"),
          ],
          files([...plugins(...order), "", ...usd]),
          "main.bean",
        ),
      ).map(([line, message]) => [
        line,
        String(message).replace(/: \S+$/u, ""),
      ]);
    expect(run(["onecommodity", "check_drained"])).toEqual([]);
    expect(run(["check_drained", "onecommodity"])).toEqual([
      [15, `${MIXED} 'Assets:Cash'`],
    ]);
  });
});

describe("noduplicates before and after check_drained", () => {
  const trip = roundTrip("Assets:Cash");
  const source = (order: string[], written: string) =>
    files([
      ...plugins(...order),
      "",
      "2026-11-01 open Assets:Cash",
      "2026-11-01 open Equity:Opening",
      "",
      ...trip.text,
      "2026-11-30 close Assets:Cash",
      `2026-12-01 balance Assets:Cash  0 ${written}`,
    ]);
  const stream = (...balances: DirectiveJson[]) => [
    open("Assets:Cash"),
    open("Equity:Opening"),
    ...trip.stream,
    close("Assets:Cash"),
    ...balances,
  ];

  it("repeats a written zero balance in the run after check_drained", () => {
    const errors = duplicateEntryErrors(
      source(["noduplicates", "check_drained", "noduplicates"], "USD"),
      "main.bean",
      stream(drained("Assets:Cash", "USD"), drained("Assets:Cash", "USD")),
    );
    expect(shown(errors)).toEqual([
      [17, "Duplicate entry: Balance: 2026-12-01 balance Assets:Cash 0 USD"],
    ]);
  });

  // The engine also drains a currency only a balance names; stock does not.
  it("makes check_drained's balances as stock does, not as the engine does", () => {
    expect(
      duplicateEntryErrors(
        source(["check_drained", "noduplicates"], "EUR"),
        "main.bean",
        stream(
          drained("Assets:Cash", "EUR"),
          drained("Assets:Cash", "EUR"),
          drained("Assets:Cash", "USD"),
        ),
      ),
    ).toEqual([]);
  });
});

describe("checkRuns", () => {
  const source = (...order: string[]) =>
    files([
      ...plugins(...order),
      "2026-11-01 open Assets:Cash",
      "2026-11-01 open Equity:Opening",
      "2026-11-30 close Assets:Cash",
    ]);
  const deposit = transaction("2026-11-02", "deposit", [
    ["Assets:Cash", "5", "USD"],
    ["Equity:Opening", "-5", "USD"],
  ]);
  const stream = [
    open("Assets:Cash"),
    open("Equity:Opening"),
    deposit,
    close("Assets:Cash"),
    drained("Assets:Cash", "USD"),
  ];
  const balances = (entries: readonly DirectiveJson[]) =>
    entries.flatMap((entry) =>
      entry.type === "balance"
        ? [`${entry.account} ${entry.amount.currency}`]
        : [],
    );

  it("hands every run the stream as it is without either plugin", () => {
    const runs = checkRuns(
      "nounused",
      stream,
      source("nounused", "nounused"),
      "main.bean",
    );
    expect(runs.map((run) => run.entries)).toEqual([stream, stream]);
  });

  it("drains once per check_drained run before the check", () => {
    const runs = checkRuns(
      "noduplicates",
      stream,
      source("check_drained", "pedantic"),
      "main.bean",
    );
    // pedantic's own check_drained comes after its noduplicates.
    expect(runs.map((run) => balances(run.entries))).toEqual([
      ["Assets:Cash USD"],
    ]);
    expect(
      checkRuns(
        "nounused",
        stream,
        source("check_drained", "check_drained", "nounused"),
        "main.bean",
      ).map((run) => balances(run.entries)),
    ).toEqual([["Assets:Cash USD", "Assets:Cash USD"]]);
  });

  it("drains no currency of a transaction the ledger refused", () => {
    const refused = transaction("2026-11-03", "refused", [
      ["Assets:Cash", "1", "EUR"],
      ["Equity:Opening", "-1", "EUR"],
    ]);
    markUnbookedDirective(refused);
    const runs = checkRuns(
      "nounused",
      [...stream.slice(0, 3), refused, ...stream.slice(3)],
      source("check_drained", "nounused"),
      "main.bean",
    );
    expect(runs.map((run) => balances(run.entries))).toEqual([
      ["Assets:Cash USD"],
    ]);
  });
});

// w6/m14: since 0.25 the engine's stream holds none of the closes close_tree
// drops; stock's runs before it read every one of them.
describe("a parent nobody opens, closed twice", () => {
  const trip = roundTrip("Assets:Broker");
  const source = files([
    ...plugins("check_drained", "noduplicates", "close_tree", "noduplicates"),
    "",
    "2026-11-01 open Assets:Broker:Sub",
    "2026-11-01 open Equity:Opening",
    "",
    ...trip.text,
    "2026-11-30 close Assets:Broker",
    "2026-12-05 close Assets:Broker",
    "2026-12-06 balance Assets:Broker  0 USD",
  ]);
  const zero = { ...drained("Assets:Broker", "USD"), date: "2026-12-06" };
  const stream = [
    open("Assets:Broker:Sub"),
    open("Equity:Opening"),
    ...trip.stream,
    close("Assets:Broker:Sub"),
    drained("Assets:Broker", "USD"),
    zero,
    zero,
  ];

  it("reads both closes before close_tree, and drains after each", () => {
    const [before, after] = checkRuns(
      "noduplicates",
      stream,
      source,
      "main.bean",
    );
    const closes = (entries: readonly DirectiveJson[]) =>
      entries.flatMap((entry) =>
        entry.type === "close" ? [`${entry.date} ${entry.account}`] : [],
      );
    expect(closes(before!.entries)).toEqual([
      "2026-11-30 Assets:Broker",
      "2026-12-05 Assets:Broker",
    ]);
    expect(closes(after!.entries)).toEqual(["2026-11-30 Assets:Broker:Sub"]);
    expect(
      [...before!.drained].map(([{ date }, at]) => [date, at?.line]),
    ).toEqual([
      ["2026-12-01", 17],
      ["2026-12-06", 18],
    ]);
  });

  it("reports a written zero balance that repeats the second one", () => {
    const repeated = [
      19,
      "Duplicate entry: Balance: 2026-12-06 balance Assets:Broker 0 USD",
    ];
    expect(shown(duplicateEntryErrors(source, "main.bean", stream))).toEqual([
      repeated,
      repeated,
    ]);
  });
});

// w31-routine/311: stock's close_tree drops the close of a parent it does not see
// opened before its check_drained runs, so declared after close_tree, that
// plugin drains nothing there. The engine's drains it whatever the order.
// The expected streams and errors are bean-check 3.2.3's on the same text.
describe("drainsOfDroppedCloses", () => {
  /** A deposit into the parent nothing opens, auto_accounts' to open. */
  const source = (...order: string[]) =>
    files([
      ...plugins(...order),
      "2026-11-01 open Assets:Bank:Checking",
      "2026-11-01 open Equity:Opening",
      '2026-11-02 * "deposit"',
      "  Assets:Bank  5 USD",
      "  Equity:Opening",
      "2026-11-30 close Assets:Bank",
    ]);
  const deposit = transaction("2026-11-02", "deposit", [
    ["Assets:Bank", "5", "USD"],
    ["Equity:Opening", "-5", "USD"],
  ]);
  /** The engine's stream: its check_drained drains the parent once a run. */
  const stream = (runs = 1) => [
    open("Assets:Bank:Checking"),
    open("Equity:Opening"),
    deposit,
    close("Assets:Bank"),
    close("Assets:Bank:Checking"),
    ...Array.from({ length: runs }, () => drained("Assets:Bank", "USD")),
  ];
  const extra = (directives: DirectiveJson[], ...order: string[]) =>
    [...drainsOfDroppedCloses(directives, source(...order), "main.bean")].map(
      (balance) => directives.indexOf(balance),
    );

  it("finds the parent's balance when check_drained runs after close_tree", () => {
    expect(
      extra(stream(), "close_tree", "auto_accounts", "check_drained"),
    ).toEqual([5]);
    expect(
      extra(stream(), "close_tree", "check_drained", "auto_accounts"),
    ).toEqual([5]);
    // pedantic drains too.
    expect(extra(stream(), "close_tree", "auto_accounts", "pedantic")).toEqual([
      5,
    ]);
  });

  it("keeps the balance a run before close_tree makes", () => {
    expect(
      extra(stream(), "check_drained", "close_tree", "auto_accounts"),
    ).toEqual([]);
    // Declared on both sides: the earlier run's balance alone.
    expect(
      extra(
        stream(2),
        "check_drained",
        "close_tree",
        "auto_accounts",
        "check_drained",
      ),
    ).toEqual([6]);
  });

  it("finds none where close_tree keeps every close", () => {
    // auto_accounts first opens the parent on its first use.
    expect(
      extra(stream(), "auto_accounts", "close_tree", "check_drained"),
    ).toEqual([]);
    expect(extra(stream(), "auto", "close_tree", "check_drained")).toEqual([]);
    // No close_tree: the written close stands.
    expect(extra(stream(), "auto_accounts", "check_drained")).toEqual([]);
    // No check_drained: the engine made no balance.
    expect(extra(stream(0), "close_tree", "auto_accounts")).toEqual([]);
  });

  it("finds the balance of a child's close close_tree never makes", () => {
    // The engine's close_tree closed a child no `open` names; stock's does
    // not see it opened, so neither closes nor drains it.
    const child = (...order: string[]) =>
      files([
        ...plugins(...order),
        "2026-11-01 open Assets:Bank",
        "2026-11-01 open Equity:Opening",
        '2026-11-02 * "deposit"',
        "  Assets:Bank:Savings  5 USD",
        "  Equity:Opening",
        "2026-11-30 close Assets:Bank",
      ]);
    const directives = [
      open("Assets:Bank"),
      open("Equity:Opening"),
      transaction("2026-11-02", "deposit", [
        ["Assets:Bank:Savings", "5", "USD"],
        ["Equity:Opening", "-5", "USD"],
      ]),
      close("Assets:Bank"),
      close("Assets:Bank:Savings"),
      drained("Assets:Bank:Savings", "USD"),
    ];
    expect([
      ...drainsOfDroppedCloses(
        directives,
        child("close_tree", "check_drained"),
        "main.bean",
      ),
    ]).toEqual([directives[5]]);
    // A check after close_tree reads no such close, nor a balance on it.
    const [run] = checkRuns(
      "nounused",
      directives,
      child("close_tree", "check_drained", "nounused"),
      "main.bean",
    );
    expect(
      run!.entries.flatMap((entry) =>
        entry.type === "close" || entry.type === "balance"
          ? [`${entry.type} ${entry.account}`]
          : [],
      ),
    ).toEqual(["close Assets:Bank"]);
  });

  it("leaves the stream and errors without them, and the engine's failure of each", () => {
    const directives = stream(2);
    const failed = (account: string, line: number | null = null) => ({
      message: `Balance failed for ${account}: expected 0 USD, got 5 USD`,
      code: "E2001",
      phase: "validate",
      hint: null,
      file: line === null ? null : "main.bean",
      line,
      column: line === null ? null : 1,
      end_line: null,
      end_column: null,
      severity: "error" as const,
    });
    const written = failed("Assets:Bank", 9);
    const other = failed("Assets:Cash");
    const result = withoutDroppedCloseDrains(
      directives,
      [failed("Assets:Bank"), written, other, failed("Assets:Bank")],
      new Set([directives[6]!]),
    );
    expect(result.directives).toEqual(directives.slice(0, 6));
    // One failure per balance taken out; a written balance's stays.
    expect(result.errors).toEqual([written, other, failed("Assets:Bank")]);
  });
});
