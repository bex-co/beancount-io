import type {
  BeancountError,
  DirectiveJson,
  FileMap,
  LedgerOptions,
} from "@rustledger/wasm";

/**
 * The engine sizes a pad with a transaction it could not book, so its padding
 * is asked for again without that transaction. Only a ledger with both pays
 * for the second run. The engine is stubbed (WASM-free) and pads 330.00 USD
 * where the sale is read, 580.00 USD where it is not; the figures on the real
 * engine are in `scripts/kept-behaviour.ts`.
 */
const amount = (account: string, number: string) => ({
  account,
  units: { number, currency: "USD" },
});
const sale = (account: string): DirectiveJson => ({
  type: "transaction",
  date: "2026-11-05",
  flag: "*",
  narration: "sell more than held",
  tags: [],
  links: [],
  postings: [amount(account, "250.00"), amount("Income:Gains", "-250.00")],
});
const pad = (account: string): DirectiveJson => ({
  type: "pad",
  date: "2026-11-20",
  account,
  source_account: "Equity:Opening",
});
const padding = (number: string): DirectiveJson => ({
  ...(sale("") as Extract<DirectiveJson, { type: "transaction" }>),
  date: "2026-11-20",
  flag: "P",
  postings: [
    amount("Assets:Cash", number),
    amount("Equity:Opening", `-${number}`),
  ],
});
const REFUSED = {
  code: "E4002",
  phase: "validate",
  message: 'Not enough units (2026-11-05, "sell more than held")',
  file: null,
  line: null,
  severity: "error",
} as BeancountError;

let mockDirectives: DirectiveJson[] = [];
let mockErrors: BeancountError[] = [];
const mockRuns: string[] = [];

jest.mock("@/foundation/rustledger/loader", () => ({
  loadRustledger: async () => ({
    Ledger: {
      fromFiles: (files: FileMap) => {
        const source = Object.values(files).join("\n");
        mockRuns.push(source);
        return {
          isValid: () => mockErrors.length === 0,
          getErrors: () => mockErrors,
          getOptions: () =>
            ({ title: null, operating_currencies: [] }) as LedgerOptions,
          expandPads: () => ({
            directives: mockDirectives.map((written) => ({ ...written })),
            padding_transactions: [
              padding(source.includes("sell") ? "330.00" : "580.00"),
            ],
            errors: [],
          }),
          directiveCount: () => mockDirectives.length,
          free: () => undefined,
        };
      },
    },
  }),
}));

import {
  clearLedgerSnapshotCache,
  parseLedgerFilesInProcess,
} from "@/foundation/rustledger/engine";

/** How often the engine ran, and what it then padded. */
async function parse(
  directives: DirectiveJson[],
  errors: BeancountError[] = [REFUSED],
): Promise<[number, string | undefined]> {
  clearLedgerSnapshotCache();
  mockRuns.length = 0;
  mockDirectives = directives;
  mockErrors = errors;
  const { directives: read } = await parseLedgerFilesInProcess(
    { "main.bean": "; sell more than held\n" },
    "main.bean",
  );
  const padded = read.find(
    (entry) => entry.type === "transaction" && entry.flag === "P",
  );
  return [
    mockRuns.length,
    padded?.type === "transaction"
      ? padded.postings[0]!.units?.number
      : undefined,
  ];
}

describe("a pad on an account a refused transaction posts to", () => {
  it("is sized again without the transaction", async () => {
    expect(await parse([sale("Assets:Cash"), pad("Assets:Cash")])).toEqual([
      2,
      "580.00",
    ]);
    expect(mockRuns[1]).toContain("pad Assets:Cash Equity:Opening");
  });

  it("counts the accounts below its own, and no other", async () => {
    expect(
      await parse([sale("Assets:Cash:Wallet"), pad("Assets:Cash")]),
    ).toEqual([2, "580.00"]);
    expect(
      await parse([sale("Assets:Cash"), pad("Assets:Cash:Wallet")]),
    ).toEqual([1, "330.00"]);
    expect(await parse([sale("Assets:Cashier"), pad("Assets:Cash")])).toEqual([
      1,
      "330.00",
    ]);
  });

  it("costs no other ledger a second run", async () => {
    const [cash, stock] = [sale("Assets:Cash"), pad("Assets:Stock")];
    expect((await parse([cash, pad("Assets:Cash")], []))[0]).toBe(1);
    expect((await parse([cash, stock]))[0]).toBe(1);
    expect((await parse([cash]))[0]).toBe(1);
  });
});
