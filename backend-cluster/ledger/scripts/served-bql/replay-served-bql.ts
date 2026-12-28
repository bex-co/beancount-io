/**
 * Replays what the hosted MCP surface tells an agent about BQL (w23-routine/m40).
 *
 * backend-v2 serves a `runBqlQuery` description that lists columns and
 * statement forms, and prompts that name expressions ("use `sum(weight)`")
 * or spell out a whole `SELECT`.
 * An agent acts on those words, so each one has to run. The claims are
 * extracted from the served text by backend-v2's `served-bql-claims.test.ts`,
 * which keeps this directory's `served-bql-claims.json` equal to them; this
 * replays that list through the same service the API uses, on an in-memory
 * ledger, and fails when the engine refuses one (`SELECT change` was served
 * once and the engine has no such column, w1/226).
 *
 * It also checks the figures a playbook promises: the spending total over an
 * `@`-priced charge is one currency (w1/230), and the close's business queries
 * give the period-end balances, movements and days open (w2/144).
 *
 * The list's `bankImportLookup` is not served: it is the query a hosted bank
 * import asks before it writes, and it has to find the entry an earlier import
 * wrote (w2/146).
 */
import { deepStrictEqual } from "node:assert";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { LedgerShellService } from "@/features/ledger/service/ledger-shell-service";
import { singleFileRepoFactory } from "../single-file-repo";

type Claims = {
  columns: string[];
  expressions: string[];
  forms: string[];
  queries: string[];
  bankImportLookup: string;
};

/** A ledger with a charge in a second currency, priced with `@`. */
const SERVED_BQL_LEDGER = `option "operating_currency" "USD"

2026-01-01 open Assets:Bank:Checking USD,EUR
2026-01-01 open Expenses:Food USD
2026-01-01 open Expenses:Travel EUR,USD
2026-01-01 open Equity:Opening USD

2026-01-02 * "Opening"
  Assets:Bank:Checking   1000.00 USD
  Equity:Opening        -1000.00 USD

2026-03-05 * "Groceries"
  Expenses:Food    42.50 USD
  Assets:Bank:Checking

2026-04-10 * "Train in Europe" "ticket"
  Expenses:Travel   80.00 EUR @ 1.09 USD
  Assets:Bank:Checking  -87.20 USD
`;

/** Business books for March 2026, with one invoice paid after the period. */
const BUSINESS_LEDGER = `option "operating_currency" "USD"

2026-01-01 open Assets:Checking
2026-01-01 open Assets:Debtors
2026-01-01 open Liabilities:AccountsPayable
2026-01-01 open Liabilities:SalesTax
2026-01-01 open Equity:OwnerContributions
2026-01-01 open Income:Consulting
2026-01-01 open Expenses:Supplies

2026-01-20 * "Northwind LLC" "Invoice INV-7"
  invoice: "INV-7"
  client: "northwind"
  due: 2026-02-19
  Assets:Debtors             1150.00 USD
  Income:Consulting

2026-02-10 * "Contoso" "Invoice 8, its number unquoted"
  invoice: 8
  due: 2026-04-11
  Assets:Debtors              440.00 USD
  Income:Consulting          -400.00 USD
  Liabilities:SalesTax        -40.00 USD

2026-03-04 * "Ink Co" "Bill 88, no due date"
  bill: "ink-co:88"
  Expenses:Supplies           325.00 USD
  Liabilities:AccountsPayable

2026-03-15 * "Contoso" "Part payment"
  invoice: "8"
  Assets:Checking             140.00 USD
  Assets:Debtors

2026-03-20 * "Tax office" "Sales tax"
  Liabilities:SalesTax         15.00 USD
  Assets:Checking

2026-03-31 * "Owner" "Cash put in"
  Assets:Checking             800.00 USD
  Equity:OwnerContributions

2026-04-05 * "Northwind LLC" "Paid after the period"
  invoice: "INV-7"
  Assets:Checking            1150.00 USD
  Assets:Debtors
`;

/** What a hosted bank import wrote: its `import-id` is on the transaction. */
const BANK_IMPORT_LEDGER = `2026-01-01 open Assets:Bank:Checking USD
2026-01-01 open Expenses:Food USD

2026-06-03 * "Coffee Shop"
  import-id: "plaid:held"
  Assets:Bank:Checking  -12.40 USD
  Expenses:Food          12.40 USD

2026-06-04 * "Bakery"
  import-id: "plaid:other"
  Assets:Bank:Checking   -3.10 USD
  Expenses:Food           3.10 USD
`;

/** What the agent puts in place of a served query's `<placeholders>`. */
const MARCH = {
  start: "2026-03-01",
  "period-end": "2026-03-31",
  "day-after": "2026-04-01",
  key: "invoice",
  accounts:
    "'Assets:Debtors', 'Liabilities:AccountsPayable', 'Liabilities:SalesTax', 'Equity:OwnerContributions'",
};

