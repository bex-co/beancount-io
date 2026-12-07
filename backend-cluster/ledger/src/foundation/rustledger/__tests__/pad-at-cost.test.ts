import type { BeancountError, DirectiveJson } from "@rustledger/wasm";
import { padAtCostErrors } from "../pad-at-cost";
import { markUnbookedDirective } from "../plugins/provenance";

/**
 * w31-routine/194: Beancount's pad plugin reports "Attempt to pad an entry with cost
 * for balance: <inventory>" on the balance it fills, once per position in
 * that currency held at cost; rustledger 0.24.0 pads silently. Each expected
 * message below is stock `bean-check` 3.2.3's on the same text.
 */
const SOURCE = `2026-01-01 open Assets:Cash
2026-01-01 open Income:Gains
2026-01-01 open Equity:Opening
2026-01-01 open Assets:Broker
2026-02-01 * "b1"
  Assets:Broker  5 QAV {10 USD}
  Assets:Cash  -50 USD
2026-02-02 * "b2"
  Assets:Broker  5 QAV {20 USD}
  Assets:Cash  -100 USD
2026-02-03 balance Assets:Broker  10 QAV
2026-02-03 pad Assets:Broker Equity:Opening
2026-02-05 balance Assets:Broker  12 QAV
`;

type Balance = Extract<DirectiveJson, { type: "balance" }>;

const buy = (
  date: string,
  account: string,
  units: string,
  cost: string,
  extra: { label?: string; total?: string; narration?: string } = {},
): DirectiveJson => ({
  type: "transaction",
  date,
  flag: "*",
  narration: extra.narration ?? `buy ${date}`,
  tags: [],
  links: [],
  postings: [
    {
      account,
      units: { number: units, currency: "QAV" },
      cost: {
        number:
          extra.total === undefined
            ? { kind: "per_unit", value: cost }
            : {
                kind: "per_unit_from_total",
                per_unit: cost,
                total: extra.total,
              },
        currency: "USD",
        date,
        ...(extra.label === undefined ? {} : { label: extra.label }),
      },
    },
    { account: "Assets:Cash", units: { number: "-50", currency: "USD" } },
  ],
});
const balance = (date: string, number: string, currency = "QAV"): Balance => ({
  type: "balance",
  date,
  account: "Assets:Broker",
  amount: { number, currency },
});
const pad = (date: string): DirectiveJson => ({
  type: "pad",
  date,
  account: "Assets:Broker",
  source_account: "Equity:Opening",
});
const padding = (date: string, number: string, currency = "QAV") =>
  ({
    type: "transaction",
    date,
    flag: "P",
    narration: "(Padding)",
    tags: [],
    links: [],
    postings: [
      { account: "Assets:Broker", units: { number, currency } },
      {
        account: "Equity:Opening",
        units: { number: `-${number}`, currency },
      },
    ],
  }) as DirectiveJson;

const b1 = buy("2026-02-01", "Assets:Broker", "5", "10");
const b2 = buy("2026-02-02", "Assets:Broker", "5", "20");
const twelve = balance("2026-02-05", "12");
const TWO_LOTS =
  "Attempt to pad an entry with cost for balance: (5 QAV {10 USD, 2026-02-01}, 5 QAV {20 USD, 2026-02-02})";

const found = (errors: BeancountError[]) =>
  errors.map((error) => [error.file, error.line, error.message]);

