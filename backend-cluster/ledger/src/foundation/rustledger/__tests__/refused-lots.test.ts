import type { BeancountError, DirectiveJson } from "@rustledger/wasm";
import {
  bookedWithoutRefusedLots,
  mayMoveRefusedLots,
  rebookWithoutRefused,
  refusedLotsMove,
} from "../refused-lots";

/**
 * w31-routine/200: the ledger refuses an AVERAGE sale (w31-routine/183) or a cost whose
 * currency stock cannot categorize (w31-routine/198) after the engine has booked it.
 * A later sale from the same account then booked against the lots the refused
 * transaction moved. These pin when the ledger is booked again without them,
 * and how the second booking is merged.
 */

const SOURCE = [
  '2026-01-01 open Assets:Avg "AVERAGE"',
  '2026-01-01 open Assets:Fifo "FIFO"',
  "2026-01-01 open Assets:Cash",
  "",
  '2026-01-02 * "buy"',
  "  Assets:Avg  10 QAA {10 USD}",
  "  Assets:Fifo  10 QAF {10 USD}",
  "  Assets:Cash  -200 USD",
  "",
  '2026-01-03 * "swap"',
  "  Assets:Avg  -5 QAA {}",
  "  Assets:Fifo  2.5 QAF {20 USD}",
  "",
  '2026-01-04 * "sell"',
  "  Assets:Fifo  -2 QAF {}",
  "  Assets:Cash  60 USD",
  "",
].join("\n");
const FILES = { "main.bean": SOURCE };

type Posting = Extract<
  DirectiveJson,
  { type: "transaction" }
>["postings"][number];

const lot = (
  account: string,
  number: string,
  currency: string,
  cost = "10",
  date = "2026-01-02",
): Posting => ({
  account,
  units: { number, currency },
  cost: { number: { kind: "per_unit", value: cost }, currency: "USD", date },
});
const usd = (account: string, number: string): Posting => ({
  account,
  units: { number, currency: "USD" },
});
type Transaction = Extract<DirectiveJson, { type: "transaction" }>;

const transaction = (
  date: string,
  narration: string,
  postings: Posting[],
): Transaction => ({
  type: "transaction",
  date,
  flag: "*",
  narration,
  tags: [],
  links: [],
  postings,
});
const open = (account: string, booking?: string): DirectiveJson => ({
  type: "open",
  date: "2026-01-01",
  account,
  currencies: [],
  ...(booking === undefined ? {} : { booking }),
});
const error = (
  message: string,
  line: number | null,
  phase: "parse" | "validate" = "validate",
  code = "BOOK",
): BeancountError => ({
  message,
  code,
  phase,
  hint: null,
  file: line === null ? null : "main.bean",
  line,
  column: line === null ? null : 1,
  end_line: null,
  end_column: null,
  severity: "error",
});

const OPENS = [
  open("Assets:Avg", "AVERAGE"),
  open("Assets:Fifo", "FIFO"),
  open("Assets:Cash"),
];
const BUY = transaction("2026-01-02", "buy", [
  lot("Assets:Avg", "10", "QAA"),
  lot("Assets:Fifo", "10", "QAF"),
  usd("Assets:Cash", "-200"),
]);
const SWAP = transaction("2026-01-03", "swap", [
  lot("Assets:Avg", "-5", "QAA"),
  lot("Assets:Fifo", "2.5", "QAF", "20", "2026-01-03"),
]);
/** The engine's sale, from the swap's lot as if it were the oldest. */
const SELL_RAW = transaction("2026-01-04", "sell", [
  lot("Assets:Fifo", "-2", "QAF", "20", "2026-01-03"),
  usd("Assets:Cash", "60"),
]);
/** Stock's sale, from the 10 USD lot. */
const SELL = transaction("2026-01-04", "sell", [
  lot("Assets:Fifo", "-2", "QAF"),
  usd("Assets:Cash", "60"),
]);

const raw = (errors: BeancountError[] = []) => ({
  directives: [...OPENS, BUY, SWAP, SELL_RAW],
  errors,
  paddingTransactions: [],
});

