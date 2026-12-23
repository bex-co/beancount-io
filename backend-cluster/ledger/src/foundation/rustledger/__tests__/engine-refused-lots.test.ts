import type {
  BeancountError,
  DirectiveJson,
  LedgerOptions,
} from "@rustledger/wasm";

/**
 * w31-routine/200: a swap out of an AVERAGE position into a LIFO lot is refused, as
 * Beancount 3.2.3 refuses every sale from an AVERAGE position, and marked not
 * booked (w31-routine/183). The engine had booked it, so its 20 USD lot stayed in the
 * engine's inventory: the next LIFO sale took it (a 20 USD gain where stock
 * books 40 USD), and a sale of 9 when stock holds 8 was booked where stock
 * refuses it. The engine is stubbed with what it books for the text it is
 * given (WASM-free); the live check is `verify:rustledger`'s
 * `scripts/refused-lots.ts`.
 */
const queried: string[] = [];
const booked: string[] = [];

const SOURCE = [
  '2026-01-01 open Assets:Avg "AVERAGE"',
  '2026-01-01 open Assets:Broker "LIFO"',
  "2026-01-01 open Assets:Cash",
  "2026-01-01 open Income:Gains",
  "",
  '2026-01-02 * "buy avg"',
  "  Assets:Avg  10 QAA {10 USD}",
  "  Assets:Cash  -100 USD",
  "",
  '2026-01-02 * "buy"',
  "  Assets:Broker  10 QAB {10 USD}",
  "  Assets:Cash  -100 USD",
  "",
  '2026-01-03 * "swap"',
  "  Assets:Avg  -5 QAA {}",
  "  Assets:Broker  2.5 QAB {20 USD}",
  "",
  '2026-01-04 * "sell"',
  "  Assets:Broker  -2 QAB {} @ 30 USD",
  "  Assets:Cash  60 USD",
  "  Income:Gains",
  "",
  '2026-01-05 * "sell all"',
  "  Assets:Broker  -9 QAB {} @ 30 USD",
  "  Assets:Cash  270 USD",
  "  Income:Gains",
].join("\n");

type Posting = Extract<
  DirectiveJson,
  { type: "transaction" }
>["postings"][number];

