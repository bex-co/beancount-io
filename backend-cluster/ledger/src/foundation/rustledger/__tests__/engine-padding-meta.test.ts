import type { DirectiveJson, LedgerOptions } from "@rustledger/wasm";

/**
 * w31-routine/350: stock's pad plugin builds each padding transaction with
 * `active_pad.meta.copy()` and gives each of its postings the meta of the
 * balance that drew it. The engine's padding carries none, so the journal
 * row had `meta: null`, a `memo:` filter found the pad but not its padding,
 * and BQL `entry_meta('memo')` read NULL on the padding postings. The engine
 * is stubbed (WASM-free); `scripts/padding-meta.ts` reads the same through
 * the real engine, and the BQL oracle's `pad-meta` queries compare BQL with
 * stock.
 */
const usd = (number: string) => ({ number, currency: "USD" });

// The engine's meta is a hash map: keys come back in another order than
// written, and numbers and dates as text.
const PAD_META = {
  flagged: true,
  fee: usd("2.50"),
  memo: "opening from statement",
  ref: "00123",
  count: "3",
  when: "2020-01-02",
};

let mockPadMeta: Record<string, unknown> | undefined = PAD_META;
let mockBalanceMeta: Record<string, unknown> | undefined = {
  statement: "jan",
};

const directives = (): DirectiveJson[] =>
  [
    {
      type: "open",
      date: "2020-01-01",
      account: "Assets:Cash",
      currencies: [],
    },
    {
      type: "open",
      date: "2020-01-01",
      account: "Assets:Cash:Sub",
      currencies: [],
    },
    {
      type: "open",
      date: "2020-01-01",
      account: "Equity:Opening",
      currencies: [],
    },
    {
      type: "pad",
      date: "2020-01-04",
      account: "Assets:Cash",
      source_account: "Equity:Opening",
      ...(mockPadMeta ? { meta: { ...mockPadMeta } } : {}),
    },
    {
      type: "balance",
      date: "2020-01-05",
      account: "Assets:Cash:Sub",
      amount: usd("100.00"),
      ...(mockBalanceMeta ? { meta: { ...mockBalanceMeta } } : {}),
    },
    {
      type: "balance",
      date: "2020-01-05",
      account: "Assets:Cash",
      amount: { number: "5.00", currency: "EUR" },
    },
    {
      type: "balance",
      date: "2020-01-06",
      account: "Assets:Cash",
      amount: usd("100.00"),
      meta: { statement: "later" },
    },
  ] as DirectiveJson[];

const padding = (number: string, currency: string): DirectiveJson => ({
  type: "transaction",
  date: "2020-01-04",
  flag: "P",
  narration: `(Padding inserted for Balance of ${number} ${currency} for difference ${number} ${currency})`,
  tags: [],
  links: [],
  postings: [
    { account: "Assets:Cash", units: { number, currency } },
    { account: "Equity:Opening", units: { number: `-${number}`, currency } },
  ],
});

jest.mock("@/foundation/rustledger/loader", () => ({
  loadRustledger: async () => ({
    Ledger: {
      fromFiles: () => ({
        isValid: () => true,
        getErrors: () => [],
        getOptions: () =>
          ({ title: null, operating_currencies: [] }) as LedgerOptions,
        getDirectives: () => [] as DirectiveJson[],
        expandPads: () => ({
          directives: directives(),
          padding_transactions: [
            padding("100.00", "USD"),
            padding("5.00", "EUR"),
          ],
          errors: [],
        }),
        directiveCount: () => directives().length,
        free: () => undefined,
      }),
    },
  }),
}));

jest.mock("@/foundation/clients/load-cached-ledger-file-map", () => ({
  loadCachedFileMapForRepo: jest.fn(),
}));

import { loadCachedFileMapForRepo } from "@/foundation/clients/load-cached-ledger-file-map";
import {
  clearLedgerSnapshotCache,
  parseLedgerFilesInProcess,
} from "@/foundation/rustledger/engine";
import { LedgerJournalService } from "@/features/ledger/service/ledger-journal-service";

const PAD_LINES = [
  "2020-01-04 pad Assets:Cash Equity:Opening",
  '  memo: "opening from statement"',
  '  ref: "00123"',
  "  count: 3",
  "  when: 2020-01-02",
  "  fee: 2.50 USD",
  "  flagged: TRUE",
];
const source = (padLines: string[], balanceMeta: string[]) =>
  [
    "2020-01-01 open Assets:Cash",
    "2020-01-01 open Assets:Cash:Sub",
    "2020-01-01 open Equity:Opening",
    ...padLines,
    "2020-01-05 balance Assets:Cash:Sub 100.00 USD",
    ...balanceMeta,
    "2020-01-05 balance Assets:Cash 5.00 EUR",
    "2020-01-06 balance Assets:Cash 100.00 USD",
    '  statement: "later"',
    "",
  ].join("\n");