describe("mayMoveRefusedLots", () => {
  it("holds when one transaction posts at cost to an AVERAGE account and another", () => {
    expect(mayMoveRefusedLots(raw().directives, FILES, "main.bean")).toBe(true);
  });

  it("does not hold for sales that move only AVERAGE lots", () => {
    const alone = [
      ...OPENS,
      transaction("2026-01-02", "buy avg", [
        lot("Assets:Avg", "10", "QAA"),
        usd("Assets:Cash", "-100"),
      ]),
      transaction("2026-01-03", "sell avg", [
        lot("Assets:Avg", "-5", "QAA"),
        usd("Assets:Cash", "60"),
      ]),
    ];
    expect(mayMoveRefusedLots(alone, FILES, "main.bean")).toBe(false);
  });

  it("does not hold for a ledger that names no AVERAGE and writes every cost currency", () => {
    const files = { "main.bean": SOURCE.replace('"AVERAGE"', '"FIFO"') };
    expect(mayMoveRefusedLots(raw().directives, files, "main.bean")).toBe(
      false,
    );
  });

  it("holds when a cost leaves its currency to the account's lots", () => {
    const files = {
      "main.bean": [
        '2026-01-01 open Assets:Fifo "FIFO"',
        '2026-01-02 * "buy two"',
        "  Assets:Fifo  5 QAF {20}",
        "  Assets:Fifo  5 QAF {22}",
        "  Assets:Cash  -210 USD",
        "",
      ].join("\n"),
    };
    expect(mayMoveRefusedLots([], files, "main.bean")).toBe(true);
  });
});

describe("refusedLotsMove", () => {
  const directives = raw().directives;

  it("holds when a later transaction posts at cost to the account the refused one did", () => {
    expect(refusedLotsMove(directives, [], [SWAP], FILES, "main.bean")).toBe(
      true,
    );
  });

  it("does not hold when no later transaction posts there at cost", () => {
    const later = [...OPENS, BUY, SWAP];
    expect(refusedLotsMove(later, [], [SWAP], FILES, "main.bean")).toBe(false);
  });

  it("does not hold for a transaction the engine failed to book itself", () => {
    const failed = [error('No matching lot (2026-01-03, "swap")', null)];
    expect(
      refusedLotsMove(directives, failed, [SWAP], FILES, "main.bean"),
    ).toBe(false);
  });

  it("does not hold for an AVERAGE account, whose every sale is refused", () => {
    const avgOnly = transaction("2026-01-03", "swap", [
      lot("Assets:Avg", "-5", "QAA"),
      lot("Assets:Avg", "2.5", "QAA", "20", "2026-01-03"),
    ]);
    const later = [
      ...OPENS,
      BUY,
      avgOnly,
      transaction("2026-01-04", "sell avg", [
        lot("Assets:Avg", "-1", "QAA"),
        usd("Assets:Cash", "12"),
      ]),
    ];
    expect(refusedLotsMove(later, [], [avgOnly], FILES, "main.bean")).toBe(
      false,
    );
  });
});

describe("rebookWithoutRefused", () => {
  /** The swap's three lines blanked, as `withoutUnbookedTransactions` does. */
  const BLANKED = {
    "main.bean": SOURCE.replace(
      '2026-01-03 * "swap"\n  Assets:Avg  -5 QAA {}\n  Assets:Fifo  2.5 QAF {20 USD}',
      "\n\n",
    ),
  };
  const rerun = (errors: BeancountError[] = []) => ({
    directives: [...OPENS, BUY, SELL],
    errors,
    paddingTransactions: [
      transaction("2026-01-01", "(Padding)", [usd("Assets:Cash", "1")]),
    ],
  });

  it("books every other transaction as the second run does, and keeps the refused one's", () => {
    const merged = rebookWithoutRefused(
      raw(),
      rerun(),
      new Set([SWAP]),
      FILES,
      BLANKED,
    )!;
    expect(merged.directives.map((directive) => directive.type)).toEqual([
      "open",
      "open",
      "open",
      "transaction",
      "transaction",
      "transaction",
    ]);
    expect(merged.directives[4]).toBe(SWAP);
    expect((merged.directives[5] as Transaction).postings).toEqual(
      SELL.postings,
    );
    expect(merged.paddingTransactions).toEqual(rerun().paddingTransactions);
  });

  it("takes the second run's checks and keeps the refused transaction's own", () => {
    const parse = error("syntax error", 3, "parse", "P0001");
    const onSwap = error("Invalid reference to inactive account", 11);
    const namesSwap = error('No matching lot (2026-01-03, "swap")', null);
    const stale = error('Ambiguous lot match (2026-01-04, "sell")', null);
    const balance = error("Balance failed", 17, "validate", "E2001");
    const merged = rebookWithoutRefused(
      raw([parse, onSwap, namesSwap, stale, balance]),
      rerun([parse, balance]),
      new Set([SWAP]),
      FILES,
      BLANKED,
    )!;
    expect(merged.errors).toEqual([parse, onSwap, namesSwap, balance]);
  });

  it("gives up when the runs do not match transaction for transaction", () => {
    const short = { ...rerun(), directives: [...OPENS, BUY] };
    expect(
      rebookWithoutRefused(raw(), short, new Set([SWAP]), FILES, BLANKED),
    ).toBeUndefined();
    const other = {
      ...rerun(),
      directives: [
        ...OPENS,
        BUY,
        transaction("2026-01-04", "sell", [usd("Assets:Cash", "60")]),
      ],
    };
    expect(
      rebookWithoutRefused(raw(), other, new Set([SWAP]), FILES, BLANKED),
    ).toBeUndefined();
  });

  it("gives up when the blanked source parses worse", () => {
    const broken = rerun([error("syntax error", 12, "parse", "P0001")]);
    expect(
      rebookWithoutRefused(raw(), broken, new Set([SWAP]), FILES, BLANKED),
    ).toBeUndefined();
  });
});