/** A served query as an agent runs it. One it cannot fill in is an error. */
function bind(query: string, values: Record<string, string> = MARCH): string {
  return query.replace(/<([a-z-]+)>/g, (placeholder, name: string) => {
    const value = values[name];
    if (value === undefined)
      throw new Error(`nothing to put in place of ${placeholder}`);
    return value;
  });
}

const shellOver = (ledger: string) =>
  new LedgerShellService(singleFileRepoFactory(ledger) as never, {} as never);
const service = shellOver(SERVED_BQL_LEDGER);
const businessService = shellOver(BUSINESS_LEDGER);

async function run(query: string, over = service) {
  const result = await over.queryShell({
    ledgerId: "served/bql",
    userId: undefined,
    query,
  });
  if (!result.table) throw new Error("the engine answered without a table");
  return result.table;
}

/** The close playbook's business figures as of 2026-03-31 (w2/144). */
async function verifyBusinessClose({ queries }: Claims): Promise<void> {
  const rows = async (column: string, values: Partial<typeof MARCH> = {}) => {
    const served = queries.filter((query) => query.includes(column));
    if (served.length !== 1)
      throw new Error(`${served.length} served queries hold "${column}", not 1`);
    return (
      await run(bind(served[0], { ...MARCH, ...values }), businessService)
    ).rows;
  };

  // Account, currency, opening, debits, credits, closing.
  deepStrictEqual(await rows("AS closing"), [
    ["Assets:Debtors", "USD", "1590.00", "0", "-140.00", "1450.00"],
    ["Equity:OwnerContributions", "USD", "0", "0", "-800.00", "-800.00"],
    ["Liabilities:AccountsPayable", "USD", "0", "0", "-325.00", "-325.00"],
    ["Liabilities:SalesTax", "USD", "-40.00", "15.00", "0", "-25.00"],
  ]);
  // Account, document, party, issued, due, days outstanding, days past due,
  // open, currency. The invoice paid in April was open on 31 March, and an
  // unquoted number is the invoice its quoted payment names.
  deepStrictEqual(
    await rows("AS days_past_due", { accounts: "'Assets:Debtors'" }),
    [
      ["Assets:Debtors", "INV-7", "northwind", "2026-01-20", "2026-02-19", 70, 40, "1150.00", "USD"],
      ["Assets:Debtors", "8", "Contoso", "2026-02-10", "2026-04-11", 49, -11, "300.00", "USD"],
    ],
  );
  deepStrictEqual(
    await rows("AS days_past_due", {
      key: "bill",
      accounts: "'Liabilities:AccountsPayable'",
    }),
    [
      ["Liabilities:AccountsPayable", "ink-co:88", "Ink Co", "2026-03-04", null, 27, null, "-325.00", "USD"],
    ],
  );
  // Date, account, payee, narration, number, currency, other accounts.
  deepStrictEqual(
    await rows("other_accounts WHERE", {
      accounts: "'Equity:OwnerContributions'",
    }),
    [
      ["2026-03-31", "Equity:OwnerContributions", "Owner", "Cash put in", "-800.00", "USD", "Assets:Checking"],
    ],
  );
}

/** The statement each claim stands for. */
function statementsFor(claims: Claims): string[] {
  return [
    ...claims.columns.map((column) => `SELECT ${column} LIMIT 1`),
    ...claims.expressions.map((expression) => `SELECT ${expression}`),
    ...claims.forms,
    ...claims.queries.map((query) => bind(query)),
  ];
}

export async function verifyServedBql(): Promise<void> {
  const claims = JSON.parse(
    readFileSync(join(__dirname, "served-bql-claims.json"), "utf8"),
  ) as Claims;
  const statements = statementsFor(claims);
  if (statements.length === 0) {
    throw new Error("served-bql-claims.json holds no claims to replay");
  }

  const refused: string[] = [];
  for (const statement of statements) {
    try {
      await run(statement);
    } catch (error) {
      refused.push(
        `  ${statement}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
  if (refused.length > 0) {
    throw new Error(
      `the engine refuses ${refused.length} of ${statements.length} BQL claims the MCP surface serves:\n${refused.join("\n")}`,
    );
  }

  // The spending playbook's total: one currency over a charge priced with `@`.
  const spending = await run(
    "SELECT sum(weight) WHERE account ~ '^Expenses:' AND year = 2026",
  );
  const cells = JSON.stringify(spending.rows);
  if (!cells.includes("USD") || cells.includes("EUR")) {
    throw new Error(
      `the spending total is not one USD figure: ${cells} (served as "use sum(weight)")`,
    );
  }

  await verifyBusinessClose(claims);

  // Asked about `held` and `new`, the ledger names the one it holds, once.
  const imported = await run(
    claims.bankImportLookup,
    shellOver(BANK_IMPORT_LEDGER),
  );
  deepStrictEqual(imported.rows, [["plaid:held"]]);

  console.log(
    `✓ the engine runs all ${statements.length} BQL claims the MCP surface serves, the spending total is one currency, the close's business figures hold, and a bank import finds what the ledger holds`,
  );
}
