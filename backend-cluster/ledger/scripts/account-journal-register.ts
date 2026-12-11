/**
 * The account journal read as a register (`register`), on the live engine
 * through the real service (w31-routine/483). The hosted register reads this
 * journal, which is Fava's, and missed two rules `bea report register`
 * follows: a time window's opening summaries counted their plugs, and the last
 * row was valued on its own date, short of the trial balance once a quote
 * moved. The figures are `bea` 0.5.0's for the same text: one
 * `Equity:Opening-Balances` row at -1,000.00 under `-t 2024-03` (Fava 1.31's
 * `account_journal` lists four, through -5,500.00), and a closing row dated
 * 2026-11-20 at 150.00 USD, the trial balance's figure, after a 100.00 USD
 * last row. Without `register` the journal stays Fava's.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import { LedgerJournalService } from "@/features/ledger/service/ledger-journal-service";
import { LedgerFinanceService } from "@/features/ledger/service/ledger-finance-service";
import { singleFileRepoFactory } from "./single-file-repo";

/** w1/279's ledger, `bea`'s summarization-plug regression. */
const SUMMARIZED = [
  'option "operating_currency" "USD"',
  "2024-01-01 open Assets:Bank:Checking USD",
  "2024-01-01 open Liabilities:Card USD",
  "2024-01-01 open Income:Salary USD",
  "2024-01-01 open Expenses:Rent USD",
  "2024-01-01 open Expenses:Food USD",
  "2024-01-01 open Equity:Opening-Balances USD",
  '2024-01-01 * "Opening"',
  "  Assets:Bank:Checking  1000.00 USD",
  "  Equity:Opening-Balances",
  '2024-01-15 * "Employer" "Salary Jan"',
  "  Assets:Bank:Checking  3000.00 USD",
  "  Income:Salary",
  '2024-01-20 * "Cafe" "Lunch"',
  "  Expenses:Food  12.50 USD",
  "  Liabilities:Card",
  '2024-02-01 * "Landlord" "Rent Feb"',
  "  Expenses:Rent  1500.00 USD",
  "  Assets:Bank:Checking",
  '2024-02-15 * "Employer" "Salary Feb"',
  "  Assets:Bank:Checking  3000.00 USD",
  "  Income:Salary",
  '2024-03-01 * "Landlord" "Rent Mar"',
  "  Expenses:Rent  1500.00 USD",
  "  Assets:Bank:Checking",
  "",
].join("\n");

/** The note's part 1: bought at 10.00 USD, quoted 15.00 USD later. */
const QUOTED = [
  'option "operating_currency" "USD"',
  "2026-11-01 open Assets:Broker",
  "2026-11-01 open Assets:Cash USD",
  "2026-11-02 price QA 10.00 USD",
  '2026-11-03 * "buy"',
  "  Assets:Broker  10 QA {10.00 USD}",
  "  Assets:Cash  -100.00 USD",
  "2026-11-20 price QA 15.00 USD",
  "",
].join("\n");

async function register(
  source: string,
  account: string,
  query: { time?: string; conversion: string; register?: boolean },
) {
  const result = await new LedgerJournalService(
    singleFileRepoFactory(source) as never,
    {} as never,
  ).getAccountJournal({
    ledgerId: `synthetic/register-${account.replaceAll(":", "-")}`,
    userId: undefined,
    query: {
      account,
      with_children: true,
      directiveTypes: ["Transaction", "Balance"] as never,
      limit: 1000,
      ...query,
    },
  });
  return {
    balances: [...result.items].reverse().map((row) => row.balance),
    closing: result.closing,
  };
}

type Tree = { account: string; balance_children: Record<string, string>; children: Tree[] };

const find = (tree: Tree, account: string): Tree | undefined =>
  tree.account === account
    ? tree
    : tree.children.map((child) => find(child, account)).find(Boolean);

export async function verifyAccountJournalRegister(): Promise<void> {
  deepStrictEqual(
    await register(SUMMARIZED, "Equity:Opening-Balances", {
      time: "2024-03",
      conversion: "USD",
      register: true,
    }),
    { balances: [{ USD: "-1000.00" }], closing: null },
    "register (w31-routine/483): the opening-balances register lists its own opening alone, as bea does",
  );
  deepStrictEqual(
    (
      await register(SUMMARIZED, "Equity", {
        time: "2024-03",
        conversion: "USD",
        register: true,
      })
    ).balances,
    [{ USD: "-4487.50" }, { USD: "-5487.50" }],
    "register (w31-routine/483): an equity register lists each account's own opening, as bea does",
  );
  deepStrictEqual(
    (
      await register(SUMMARIZED, "Equity:Opening-Balances", {
        time: "2024-03",
        conversion: "USD",
      })
    ).balances,
    [
      { USD: "-5500.00" },
      { USD: "-1012.50" },
      { USD: "-1012.50" },
      { USD: "-1000.00" },
    ],
    "account journal (w31-routine/483): without register it stays Fava 1.31's",
  );

  const trial = (await new LedgerFinanceService(
    singleFileRepoFactory(QUOTED) as never,
    {} as never,
  ).getTrialBalance({
    ledgerId: "synthetic/register-trial",
    userId: undefined,
    conversion: "USD",
  } as never)) as unknown as { assets_hierarchy_data: Tree };
  const figure = find(trial.assets_hierarchy_data, "Assets:Broker")?.balance_children;
  for (const conversion of ["USD", "at_value"]) {
    deepStrictEqual(
      await register(QUOTED, "Assets:Broker", { conversion, register: true }),
      {
        balances: [{ USD: "100.00" }],
        closing: { date: "2026-11-20", balance: figure },
      },
      `register (w31-routine/483): under ${conversion} it closes at the trial balance's ${JSON.stringify(figure)}`,
    );
  }
  for (const conversion of ["units", "at_cost"]) {
    deepStrictEqual(
      (await register(QUOTED, "Assets:Broker", { conversion, register: true }))
        .closing,
      null,
      `register (w31-routine/483): no closing row under ${conversion}`,
    );
  }
  console.log(
    "✓ a register counts a window's opening summaries without their plugs and closes at the trial balance's valuation (w31-routine/483)",
  );
}