describe("bookedWithoutRefusedLots", () => {
  it("books once more without the refused swap, and stops when the refusals settle", async () => {
    const given: string[] = [];
    const merged = await bookedWithoutRefusedLots(
      raw(),
      FILES,
      "main.bean",
      async (files) => {
        given.push(files["main.bean"]!);
        return {
          directives: [...OPENS, BUY, SELL],
          errors: [],
          paddingTransactions: [],
        };
      },
    );
    expect(given).toHaveLength(1);
    expect(given[0]).not.toContain('"swap"');
    expect(given[0]!.split("\n")).toHaveLength(SOURCE.split("\n").length);
    const sell = merged!.directives.at(-1) as Transaction;
    expect(sell.postings).toEqual(SELL.postings);
  });

  it("takes the second run's prices once the refusals settle (w31-routine/203)", async () => {
    const price = (date: string, number: string): DirectiveJson => ({
      type: "price",
      date,
      currency: "QAF",
      amount: { number, currency: "USD" },
    });
    const given: string[] = [];
    // The first run drew a price from the refused swap's lot, which shifts
    // every later entry; the second draws one from the sale instead.
    const merged = await bookedWithoutRefusedLots(
      {
        directives: [...OPENS, BUY, SWAP, price("2026-01-03", "20"), SELL_RAW],
        errors: [],
        paddingTransactions: [],
      },
      FILES,
      "main.bean",
      async (files) => {
        given.push(files["main.bean"]!);
        return {
          directives: [...OPENS, BUY, SELL, price("2026-01-04", "30")],
          errors: [],
          paddingTransactions: [],
        };
      },
    );
    // The refusals are read by their place: one more booking would mean the
    // prices moved them.
    expect(given).toHaveLength(1);
    expect(merged!.directives.map((directive) => directive.type)).toEqual([
      "open",
      "open",
      "open",
      "transaction",
      "transaction",
      "transaction",
      "price",
    ]);
    expect(merged!.directives.at(-1)).toEqual(price("2026-01-04", "30"));
    expect((merged!.directives[5] as Transaction).postings).toEqual(
      SELL.postings,
    );
  });

  it("books nothing again when no refused transaction moved a lot", async () => {
    let booked = 0;
    const later = {
      directives: [...OPENS, BUY, SWAP],
      errors: [],
      paddingTransactions: [],
    };
    expect(
      await bookedWithoutRefusedLots(later, FILES, "main.bean", async () => {
        booked += 1;
        return later;
      }),
    ).toBeUndefined();
    expect(booked).toBe(0);
  });

  it("keeps the engine's booking when the second run cannot be matched", async () => {
    expect(
      await bookedWithoutRefusedLots(raw(), FILES, "main.bean", async () => ({
        directives: [...OPENS],
        errors: [],
        paddingTransactions: [],
      })),
    ).toBeUndefined();
  });
});
