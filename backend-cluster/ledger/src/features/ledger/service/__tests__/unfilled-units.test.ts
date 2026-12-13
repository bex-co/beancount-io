import type {
  BeancountError,
  DirectiveJson,
  LedgerOptions,
} from "@rustledger/wasm";

/**
 * w31-routine/218: the engine leaves the units of a posting it cannot fill as an
 * empty number (`Assets:Broker  QACT {{55 USD}}`), and `new BigNumber("")`
 * throws. The zero-units check (w31-routine/140) read every posting at cost that way,
 * so one such line failed the whole parse and every read of the ledger with
 * it. Stock refuses that posting with "Cannot infer per-unit cost only from
 * total" on its line and books none of it. Here it has a same-day twin of the
 * same narration, so the engine's one error cannot say which transaction it
 * refused; the empty number does. The engine is stubbed with what it returns
 * for SOURCE (WASM-free); the live run is
 * `scripts/compound-cost-interpolation.ts`.
 */
const SOURCE = [
  "2026-08-20 open Assets:Broker",
  "2026-08-20 open Assets:Cash USD",
  "2026-08-20 open Equity:Opening-Balances",
  "",
  '2026-08-20 * "fund"',
  "  Assets:Cash  3000 USD",
  "  Equity:Opening-Balances",
  "",
  '2026-08-21 * "buy"',
  "  Assets:Broker  QACT {{55 USD}}",
  "  Assets:Cash  -55.00 USD",
  "",
  '2026-08-21 * "buy"',
  "  Assets:Broker  5 QACU {11 USD}",
  "  Assets:Cash  -55.00 USD",
  "",
].join("\n");

type Transaction = Extract<DirectiveJson, { type: "transaction" }>;
type Posting = Transaction["postings"][number];

const units = (account: string, number: string, currency: string): Posting => ({
  account,
  units: { number, currency },
});
const transaction = (narration: string, postings: Posting[]): Transaction => ({
  type: "transaction",
  date: narration === "fund" ? "2026-08-20" : "2026-08-21",
  flag: "*",
  narration,
  tags: [],
  links: [],
  postings,
});
const open = (account: string): DirectiveJson => ({
  type: "open",
  date: "2026-08-20",
  account,
  currencies: account === "Assets:Cash" ? ["USD"] : [],
});

