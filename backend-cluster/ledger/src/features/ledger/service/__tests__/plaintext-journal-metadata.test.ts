import { loadCachedFileMapForRepo } from "@/foundation/clients/load-cached-ledger-file-map";
import { LedgerJournalService } from "@/features/ledger/service/ledger-journal-service";
import type { DirectiveJson } from "@rustledger/wasm";

// The WASM engine cannot boot under jest: the parse is scripted with what the
// engine's wire returns (every number and date in metadata as text), and what
// is under test is how the export writes those values back.
// `verify:rustledger` re-checks the exported text through the live engine.
jest.mock("@/foundation/clients/load-cached-ledger-file-map", () => ({
  loadCachedFileMapForRepo: jest.fn(),
}));
jest.mock("@/foundation/rustledger", () => {
  const actual = jest.requireActual("@/foundation/rustledger");
  return { ...actual, parseLedgerFiles: jest.fn() };
});

import { parseLedgerFiles } from "@/foundation/rustledger";

const SOURCE = [
  'option "operating_currency" "USD"',
  '2026-01-01 open Assets:Broker QAFX "NONE"',
  '  account-no: "0042"',
  "",
  '2026-11-30 * "qa" "metadata export probe"',
  '  invoice: "00123"',
  '  due: "2026-03-01"',
  '  ref: "1.50"',
  '  posted: "0000-00-00"',
  '  closing: "2026-02-30"',
  "  months: 3",
  "  effective: 2025-03-01",
  '  label: "1,000"',
  "  Expenses:Food:Coffee  5.00 USD",
  '    po: "0007"',
  "  Assets:Cash",
  "",
].join("\n");

/** What the engine's parse of SOURCE returns: every value is text. */
const PARSED: DirectiveJson[] = [
  {
    type: "open",
    date: "2026-01-01",
    account: "Assets:Broker",
    currencies: ["QAFX"],
    booking: "NONE",
    meta: { "account-no": "0042" },
  } as DirectiveJson,
  {
    type: "transaction",
    date: "2026-11-30",
    flag: "*",
    payee: "qa",
    narration: "metadata export probe",
    tags: [],
    links: [],
    meta: {
      invoice: "00123",
      due: "2026-03-01",
      ref: "1.50",
      posted: "0000-00-00",
      closing: "2026-02-30",
      months: "3",
      effective: "2025-03-01",
      label: "1,000",
    },
    postings: [
      {
        account: "Expenses:Food:Coffee",
        units: { number: "5.00", currency: "USD" },
        meta: { po: "0007" },
      },
      { account: "Assets:Cash", units: { number: "-5.00", currency: "USD" } },
    ],
  } as DirectiveJson,
];

// w31-routine/414: a value written as a tag is the str after its `#` in stock, and
// the engine's parse gives that text. This ledger quotes no such value, so
// only the tags can tell the export to quote it.
const TAGGED = [
  '2026-12-03 * "qa" "tag-valued metadata probe"',
  "  ref: #20261206",
  "  day: #2026-12-03",
  "  word: #trip",
  "  months: 3",
  "  Expenses:Food:Coffee  1.00 USD",
  "    po: #0007",
  "  Assets:Cash",
  "",
].join("\n");

const TAGGED_PARSED: DirectiveJson[] = [
  {
    type: "transaction",
    date: "2026-12-03",
    flag: "*",
    payee: "qa",
    narration: "tag-valued metadata probe",
    tags: [],
    links: [],
    meta: { ref: "20261206", day: "2026-12-03", word: "trip", months: "3" },
    postings: [
      {
        account: "Expenses:Food:Coffee",
        units: { number: "1.00", currency: "USD" },
        meta: { po: "0007" },
      },
      { account: "Assets:Cash", units: { number: "-1.00", currency: "USD" } },
    ],
  } as DirectiveJson,
];

const exportOf = async (source: string, directives = PARSED) => {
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
  ).plaintextJournal({ ledgerId: "alice/main", userId: undefined });
  return content;
};

// w31-routine/257: the export guessed that every number- or date-shaped metadata
// string was a number or a date, so `invoice: "00123"` came back as the
// number 123 and `posted: "0000-00-00"` failed stock's bean-check.
describe("plaintextJournal metadata", () => {
  it("keeps a value the ledger quotes quoted", async () => {
    const content = await exportOf(SOURCE);
    expect(content).toContain('  invoice: "00123"\n');
    expect(content).toContain('  due: "2026-03-01"\n');
    expect(content).toContain('  ref: "1.50"\n');
    expect(content).toContain('    po: "0007"\n');
    // The booking open the header keeps reads the source too.
    expect(content).toContain('  account-no: "0042"\n');
  });

  it("keeps a bare number or date bare", async () => {
    const content = await exportOf(SOURCE);
    expect(content).toContain("  months: 3\n");
    expect(content).toContain("  effective: 2025-03-01\n");
    expect(content).toContain('  label: "1,000"\n');
  });

  it("quotes a date-shaped value that is no calendar day", async () => {
    // Without the source's quotes to go on, the guess must still not write
    // text stock refuses.
    const content = await exportOf(
      SOURCE.replace('"0000-00-00"', "x").replace('"2026-02-30"', "x"),
    );
    expect(content).toContain('  posted: "0000-00-00"\n');
    expect(content).toContain('  closing: "2026-02-30"\n');
  });

  it("quotes a number- or date-shaped value written as a tag", async () => {
    const content = await exportOf(TAGGED, TAGGED_PARSED);
    expect(content).toContain('  ref: "20261206"\n');
    expect(content).toContain('  day: "2026-12-03"\n');
    expect(content).toContain('    po: "0007"\n');
    expect(content).toContain('  word: "trip"\n');
    expect(content).toContain("  months: 3\n");
  });

  it("guesses as before for a ledger that quotes no such value", async () => {
    const content = await exportOf('option "operating_currency" "USD"\n');
    expect(content).toContain("  invoice: 00123\n");
    expect(content).toContain("  due: 2026-03-01\n");
    expect(content).toContain('  posted: "0000-00-00"\n');
  });
});
