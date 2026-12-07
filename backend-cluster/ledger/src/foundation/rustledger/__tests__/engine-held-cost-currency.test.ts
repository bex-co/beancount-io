import type {
  BeancountError,
  DirectiveJson,
  LedgerOptions,
} from "@rustledger/wasm";

/**
 * w31-routine/202: two buys written `{20}` and `{22}` against a USD leg, into an
 * account holding one `{10 EUR}` lot. Stock's `categorize_by_currency` gives a
 * cost its account's one cost currency when neither its price nor the
 * transaction's one other currency settles it, so both are EUR lots and the
 * transaction does not balance. The engine took the USD leg's currency and
 * booked two USD lots, clean. The engine is stubbed with what it books for
 * the text it is given (WASM-free); the live check is `verify:rustledger`'s
 * `scripts/cost-currency-inference.ts`.
 */
const queried: string[] = [];
const booked: string[] = [];

const SOURCE = [
  '2026-01-01 open Assets:Inv "FIFO"',
  "2026-01-01 open Assets:Usd",
  "2026-01-01 open Assets:Eur",
  "",
  '2026-01-02 * "buy eur lot"',
  "  Assets:Inv  1 QAX {10 EUR}",
  "  Assets:Eur  -10 EUR",
  "",
  '2026-01-03 * "two buys"',
  "  Assets:Inv  1 QAX {20}",
  "  Assets:Inv  1 QAX {22}",
  "  Assets:Usd  -42 USD",
].join("\n");

type Posting = Extract<
  DirectiveJson,
  { type: "transaction" }
>["postings"][number];

const lot = (cost: string, currency: string, date: string): Posting => ({
  account: "Assets:Inv",
  units: { number: "1", currency: "QAX" },
  cost: { number: { kind: "per_unit", value: cost }, currency, date },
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
const unbalanced = (residual: string): BeancountError => ({
  message: `Transaction does not balance: residual ${residual}`,
  code: "E3001",
  phase: "validate",
  hint: null,
  file: "main.bean",
  line: 9,
  column: 1,
  end_line: null,
  end_column: null,
  severity: "error",
});

/**
 * What the stubbed engine books for `text`: the first lot in the currency its
 * text writes (EUR, or USD when `{10}` leaves it to the lots too), and the two
 * buys in EUR where the text writes it, else in the USD leg's currency.
 */
function engine(text: string): {
  directives: DirectiveJson[];
  errors: BeancountError[];
} {
  const first = text.includes("{10 EUR}") ? "EUR" : "USD";
  const held = text.includes("{20 EUR}") ? "EUR" : "USD";
  return {
    directives: [
      open("Assets:Inv"),
      open("Assets:Usd"),
      open("Assets:Eur"),
      transaction("2026-01-02", "buy eur lot", [
        lot("10", first, "2026-01-02"),
        {
          account: first === "EUR" ? "Assets:Eur" : "Assets:Usd",
          units: { number: "-10", currency: first },
        },
      ]),
      transaction("2026-01-03", "two buys", [
        lot("20", held, "2026-01-03"),
        lot("22", held, "2026-01-03"),
        { account: "Assets:Usd", units: { number: "-42", currency: "USD" } },
      ]),
    ],
    errors: held === "EUR" ? [unbalanced("42 EUR"), unbalanced("-42 USD")] : [],
  };
}

jest.mock("@/foundation/rustledger/loader", () => ({
  loadRustledger: async () => ({
    Ledger: {
      fromFiles: (files: Record<string, string>, entryPoint: string) => {
        const text = files[entryPoint]!;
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

const buys = (directives: readonly DirectiveJson[]) =>
  directives.find(
    (directive) =>
      directive.type === "transaction" && directive.narration === "two buys",
  ) as Extract<DirectiveJson, { type: "transaction" }>;

describe("a cost its account's one lot currency settles", () => {
  it("is booked in that currency, and the transaction does not balance, as in stock", async () => {
    const snapshot = await parseLedgerFilesInProcess(
      { "main.bean": SOURCE },
      "main.bean",
    );
    const buy = buys(snapshot.directives);
    expect(buy.postings.map((posting) => posting.cost?.currency)).toEqual([
      "EUR",
      "EUR",
      undefined,
    ]);
    expect(isUnbookedDirective(buy)).toBe(false);
    expect(snapshot.errors.map((error) => [error.line, error.message])).toEqual(
      [
        [9, "Transaction does not balance: residual 42 EUR"],
        [9, "Transaction does not balance: residual -42 USD"],
      ],
    );
    // Booked a second time from the source with the currency written in,
    // every line where it was.
    const again = booked.find((text) => text.includes("{20 EUR}"));
    expect(again?.split("\n").slice(9, 11)).toEqual([
      "  Assets:Inv  1 QAX {20 EUR}",
      "  Assets:Inv  1 QAX {22 EUR}",
    ]);
  });

  it("is read by BQL as the snapshot booked it", async () => {
    await queryLedgerFilesResultInProcess(
      { "main.bean": SOURCE },
      "main.bean",
      "SELECT account",
    );
    expect(queried).toHaveLength(1);
    expect(queried[0]).toMatch(/Assets:Inv\s+1 QAX \{20 EUR, 2026-01-03\}/u);
    expect(queried[0]).toMatch(/Assets:Inv\s+1 QAX \{22 EUR, 2026-01-03\}/u);
  });

  it("is booked once where the engine takes the lots' currency itself", async () => {
    // The account's lot is in USD: the engine's USD leg is its currency too.
    const usd = SOURCE.replace("{10 EUR}", "{10}").replace(
      "  Assets:Eur  -10 EUR",
      "  Assets:Usd  -10 USD",
    );
    const snapshot = await parseLedgerFilesInProcess(
      { "main.bean": usd },
      "main.bean",
    );
    expect(snapshot.errors).toEqual([]);
    expect(booked.every((text) => !text.includes(" EUR}"))).toBe(true);
  });
});
