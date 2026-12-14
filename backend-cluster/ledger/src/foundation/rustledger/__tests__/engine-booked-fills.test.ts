import type { DirectiveJson, LedgerOptions } from "@rustledger/wasm";

/**
 * w31-routine/234: after `4.5 QAY {101 USD}`, `-4.5 QAY {} @ 500 USD` against
 * `2249.72 USD` with the gains leg elided. Under `infer_tolerance_from_cost`
 * stock caps the price's share of USD's tolerance at 0.5 and fills the leg
 * `-1795 USD`; rustledger 0.24.0 takes the uncapped 25 and books `-1800`.
 * The engine is stubbed with what it books for the text it is given
 * (WASM-free); the live check is in `verify:rustledger`.
 */
const queried: string[] = [];
const booked: string[] = [];
/** Whether the stubbed engine fills the leg as stock does. */
let fillsAsStock = false;

const SOURCE = [
  'option "infer_tolerance_from_cost" "TRUE"',
  "2026-01-01 open Assets:Cash",
  "2026-01-01 open Assets:Broker",
  "2026-01-01 open Income:Gains",
  "",
  '2026-01-02 * "buy"',
  "  Assets:Broker  4.5 QAY {101 USD}",
  "  Assets:Cash  -454.5 USD",
  "",
  '2026-01-09 * "sell"',
  "  Assets:Broker  -4.5 QAY {} @ 500 USD",
  "  Assets:Cash  2249.72 USD",
  "  Income:Gains",
  "",
].join("\n");
const WRITTEN = "  Income:Gains  -1795 USD";

type Transaction = Extract<DirectiveJson, { type: "transaction" }>;
type Posting = Transaction["postings"][number];

const lot = (number: string, price?: string): Posting => ({
  account: "Assets:Broker",
  units: { number, currency: "QAY" },
  cost: {
    number: { kind: "per_unit", value: "101" },
    currency: "USD",
    date: "2026-01-02",
  },
  ...(price === undefined ? {} : { price: { number: price, currency: "USD" } }),
});
const usd = (account: string, number: string): Posting => ({
  account,
  units: { number, currency: "USD" },
});
const transaction = (
  date: string,
  narration: string,
  postings: Posting[],
): DirectiveJson => ({
  type: "transaction",
  date,
  flag: "*",
  narration,
  tags: [],
  links: [],
  postings,
});
const open = (account: string): DirectiveJson => ({
  type: "open",
  date: "2026-01-01",
  account,
  currencies: [],
});

/** What the stubbed engine books for `text`: the leg as written, or -1800. */
function engine(text: string): DirectiveJson[] {
  const gains = text.includes(WRITTEN) || fillsAsStock ? "-1795" : "-1800";
  return [
    open("Assets:Cash"),
    open("Assets:Broker"),
    open("Income:Gains"),
    transaction("2026-01-02", "buy", [
      lot("4.5"),
      usd("Assets:Cash", "-454.5"),
    ]),
    transaction("2026-01-09", "sell", [
      lot("-4.5", "500"),
      usd("Assets:Cash", "2249.72"),
      usd("Income:Gains", gains),
    ]),
  ];
}

jest.mock("@/foundation/rustledger/loader", () => ({
  loadRustledger: async () => ({
    Ledger: {
      fromFiles: (files: Record<string, string>, entryPoint: string) => {
        const text = files[entryPoint]!;
        booked.push(text);
        const directives = engine(text);
        return {
          isValid: () => true,
          getErrors: () => [],
          getOptions: () =>
            ({
              title: null,
              operating_currencies: [],
            }) as unknown as LedgerOptions,
          getDirectives: () => directives,
          expandPads: () => ({
            directives,
            padding_transactions: [],
            errors: [],
          }),
          directiveCount: () => directives.length,
          query: () => {
            queried.push(text);
            return { columns: ["value"], rows: [["1"]], errors: [] };
          },
          free: () => undefined,
        };
      },
    },
  }),
}));

import {
  clearLedgerSnapshotCache,
  clearQueryLedgerCache,
  parseLedgerFilesInProcess,
  queryLedgerFilesResultInProcess,
} from "@/foundation/rustledger/engine";

beforeEach(() => {
  queried.length = 0;
  booked.length = 0;
  fillsAsStock = false;
  clearLedgerSnapshotCache();
  clearQueryLedgerCache();
});

const gains = (directives: readonly DirectiveJson[]) =>
  (
    directives.find(
      (directive) =>
        directive.type === "transaction" && directive.date === "2026-01-09",
    ) as Transaction
  ).postings.find(({ account }) => account === "Income:Gains")?.units;

describe("an elided leg beside a {} sale the engine fills otherwise than stock", () => {
  it("is booked at stock's -1795 in the stream, from the source with the leg written, every line where it was", async () => {
    const snapshot = await parseLedgerFilesInProcess(
      { "main.bean": SOURCE },
      "main.bean",
    );
    expect(gains(snapshot.directives)).toEqual({
      number: "-1795",
      currency: "USD",
    });
    expect(snapshot.errors).toEqual([]);
    const again = booked.find((text) => text.includes(WRITTEN));
    expect(again?.split("\n")).toHaveLength(SOURCE.split("\n").length);
    expect(again?.split("\n")[12]).toBe(WRITTEN);
  });

  it("is read by BQL from the source the snapshot writes", async () => {
    await queryLedgerFilesResultInProcess(
      { "main.bean": SOURCE },
      "main.bean",
      "SELECT account, position",
    );
    expect(queried).toHaveLength(1);
    const ran = queried[0]!.split("\n");
    expect(ran).toHaveLength(SOURCE.split("\n").length);
    expect(ran[12]).toBe(WRITTEN);
  });

  it("is booked as written, and BQL reads the source, once the engine fills the leg as stock does", async () => {
    fillsAsStock = true;
    const snapshot = await parseLedgerFilesInProcess(
      { "main.bean": SOURCE },
      "main.bean",
    );
    expect(gains(snapshot.directives)?.number).toBe("-1795");
    expect(booked.some((text) => text.includes(WRITTEN))).toBe(false);
    await queryLedgerFilesResultInProcess(
      { "main.bean": SOURCE },
      "main.bean",
      "SELECT account, position",
    );
    expect(queried).toHaveLength(1);
    expect(queried[0]!.split("\n")[12]).toBe("  Income:Gains");
  });

  it("also books and queries stock's -1795 beside an extended 5-digit cost date {02026-01-02} (w31-routine/580)", async () => {
    const extended = SOURCE.replace("{} @ 500", "{02026-01-02} @ 500");
    const snapshot = await parseLedgerFilesInProcess(
      { "main.bean": extended },
      "main.bean",
    );
    expect(gains(snapshot.directives)).toEqual({
      number: "-1795",
      currency: "USD",
    });
    expect(snapshot.errors).toEqual([]);
    await queryLedgerFilesResultInProcess(
      { "main.bean": extended },
      "main.bean",
      "SELECT account, position",
    );
    expect(queried).toHaveLength(1);
    expect(queried[0]!.split("\n")[12]).toBe(WRITTEN);
  });
});
