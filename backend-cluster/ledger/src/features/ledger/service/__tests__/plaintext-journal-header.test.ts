import { loadCachedFileMapForRepo } from "@/foundation/clients/load-cached-ledger-file-map";
import { LedgerJournalService } from "@/features/ledger/service/ledger-journal-service";
import type { DirectiveJson } from "@rustledger/wasm";

// The WASM engine cannot boot under jest: the parse is scripted, and what is
// under test is the header the export writes from the entry file's options
// and the parsed `open` directives. `verify:rustledger` re-checks the exported
// text through the live engine.
jest.mock("@/foundation/clients/load-cached-ledger-file-map", () => ({
  loadCachedFileMapForRepo: jest.fn(),
}));
jest.mock("@/foundation/rustledger", () => {
  const actual = jest.requireActual("@/foundation/rustledger");
  return { ...actual, parseLedgerFiles: jest.fn() };
});

import { parseLedgerFiles } from "@/foundation/rustledger";

const open = (account: string, booking?: string) =>
  ({
    type: "open",
    date: "2026-11-01",
    account,
    currencies: booking ? ["QAFX"] : [],
    ...(booking ? { booking } : {}),
  }) as DirectiveJson;
const sale = {
  type: "transaction",
  date: "2026-11-04",
  flag: "*",
  narration: "sell",
  tags: [],
  links: [],
  postings: [
    { account: "Assets:Broker", units: { number: "-1", currency: "QAFX" } },
    { account: "Assets:Cash" },
  ],
} as unknown as DirectiveJson;

const exportOf = async (
  source: string,
  directives: DirectiveJson[],
  query?: { limit?: number; offset?: number },
) => {
  (loadCachedFileMapForRepo as jest.Mock).mockResolvedValue({
    files: { "main.bean": source },
    entryPoint: "main.bean",
    repoPaths: ["main.bean"],
    managedPrices: [],
    managedPricePaths: [],
  });
  (parseLedgerFiles as jest.Mock).mockResolvedValue({
    directives,
    errors: [],
    options: { title: "Books", operating_currencies: ["USD"] },
  });
  const { content } = await new LedgerJournalService(
    { getPublicApiClient: jest.fn() } as never,
    {} as never,
  ).plaintextJournal({ ledgerId: "alice/main", userId: undefined, query });
  return content;
};

const DEFAULT_HEADER = `;; -*- mode: org; mode: beancount; -*-

option "title" "Books - Journal Export"

option "operating_currency" "USD"

option "name_assets" "Assets"
option "name_liabilities" "Liabilities"
option "name_equity" "Equity"
option "name_income" "Income"
option "name_expenses" "Expenses"
plugin "beancount.plugins.auto_accounts"

`;

// w31-routine/175: the header wrote the title, the operating currencies and the root
// names only, so a ledger that checks clean exported text stock bean-check
// refused: a transaction balanced within the ledger's tolerance came back
// unbalanced, and a reduction booked NONE came back as a lot match that fails.
describe("plaintextJournal header", () => {
  it("is unchanged for a ledger on Beancount's defaults", async () => {
    const content = await exportOf('option "operating_currency" "USD"\n', [
      open("Assets:Cash"),
      sale,
    ]);
    expect(content.startsWith(`${DEFAULT_HEADER}2026-11-04 * "sell"`)).toBe(
      true,
    );
  });

  it("writes the tolerance and booking options the entry file sets", async () => {
    const source = [
      'option "operating_currency" "USD"',
      'option "booking_method" "NONE"',
      'option "inferred_tolerance_default" "*:0.001"',
      'option "inferred_tolerance_default" "USD:0.05"',
      'option "inferred_tolerance_multiplier" "1.2"',
      'option "infer_tolerance_from_cost" "TRUE"',
      "",
    ].join("\n");
    const content = await exportOf(source, [sale]);
    expect(content).toContain(
      [
        'option "name_expenses" "Expenses"',
        'option "booking_method" "NONE"',
        'option "inferred_tolerance_default" "*:0.001"',
        'option "inferred_tolerance_default" "USD:0.05"',
        'option "tolerance_multiplier" "1.2"',
        'option "infer_tolerance_from_cost" "TRUE"',
        'plugin "beancount.plugins.auto_accounts"',
      ].join("\n"),
    );
  });

  it("keeps the open of an account that names its booking method, on every page", async () => {
    const directives = [
      open("Assets:Cash"),
      open("Assets:Broker", "NONE"),
      sale,
      { ...sale, date: "2026-11-05", narration: "sell again" } as DirectiveJson,
    ];
    for (const offset of [0, 1]) {
      const content = await exportOf("", directives, { limit: 1, offset });
      expect(content).toContain(
        'plugin "beancount.plugins.auto_accounts"\n\n2026-11-01 open Assets:Broker',
      );
      expect(content).toMatch(/open Assets:Broker +QAFX "NONE"\n\n2026-11-0/);
      expect(content).not.toContain("open Assets:Cash");
    }
  });
});