describe("padAtCostErrors", () => {
  it("reports each lot of the padded currency on the balance, in stock's words", () => {
    const filled = padding("2026-02-03", "2");
    const errors = padAtCostErrors(
      [b1, b2, balance("2026-02-03", "10"), pad("2026-02-03"), twelve],
      new Map([[filled, twelve]]),
      [],
      { "main.bean": SOURCE },
      "main.bean",
    );
    expect(errors).toEqual([
      {
        message: TWO_LOTS,
        code: "PAD_AT_COST",
        phase: "validate",
        hint: null,
        file: "main.bean",
        line: 13,
        column: 1,
        end_line: null,
        end_column: null,
        severity: "error",
      },
      expect.objectContaining({ message: TWO_LOTS, line: 13 }),
    ]);
  });

  it("is clean when the padded currency holds no lot at cost", () => {
    const usd = balance("2026-02-05", "12", "USD");
    expect(
      padAtCostErrors(
        [b1, b2, pad("2026-02-03"), usd],
        new Map([[padding("2026-02-03", "12", "USD"), usd]]),
        [],
        { "main.bean": SOURCE.replace("12 QAV", "12 USD") },
        "main.bean",
      ),
    ).toEqual([]);
    expect(
      padAtCostErrors([b1, b2], new Map(), [], { "main.bean": SOURCE }, "x"),
    ).toEqual([]);
  });

  it("counts a child account's lots and the account's earlier padding", () => {
    const source = `2026-01-01 open Assets:Broker
2026-01-02 pad Assets:Broker Equity:Opening
2026-01-03 balance Assets:Broker  5 QAV
2026-02-03 pad Assets:Broker Equity:Opening
2026-02-05 balance Assets:Broker  12 QAV
`;
    const first = balance("2026-01-03", "5");
    const earlier = padding("2026-01-02", "5");
    const later = padding("2026-02-03", "2");
    const errors = padAtCostErrors(
      [
        pad("2026-01-02"),
        first,
        buy("2026-02-01", "Assets:Broker:Sub", "5", "10"),
        pad("2026-02-03"),
        twelve,
      ],
      new Map([
        [earlier, first],
        [later, twelve],
      ]),
      [],
      { "main.bean": source },
      "main.bean",
    );
    expect(found(errors)).toEqual([
      [
        "main.bean",
        5,
        "Attempt to pad an entry with cost for balance: (5 QAV, 5 QAV {10 USD, 2026-02-01})",
      ],
    ]);
  });

  it("prints a total cost's per-unit figure to 28 digits and merges equal costs", () => {
    // The engine's per-unit figure carries a 29th digit.
    const total = buy(
      "2026-02-01",
      "Assets:Broker",
      "3",
      "33.333333333333333333333333333",
      { total: "100" },
    );
    const errors = padAtCostErrors(
      [
        total,
        buy("2026-02-02", "Assets:Broker", "1.00", "10.00", { label: "a" }),
        buy("2026-02-02", "Assets:Broker", "2", "10", { label: "a" }),
        pad("2026-02-03"),
        twelve,
      ],
      new Map([[padding("2026-02-03", "6.00"), twelve]]),
      [],
      { "main.bean": SOURCE },
      "main.bean",
    );
    expect(found(errors)).toEqual(
      Array(2).fill([
        "main.bean",
        13,
        'Attempt to pad an entry with cost for balance: (3.00 QAV {10 USD, 2026-02-02, "a"}, 3 QAV {33.33333333333333333333333333 USD, 2026-02-01})',
      ]),
    );
  });

  it("leaves out a transaction that failed to book, as stock drops it", () => {
    const refused = buy("2026-02-02", "Assets:Broker", "5", "20");
    markUnbookedDirective(refused);
    const named = buy("2026-02-02", "Assets:Broker", "5", "20", {
      narration: "named",
    });
    const book: BeancountError = {
      message:
        'Ambiguous lot match for QAV: 2 lots match in Assets:Broker (2026-02-02, "named")',
      code: "BOOK",
      phase: "book",
      hint: null,
      file: null,
      line: null,
      column: null,
      end_line: null,
      end_column: null,
      severity: "error",
    };
    const errors = padAtCostErrors(
      [b1, refused, named, pad("2026-02-03"), twelve],
      new Map([[padding("2026-02-03", "7"), twelve]]),
      [book],
      { "main.bean": SOURCE },
      "main.bean",
    );
    expect(found(errors)).toEqual([
      [
        "main.bean",
        13,
        "Attempt to pad an entry with cost for balance: (5 QAV {10 USD, 2026-02-01})",
      ],
    ]);
  });

  it("reports on the day's first balance by line, then load order", () => {
    const files = {
      "main.bean": `include "inc.bean"
2026-02-05 balance Assets:Broker  12 QAV
`,
      "inc.bean": "2026-02-05 balance Assets:Broker  12 QAV\n",
    };
    const errors = padAtCostErrors(
      [b1, pad("2026-02-03"), twelve, balance("2026-02-05", "12")],
      new Map([[padding("2026-02-03", "7"), twelve]]),
      [],
      files,
      "main.bean",
    );
    expect(found(errors)).toEqual([
      [
        "inc.bean",
        1,
        "Attempt to pad an entry with cost for balance: (5 QAV {10 USD, 2026-02-01})",
      ],
    ]);
  });

  it("leaves a balance no file holds (a plugin's) unreported", () => {
    expect(
      padAtCostErrors(
        [b1, pad("2026-02-03"), twelve],
        new Map([[padding("2026-02-03", "7"), twelve]]),
        [],
        { "main.bean": "2026-02-03 pad Assets:Broker Equity:Opening\n" },
        "main.bean",
      ),
    ).toEqual([]);
  });
});