const lot = (
  account: string,
  number: string,
  currency: string,
  cost: string,
  date: string,
): Posting => ({
  account,
  units: { number, currency },
  cost: {
    number: { kind: "per_unit", value: cost },
    currency: "USD",
    date,
  },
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
const open = (account: string, booking?: string): DirectiveJson => ({
  type: "open",
  date: "2026-01-01",
  account,
  currencies: [],
  ...(booking === undefined ? {} : { booking }),
});

const SHORT =
  'Not enough units in Assets:Broker: requested 9, available 8; not enough to reduce (2026-01-05, "sell all")';

/**
 * What the stubbed engine books for `text`: with the swap written, its 20 USD
 * lot is the newest, so each LIFO sale takes it first, and 10.5 units cover
 * the sale of 9. Without it, the sales take the 10 USD lot and the sale of 9
 * finds only 8 units.
 */
function engine(text: string): {
  directives: DirectiveJson[];
  errors: BeancountError[];
} {
  const swapped = text.includes('"swap"');
  const directives: DirectiveJson[] = [
    open("Assets:Avg", "AVERAGE"),
    open("Assets:Broker", "LIFO"),
    open("Assets:Cash"),
    open("Income:Gains"),
    transaction("2026-01-02", "buy avg", [
      lot("Assets:Avg", "10", "QAA", "10", "2026-01-02"),
      usd("Assets:Cash", "-100"),
    ]),
    transaction("2026-01-02", "buy", [
      lot("Assets:Broker", "10", "QAB", "10", "2026-01-02"),
      usd("Assets:Cash", "-100"),
    ]),
  ];
  if (swapped) {
    directives.push(
      transaction("2026-01-03", "swap", [
        lot("Assets:Avg", "-5", "QAA", "10", "2026-01-02"),
        text.includes("2.5 QAA")
          ? lot("Assets:Avg", "2.5", "QAA", "20", "2026-01-03")
          : lot("Assets:Broker", "2.5", "QAB", "20", "2026-01-03"),
      ]),
    );
  }
  directives.push(
    transaction("2026-01-04", "sell", [
      swapped
        ? lot("Assets:Broker", "-2", "QAB", "20", "2026-01-03")
        : lot("Assets:Broker", "-2", "QAB", "10", "2026-01-02"),
      usd("Assets:Cash", "60"),
      usd("Income:Gains", swapped ? "-20" : "-40"),
    ]),
    transaction(
      "2026-01-05",
      "sell all",
      swapped
        ? [
            lot("Assets:Broker", "-0.5", "QAB", "20", "2026-01-03"),
            lot("Assets:Broker", "-8.5", "QAB", "10", "2026-01-02"),
            usd("Assets:Cash", "270"),
            usd("Income:Gains", "-175"),
          ]
        : [
            {
              account: "Assets:Broker",
              units: { number: "-9", currency: "QAB" },
            },
            usd("Assets:Cash", "270"),
            // Left unbooked, its gain is never interpolated.
            { account: "Income:Gains" },
          ],
    ),
  );
  const errors: BeancountError[] = swapped
    ? []
    : [
        {
          message: SHORT,
          code: "BOOK",
          phase: "validate",
          hint: null,
          file: null,
          line: null,
          column: null,
          end_line: null,
          end_column: null,
          severity: "error",
        },
      ];
  return { directives, errors };
}

jest.mock("@/foundation/rustledger/loader", () => ({
  loadRustledger: async () => ({
    Ledger: {
      fromFiles: (files: Record<string, string>, entryPoint: string) => {
        const text = files[entryPoint];
        booked.push(text);
        const run = engine(text);
        return {
          isValid: () => run.errors.length === 0,
          getErrors: () => run.errors,
          getOptions: () =>
            ({ title: null, operating_currencies: ["USD"] }) as LedgerOptions,
          getDirectives: () => run.directives,
          expandPads: () => ({
            directives: run.directives,
            padding_transactions: [],
            errors: [],
          }),
          directiveCount: () => run.directives.length,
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
import { isUnbookedDirective } from "@/foundation/rustledger/plugins/provenance";

beforeEach(() => {
  queried.length = 0;
  booked.length = 0;
  clearLedgerSnapshotCache();
  clearQueryLedgerCache();
});

const entry = (directives: readonly DirectiveJson[], narration: string) =>
  directives.find(
    (directive) =>
      directive.type === "transaction" && directive.narration === narration,
  ) as Extract<DirectiveJson, { type: "transaction" }>;

describe("a sale after a refused transaction that bought a lot", () => {
  it("books the lot stock books, without the refused buy's", async () => {
    const snapshot = await parseLedgerFilesInProcess(
      { "main.bean": SOURCE },
      "main.bean",
    );
    const sell = entry(snapshot.directives, "sell");
    expect(sell.postings[0]!.cost).toEqual({
      number: { kind: "per_unit", value: "10" },
      currency: "USD",
      date: "2026-01-02",
    });
    expect(sell.postings[2]!.units).toEqual({
      number: "-40",
      currency: "USD",
    });
    expect(isUnbookedDirective(sell)).toBe(false);
    expect(isUnbookedDirective(entry(snapshot.directives, "swap"))).toBe(true);
    // Booked a second time from the source with the swap blanked out.
    expect(booked.some((text) => !text.includes('"swap"'))).toBe(true);
  });

  it("refuses a sale larger than the lots stock holds", async () => {
    const snapshot = await parseLedgerFilesInProcess(
      { "main.bean": SOURCE },
      "main.bean",
    );
    expect(snapshot.errors.map((error) => [error.line, error.message])).toEqual(
      expect.arrayContaining([
        [14, "AVERAGE method is not supported"],
        [23, SHORT],
      ]),
    );
    expect(snapshot.errors).toHaveLength(2);
    expect(isUnbookedDirective(entry(snapshot.directives, "sell all"))).toBe(
      true,
    );
  });

  it("is read by BQL as the snapshot booked it", async () => {
    await queryLedgerFilesResultInProcess(
      { "main.bean": SOURCE },
      "main.bean",
      "SELECT account",
    );
    expect(queried).toHaveLength(1);
    const ran = queried[0]!;
    // Each refused transaction keeps its entry without its postings, as
    // stock's booking leaves it for PRINT and #entries (w6/m14).
    expect(ran).toMatch(/"swap"\n(?![ \t])/u);
    expect(ran).toMatch(/"sell all"\n(?![ \t])/u);
    expect(ran).not.toContain("QAA {}");
    expect(ran).not.toContain("2.5 QAB");
    expect(ran).not.toContain("-9 QAB");
    expect(ran).toMatch(/Assets:Broker\s+-2 QAB \{10 USD, 2026-01-02\}/u);
  });

  it("is booked once when no refused transaction moved a lot", async () => {
    // The swap moves only AVERAGE lots, which every later sale is refused.
    const average = SOURCE.replace(
      "  Assets:Broker  2.5 QAB {20 USD}",
      "  Assets:Avg  2.5 QAA {20 USD}",
    );
    await parseLedgerFilesInProcess({ "main.bean": average }, "main.bean");
    expect(booked.every((text) => text.includes('"swap"'))).toBe(true);
  });
});