/** What the engine books for SOURCE as the parse hands it over, new objects each run. */
function booked(): { directives: DirectiveJson[]; errors: BeancountError[] } {
  return {
    directives: [
      open("Assets:Broker"),
      open("Assets:Cash"),
      open("Equity:Opening-Balances"),
      transaction("fund", [
        units("Assets:Cash", "3000", "USD"),
        units("Equity:Opening-Balances", "-3000", "USD"),
      ]),
      // The parse hands the total over as the compound `{0 # 55 USD}`.
      transaction("buy", [
        {
          ...units("Assets:Broker", "", "QACT"),
          cost: {
            number: { kind: "compound", per_unit: "0", total: "55" },
            currency: "USD",
          },
        },
        units("Assets:Cash", "-55.00", "USD"),
      ]),
      transaction("buy", [
        {
          ...units("Assets:Broker", "5", "QACU"),
          cost: {
            number: { kind: "per_unit", value: "11" },
            currency: "USD",
            date: "2026-08-21",
          },
        },
        units("Assets:Cash", "-55.00", "USD"),
      ]),
    ],
    errors: [
      {
        message:
          'interpolation failed: cannot interpolate the units number for the Assets:Broker posting: a compound cost `{a # b}` can balance at two different units numbers, one positive and one negative (2026-08-21, "buy")',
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
    ],
  };
}

jest.mock("@/foundation/rustledger/loader", () => ({
  loadRustledger: async () => ({
    Ledger: {
      fromFiles: () => {
        const { directives, errors } = booked();
        return {
          isValid: () => false,
          getErrors: () => errors,
          getOptions: () =>
            ({ title: null, operating_currencies: [] }) as LedgerOptions,
          getDirectives: () => booked().directives,
          expandPads: () => ({
            directives,
            padding_transactions: [],
            errors: [],
          }),
          directiveCount: () => directives.length,
          free: () => undefined,
        };
      },
    },
  }),
}));

jest.mock("@/foundation/clients/load-cached-ledger-file-map", () => ({
  loadCachedFileMapForRepo: jest.fn(),
}));

import type { SerializableTreeNodePublic } from "@/foundation/ledger-api-types";
import { loadCachedFileMapForRepo } from "@/foundation/clients/load-cached-ledger-file-map";
import {
  clearLedgerSnapshotCache,
  isUnbookedDirective,
} from "@/foundation/rustledger";
import { parseLedgerFilesInProcess } from "@/foundation/rustledger/engine";
import { LedgerDataService } from "../ledger-data-service";
import { LedgerFinanceService } from "../ledger-finance-service";
import { LedgerJournalService } from "../ledger-journal-service";

const params = { ledgerId: "synthetic/qa", userId: "synthetic-user" };
const factory = {
  getPublicApiClient: jest.fn().mockResolvedValue({}),
} as never;

beforeEach(() => {
  clearLedgerSnapshotCache();
  jest.mocked(loadCachedFileMapForRepo).mockResolvedValue({
    files: { "main.bean": SOURCE },
    entryPoint: "main.bean",
    sourceFiles: ["main.bean"],
    repoPaths: ["main.bean"],
    managedPrices: [],
    managedPricePaths: [],
    ref: "HEAD",
  });
});

type Tree = SerializableTreeNodePublic;
const leaves = (tree: Tree): Record<string, Record<string, string>> =>
  Object.assign(
    Object.keys(tree.balance).length > 0
      ? { [tree.account]: tree.balance }
      : {},
    ...tree.children.map(leaves),
  );

describe("a posting whose units the engine could not fill", () => {
  it("parses, with stock's one error on the posting's line, its transaction not booked", async () => {
    const snapshot = await parseLedgerFilesInProcess(
      { "main.bean": SOURCE },
      "main.bean",
    );
    expect(
      snapshot.errors.map((error) => [error.line, error.code, error.message]),
    ).toEqual([[10, "BOOK", "Cannot infer per-unit cost only from total"]]);
    expect(
      snapshot.directives
        .filter((directive) => directive.type === "transaction")
        .map(isUnbookedDirective),
    ).toEqual([false, true, false]);
  });

  it("leaves every read of the ledger answering, the refused buy counted nowhere", async () => {
    const data = new LedgerDataService(factory, {} as never);
    await expect(data.getErrors(params)).resolves.toEqual([
      expect.objectContaining({
        message: "Cannot infer per-unit cost only from total",
        source: expect.objectContaining({ lineno: 10 }),
      }),
    ]);
    await expect(data.getYears(params)).resolves.toEqual(["2026"]);
    const trial = (await new LedgerFinanceService(
      factory,
      {} as never,
    ).getTrialBalance(params)) as unknown as Record<string, Tree>;
    expect(leaves(trial.assets_hierarchy_data!)).toEqual({
      "Assets:Broker": { QACU: "5" },
      "Assets:Cash": { USD: "2945.00" },
    });
  });

  // w31-routine/491: amount filters across raw-directive reads must not throw
  // BigNumber errors on unfilled empty posting units (`QACT {{55 USD}}`), nor
  // coerce `""` to zero.
  it("answers amount-filtered journal, account journal, plaintext, events and documents reads", async () => {
    const data = new LedgerDataService(factory, {} as never);
    const journal = new LedgerJournalService(factory, {} as never);

    const greater = await journal.getJournal({
      ...params,
      query: { filter: ">10", limit: 20 },
    });
    expect(greater.total).toBe(3);

    const broker = await journal.getAccountJournal({
      ...params,
      query: {
        account: "Assets:Broker",
        filter: ">10",
        conversion: "units",
        limit: 20,
      },
    });
    expect(broker.total).toBe(2);
    expect(
      broker.items.map((row) => ({
        change: row.change,
        balance: row.balance,
      })),
    ).toEqual([
      { change: { QACU: "5" }, balance: { QACU: "5" } },
      { change: {}, balance: {} },
    ]);

    const plaintext = await journal.plaintextJournal({
      ...params,
      query: { filter: ">10" },
    });
    expect(plaintext.total).toBe(3);
    expect(plaintext.content).toContain("5 QACU");

    await expect(data.getEvents({ ...params, filter: ">10" })).resolves.toEqual(
      [],
    );
    await expect(
      data.getDocuments({ ...params, filter: ">10" }),
    ).resolves.toEqual([]);

    // Exercise every amount comparison operator (`>`, `>=`, `<`, `<=`, `=`),
    // including `<10` and `=0`/`<=0` which prove `""` is skipped rather than
    // read as zero (the unfilled buy's cash leg is `-55.00 USD`, so only the
    // booked `5 QACU` buy matches `<10`, `<=5`, and `=5`).
    const expectations: Array<[string, number]> = [
      [">10", 3],
      [">=55", 3],
      ["=55", 2],
      ["=5", 1],
      ["<=5", 1],
      ["<10", 1],
      ["=0", 0],
      ["<=0", 0],
    ];
    for (const [filter, expectedTotal] of expectations) {
      const page = await journal.getJournal({
        ...params,
        query: { filter, limit: 20 },
      });
      expect(page.total).toBe(expectedTotal);

      const plain = await journal.plaintextJournal({
        ...params,
        query: { filter },
      });
      expect(plain.total).toBe(expectedTotal);

      await expect(data.getEvents({ ...params, filter })).resolves.toEqual([]);
      await expect(data.getDocuments({ ...params, filter })).resolves.toEqual(
        [],
      );
    }

    const smallBroker = await journal.getAccountJournal({
      ...params,
      query: {
        account: "Assets:Broker",
        filter: "<10",
        conversion: "units",
        limit: 20,
      },
    });
    expect(smallBroker.total).toBe(1);
    expect(smallBroker.items[0]?.balance).toEqual({ QACU: "5" });
  });
});
