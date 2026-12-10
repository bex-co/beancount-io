import type { DirectiveJson } from "@rustledger/wasm";
import { loadCachedFileMapForRepo } from "@/foundation/clients/load-cached-ledger-file-map";
import { parseLedgerFiles } from "@/foundation/rustledger";
import { LedgerJournalService } from "../ledger-journal-service";

/**
 * w31-routine/426: a ledger that sets `custom "fava-option"
 * "account-journal-include-children" "false"` still got every sub-account's
 * entries in its account journal when the caller left `with_children` out,
 * while Fava 1.31's account report and the dashboard listed none. Omitted, the
 * option now decides (Fava's `true` when unset); an explicit value still wins.
 */
jest.mock("@/foundation/clients/load-cached-ledger-file-map", () => ({
  loadCachedFileMapForRepo: jest.fn(),
}));
jest.mock("@/foundation/rustledger", () => ({
  ...jest.requireActual("@/foundation/rustledger"),
  parseLedgerFiles: jest.fn(),
}));

type Posting = Extract<DirectiveJson, { type: "transaction" }>["postings"][0];
const factory = { getPublicApiClient: jest.fn().mockResolvedValue({}) };

const open = (account: string): DirectiveJson => ({
  type: "open",
  date: "2026-01-01",
  account,
  currencies: [],
});
const usd = (account: string, number: string): Posting => ({
  account,
  units: { number, currency: "USD" },
});
const spend = (date: string, account: string): DirectiveJson => ({
  type: "transaction",
  date,
  flag: "*",
  narration: "synthetic",
  tags: [],
  links: [],
  postings: [usd(account, "10.00"), usd("Assets:Cash", "-10.00")],
});
const option = (value: string): DirectiveJson => ({
  type: "custom",
  date: "2026-01-01",
  custom_type: "fava-option",
  values: [
    { type: "string", value: "account-journal-include-children" },
    { type: "string", value },
  ],
});

/** `Expenses:Food` itself is never opened: every entry is a sub-account's. */
const FOOD: DirectiveJson[] = [
  ...[
    "Assets:Cash",
    "Expenses:Food:Groceries",
    "Expenses:Food:Restaurants",
  ].map(open),
  spend("2026-01-02", "Expenses:Food:Groceries"),
  spend("2026-01-03", "Expenses:Food:Restaurants"),
];

function configure(directives: DirectiveJson[]) {
  jest.mocked(loadCachedFileMapForRepo).mockResolvedValue({
    files: { "main.bean": 'option "operating_currency" "USD"\n' },
    entryPoint: "main.bean",
    repoPaths: ["main.bean"],
    sourceFiles: ["main.bean"],
    managedPrices: [],
    managedPricePaths: [],
    ref: "HEAD",
  });
  jest.mocked(parseLedgerFiles).mockResolvedValue({
    valid: true,
    errors: [],
    options: { operating_currencies: ["USD"], title: null },
    directives,
    directiveCount: directives.length,
  });
}

async function foodJournal(withChildren?: boolean) {
  const { total, with_children } = await new LedgerJournalService(
    factory as never,
    {} as never,
  ).getAccountJournal({
    ledgerId: "synthetic/food",
    userId: "synthetic-user",
    query: {
      account: "Expenses:Food",
      ...(withChildren === undefined ? {} : { with_children: withChildren }),
    },
  });
  return { total, with_children };
}

beforeEach(() => jest.clearAllMocks());

describe("an omitted with_children follows account-journal-include-children (w31-routine/426)", () => {
  it("leaves the sub-accounts out on a ledger that sets it false", async () => {
    configure([...FOOD, option("false")]);

    expect(await foodJournal()).toEqual({ total: 0, with_children: false });
  });

  it.each([
    ["sets it true", [...FOOD, option("true")]],
    ["does not set it", FOOD],
  ])("lists the sub-accounts on a ledger that %s", async (_, directives) => {
    configure(directives);

    // The two opens and the two transactions on the sub-accounts.
    expect(await foodJournal()).toEqual({ total: 4, with_children: true });
  });

  it("reads Fava's last declaration, case-insensitively", async () => {
    configure([...FOOD, option("false"), option("TRUE")]);
    expect(await foodJournal()).toEqual({ total: 4, with_children: true });

    configure([...FOOD, option("true"), option("no")]);
    expect(await foodJournal()).toEqual({ total: 0, with_children: false });
  });

  it("lets an explicit with_children override the option either way", async () => {
    configure([...FOOD, option("false")]);
    expect(await foodJournal(true)).toEqual({ total: 4, with_children: true });

    configure([...FOOD, option("true")]);
    expect(await foodJournal(false)).toEqual({
      total: 0,
      with_children: false,
    });

    configure(FOOD);
    expect(await foodJournal(false)).toEqual({
      total: 0,
      with_children: false,
    });
  });
});
