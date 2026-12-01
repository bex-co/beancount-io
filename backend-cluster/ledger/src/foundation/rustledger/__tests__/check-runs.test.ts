import type { BeancountError, DirectiveJson } from "@rustledger/wasm";
import { checkRuns } from "../check-runs";
import { reconcileLeafOnlyErrors } from "../leafonly";
import { duplicateEntryErrors } from "../noduplicates";
import { reconcileNounusedErrors } from "../nounused";
import { reconcileOneCommodityErrors } from "../one-commodity";
import { markUnbookedDirective } from "../plugins/provenance";

/**
 * w31/205: stock runs its plugins in the order declared, each over the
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