const SOURCE = source(PAD_LINES, ['  statement: "jan"']);

const paddingOf = (stream: readonly DirectiveJson[], currency: string) =>
  stream.find(
    (directive) =>
      directive.type === "transaction" &&
      directive.postings[0]?.units?.currency === currency,
  ) as Extract<DirectiveJson, { type: "transaction" }>;

describe("a padding transaction's metadata", () => {
  beforeEach(() => {
    clearLedgerSnapshotCache();
    mockPadMeta = PAD_META;
    mockBalanceMeta = { statement: "jan" };
  });

  it("is a copy of its pad's, in the order the pad writes it", async () => {
    const { directives: stream } = await parseLedgerFilesInProcess(
      { "main.bean": SOURCE },
      "main.bean",
    );
    const pad = stream.find((directive) => directive.type === "pad")!;
    for (const currency of ["USD", "EUR"]) {
      const generated = paddingOf(stream, currency);
      expect(generated.meta).toEqual(PAD_META);
      expect(generated.meta).not.toBe(pad.meta);
      expect(Object.keys(generated.meta!)).toEqual([
        "memo",
        "ref",
        "count",
        "when",
        "fee",
        "flagged",
      ]);
    }
    // A quoted number stays the string the pad holds (w31-routine/179).
    expect(paddingOf(stream, "USD").meta!.ref).toBe("00123");
  });

  it("gives each posting the meta of the balance that drew it", async () => {
    const { directives: stream } = await parseLedgerFilesInProcess(
      { "main.bean": SOURCE },
      "main.bean",
    );
    // The first USD balance after the pad, on a child account; the later
    // one on the pad's own account draws nothing.
    const [cash, equity] = paddingOf(stream, "USD").postings;
    expect(cash!.meta).toEqual({ statement: "jan" });
    expect(equity!.meta).toEqual({ statement: "jan" });
    expect(cash!.meta).not.toBe(equity!.meta);
    // The EUR balance has no metadata: the engine's postings stay as they are.
    for (const posting of paddingOf(stream, "EUR").postings) {
      expect(posting.meta).toBeUndefined();
    }
  });

  it("stays the engine's where the pad and balance carry none", async () => {
    mockPadMeta = undefined;
    mockBalanceMeta = undefined;
    const { directives: stream } = await parseLedgerFilesInProcess(
      { "main.bean": source([PAD_LINES[0]!], []) },
      "main.bean",
    );
    const generated = paddingOf(stream, "USD");
    expect(generated.meta).toBeUndefined();
    for (const posting of generated.postings) {
      expect(posting.meta).toBeUndefined();
    }
  });

  describe("in the journal", () => {
    const journal = () =>
      new LedgerJournalService(
        { getPublicApiClient: jest.fn() } as never,
        {} as never,
      );
    const read = (filter?: string) =>
      journal().getJournal({
        ledgerId: "synthetic/pad-meta",
        userId: undefined,
        query: { filter, limit: 50 },
      });

    beforeEach(() => {
      (loadCachedFileMapForRepo as jest.Mock).mockResolvedValue({
        files: { "main.bean": SOURCE },
        entryPoint: "main.bean",
        repoPaths: ["main.bean"],
        managedPrices: [],
        managedPricePaths: [],
      });
    });

    it("shows the pad's metadata on the padding row", async () => {
      const { data } = await read();
      const row = data.find(
        (item) =>
          item.flag === "P" && /100\.00 USD/.test(String(item.narration)),
      )!;
      expect(row.meta).toEqual({
        memo: "opening from statement",
        ref: "00123",
        count: "3",
        when: "2020-01-02",
        fee: "2.50 USD",
        flagged: true,
      });
      expect(
        (row.postings as { meta: unknown }[]).map((posting) => posting.meta),
      ).toEqual([{ statement: "jan" }, { statement: "jan" }]);
    });

    it("finds the pad and its padding by the pad's metadata", async () => {
      const { total, data } = await read('memo:"opening from"');
      expect(total).toBe(3);
      expect(data.map((item) => item.directive_type).sort()).toEqual([
        "Pad",
        "Transaction",
        "Transaction",
      ]);
    });

    it("finds the padding by the balance's metadata on its postings", async () => {
      const { data } = await read('any(statement:"jan")');
      expect(data.map((item) => [item.directive_type, item.flag])).toEqual([
        ["Transaction", "P"],
      ]);
    });
  });
});
