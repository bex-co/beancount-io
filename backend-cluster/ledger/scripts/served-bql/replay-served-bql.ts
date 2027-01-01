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
 * `@`-priced charge is one currency (w1/230), the close lists each commodity an
 * account holds and has asserted (w1/670), and its business queries give the
 * period-end balances, movements and days open (w2/144).
 *
 * The rest of the list is not served: backend-v2 asks it itself, and its unit
 * tests mock the answers. `bankImportLookup` is what a hosted bank import asks
 * before it writes, and it has to find the entry an earlier import wrote
 * (w2/146). `bankImportLookalikes` is how it finds the entries that a staged row looks
 * like (w31-routine/779). `bankImportJournal` is what it asks the journal where BQL gives
 * no answer, and has to find the same (w31-routine/781). `holdings` and `accountEntryCounts` are what the hosted holdings and
 * account list are built from.
 */
import { deepStrictEqual, rejects } from "node:assert";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { LedgerJournalService } from "@/features/ledger/service/ledger-journal-service";
import { LedgerShellService } from "@/features/ledger/service/ledger-shell-service";
import { DirectiveType } from "@/foundation/ledger-api-types";
import { singleFileRepoFactory } from "../single-file-repo";

type Claims = {
  columns: string[];
  expressions: string[];
  forms: string[];
  queries: string[];
  bankImportLookup: string;
  bankImportLookalikes: string;
  bankImportJournal: Record<"imported" | "lookalikes", object>;
  holdings: { lots: string; prices: string; priceCurrencies: string };
  accountEntryCounts: string;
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

/**
 * What a hosted bank import wrote: its `import-id` is on the transaction, and a
 * charge that was pending has the flag `!`.
 */
const BANK_IMPORT_LEDGER = `2026-01-01 open Assets:Bank:Checking USD
2026-01-01 open Expenses:Food USD

2026-06-03 ! "Coffee Shop"
  import-id: "plaid:held"
  Assets:Bank:Checking  -12.40 USD
  Expenses:Food          12.40 USD

2026-06-04 * "Bakery"
  import-id: "plaid:other"
  Assets:Bank:Checking   -3.10 USD
  Expenses:Food           3.10 USD
`;

/** What a hosted bank import compares its rows with, and an entry on each side of the days. */
const BANK_LOOKALIKES_LEDGER = `2026-01-01 open Assets:Bank:Checking USD
2026-01-01 open Assets:银行 USD
2026-01-01 open Expenses:Food USD

2026-06-03 * "The day before"
  Assets:Bank:Checking  -1.00 USD
  Expenses:Food

2026-06-04 * "By hand"
  Expenses:Food  3.1 USD
  Assets:Bank:Checking

2026-06-05 * "Split" ""
  Assets:Bank:Checking  -5.00 USD
  Assets:Bank:Checking  -5.00 USD
  Expenses:Food  10.00 USD

2026-06-06 * "Transfer" ""
  import-id: "plaid:out"
  import-id-2: "plaid:in"
  Assets:Bank:Checking  -7,000.00 USD
  Assets:银行  7,000.00 USD

2026-06-07 * "The day after"
  Assets:Bank:Checking  -1.00 USD
  Expenses:Food
`;

/**
 * BQL reads a copy of these entries, which the engine refuses: the sale took the
 * average of the whole purchase, of which the plugin then leaves a third by that day.
 */
const UNREADABLE_BY_BQL = `plugin "fava.plugins.amortize_over"
2026-01-01 open Assets:Broker "AVERAGE"

2026-02-01 * "spread"
  amortize_months: 3
  Assets:Broker  6 ACME {20.00 USD}
  Assets:Bank:Checking

2026-02-02 * "buy"
  Assets:Broker  4 ACME {30.00 USD}
  Assets:Bank:Checking

2026-02-03 * "sell"
  Assets:Broker  -2 ACME {}
  Assets:Bank:Checking

`;

/**
 * Each kind of lot the hosted holdings tell apart: sold, labelled, bought with a
 * price and no cost, costed at zero, and a long and a short that net to zero. At
 * the end of March one commodity of five is asserted, and another a day early.
 */
const HOLDINGS_LEDGER = `2026-01-01 open Assets:Broker
2026-01-01 open Assets:Cash
2026-01-01 open Assets:Unused
2026-01-01 open Income:Gains

2026-01-03 * "Buy the lot sold below"
  Assets:Broker    10 VTI {100.00 USD}
  Assets:Cash   -1000.00 USD

2026-01-04 * "Buy a labelled lot"
  Assets:Broker     5 VTI {120.00 USD, "second"}
  Assets:Cash    -600.00 USD

2026-01-05 * "Sell the first lot"
  Assets:Broker   -10 VTI {100.00 USD} @ 130.00 USD
  Assets:Cash    1300.00 USD
  Income:Gains   -300.00 USD

2026-01-06 * "Buy with a price and no cost"
  Assets:Broker     2 ETH @ 0.05 BTC
  Assets:Cash      -0.10 BTC

2026-01-07 * "A grant that cost nothing"
  Assets:Broker    50 DROP {0 USD}
  Income:Gains      0 USD

2026-01-08 * "A long and a short lot"
  Assets:Broker     4 QNET {10.00 USD}
  Assets:Broker    -4 QNET {11.00 USD}
  Assets:Cash       4.00 USD

2026-02-01 price VTI 141.00 USD
2026-02-01 price VTI 140.00 USD
2026-02-01 price DROP 0 USD

2026-03-31 balance Assets:Broker  50 DROP
2026-04-01 balance Assets:Broker   5 VTI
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

/** The one served query that names `column`. */
function servedQuery({ queries }: Claims, column: string): string {
  const served = queries.filter((query) => query.includes(column));
  if (served.length !== 1)
    throw new Error(`${served.length} served queries hold "${column}", not 1`);
  return served[0];
}

/** What the close playbook checks at 2026-03-31: each commodity of each account. */
async function verifyCloseCommodities(claims: Claims): Promise<void> {
  const shell = shellOver(HOLDINGS_LEDGER);
  const rows = async (column: string) =>
    (await run(bind(servedQuery(claims, column)), shell)).rows;

  // Account, commodity, units, last posting. QNET is flat and did not move in March.
  deepStrictEqual(await rows("AS last_posting"), [
    ["Assets:Broker", "DROP", "50", "2026-01-07"],
    ["Assets:Broker", "ETH", "2", "2026-01-06"],
    ["Assets:Broker", "VTI", "5", "2026-01-05"],
    ["Assets:Cash", "BTC", "-0.10", "2026-01-06"],
    ["Assets:Cash", "USD", "-296.00", "2026-01-08"],
  ]);
  // The assertion dated 31 March leaves out that day, so it pins nothing.
  deepStrictEqual(await rows("AS asserted"), [
    ["Assets:Broker", "VTI", "2026-04-01"],
  ]);
}

/** The close playbook's business figures as of 2026-03-31 (w2/144). */
async function verifyBusinessClose(claims: Claims): Promise<void> {
  const rows = async (column: string, values: Partial<typeof MARCH> = {}) =>
    (
      await run(
        bind(servedQuery(claims, column), { ...MARCH, ...values }),
        businessService,
      )
    ).rows;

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

/**
 * What the hosted holdings and account list read. Stock answers the same rows, but
 * lists one day's prices in the ledger's order.
 */
async function verifyHoldingsReads({
  holdings,
  accountEntryCounts,
}: Claims): Promise<void> {
  const shell = shellOver(HOLDINGS_LEDGER);

  // A sold lot is a row with no units. A lot costed at zero keeps its units.
  const lots = await run(holdings.lots, shell);
  deepStrictEqual(
    lots.types.map(({ name }) => name),
    ["account", "currency", "cost_currency", "cost_number", "cost_date", "cost_label", "units", "book_value"],
  );
  deepStrictEqual(lots.rows, [
    ["Assets:Broker", "DROP", "USD", "0", "2026-01-07", null, { DROP: "50" }, {}],
    ["Assets:Broker", "ETH", null, null, null, null, { ETH: "2" }, { ETH: "2" }],
    ["Assets:Broker", "QNET", "USD", "10.00", "2026-01-08", null, { QNET: "4" }, { USD: "40.00" }],
    ["Assets:Broker", "QNET", "USD", "11.00", "2026-01-08", null, { QNET: "-4" }, { USD: "-44.00" }],
    ["Assets:Broker", "VTI", "USD", "100.00", "2026-01-03", null, {}, {}],
    ["Assets:Broker", "VTI", "USD", "120.00", "2026-01-04", "second", { VTI: "5" }, { USD: "600.00" }],
    ["Assets:Cash", "BTC", null, null, null, null, { BTC: "-0.10" }, { BTC: "-0.10" }],
    ["Assets:Cash", "USD", null, null, null, null, { USD: "-296.00" }, { USD: "-296.00" }],
    ["Income:Gains", "USD", null, null, null, null, { USD: "-300.00" }, { USD: "-300.00" }],
  ]);

  // Only the directives, never the sale's `@` price, and a day's later line last.
  deepStrictEqual((await run(holdings.prices, shell)).rows, [
    ["2026-02-01", "DROP", { USD: "0" }, "USD"],
    ["2026-02-01", "VTI", { USD: "141.00" }, "USD"],
    ["2026-02-01", "VTI", { USD: "140.00" }, "USD"],
  ]);
  // In no stated order; null is for the postings with no price.
  deepStrictEqual(
    (await run(holdings.priceCurrencies, shell)).rows.map(([name]) => name).sort(),
    ["BTC", "USD", null],
  );
  // `Assets:Unused` has no posting, so no row.
  deepStrictEqual((await run(accountEntryCounts, shell)).rows, [
    ["Assets:Broker", 7],
    ["Assets:Cash", 5],
    ["Income:Gains", 2],
  ]);
}

/** A bank import's two questions to the journal find what its queries do, BQL or not. */
async function verifyBankImportByJournal({
  bankImportLookalikes,
  bankImportJournal,
}: Claims): Promise<void> {
  const unreadable = UNREADABLE_BY_BQL + BANK_LOOKALIKES_LEDGER;
  await rejects(run(bankImportLookalikes, shellOver(unreadable)), {
    message: /^BQL cannot read this ledger, /,
  });
  for (const ledger of [BANK_LOOKALIKES_LEDGER, unreadable]) {
    const journal = new LedgerJournalService(
      singleFileRepoFactory(ledger) as never,
      {} as never,
    );
    const list = async (filters: object) => {
      const { data } = await journal.getJournal({
        ledgerId: "served/bql",
        userId: undefined,
        query: {
          ...filters,
          directiveTypes: [DirectiveType.Transaction],
          limit: 1000,
        },
      });
      return data as unknown as {
        entry_hash: string;
        date: string;
        payee: string | null;
        narration: string;
        meta: Record<string, string> | null;
        postings: { account: string; units: { number: string; currency: string } }[];
      }[];
    };
    const ids = (meta: Record<string, string> | null) => [
      meta?.["import-id"],
      meta?.["import-id-2"],
    ];
    deepStrictEqual(
      (await list(bankImportJournal.imported)).map(({ meta }) => ids(meta)),
      [["plaid:out", "plaid:in"]],
    );
    // Newest first, and each entry with all of its postings.
    const entries = await list(bankImportJournal.lookalikes);
    deepStrictEqual(
      entries.flatMap(({ date, payee, narration, meta, postings }) =>
        postings
          .filter(({ account }) => account === "Assets:Bank:Checking")
          .map(({ units }) => [date, payee, narration, units.number, units.currency, ...ids(meta)]),
      ),
      [
        ["2026-06-06", "Transfer", "", "-7000.00", "USD", "plaid:out", "plaid:in"],
        ["2026-06-05", "Split", "", "-5.00", "USD", undefined, undefined],
        ["2026-06-05", "Split", "", "-5.00", "USD", undefined, undefined],
        ["2026-06-04", null, "By hand", "-3.1", "USD", undefined, undefined],
      ],
    );
    deepStrictEqual(new Set(entries.map((entry) => entry.entry_hash)).size, 3);
  }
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

  await verifyCloseCommodities(claims);
  await verifyBusinessClose(claims);

  // Asked about `held` and `new`, the ledger names the one it holds, once.
  const bankImports = shellOver(BANK_IMPORT_LEDGER);
  const imported = await run(claims.bankImportLookup, bankImports);
  deepStrictEqual(imported.rows, [["plaid:held"]]);

  // Each posting on the accounts from one day to the other, both included: one line
  // for each of an entry, an omitted amount filled in, and the ids wherever they stand.
  const lookalikes = await run(
    claims.bankImportLookalikes,
    shellOver(BANK_LOOKALIKES_LEDGER),
  );
  deepStrictEqual(
    lookalikes.types.map(({ name }) => name),
    ["id", "date", "payee", "narration", "account", "number", "currency", "entry_meta('import-id')", "entry_meta('import-id-2')"],
  );
  deepStrictEqual(
    lookalikes.rows.map(([, ...row]) => row),
    [
      ["2026-06-04", null, "By hand", "Assets:Bank:Checking", "-3.1", "USD", null, null],
      ["2026-06-05", "Split", "", "Assets:Bank:Checking", "-5.00", "USD", null, null],
      ["2026-06-05", "Split", "", "Assets:Bank:Checking", "-5.00", "USD", null, null],
      ["2026-06-06", "Transfer", "", "Assets:Bank:Checking", "-7000.00", "USD", "plaid:out", "plaid:in"],
      ["2026-06-06", "Transfer", "", "Assets:银行", "7000.00", "USD", "plaid:out", "plaid:in"],
    ],
  );
  const entryIds = lookalikes.rows.map(([id]) => id);
  deepStrictEqual(new Set(entryIds).size, 3);
  deepStrictEqual(entryIds[1], entryIds[2]);
  await verifyBankImportByJournal(claims);

  // The categorize playbook's query tells the pending import from the posted one.
  const dedup = await run(
    `${servedQuery(claims, "entry_meta('import-id')")} WHERE account = 'Assets:Bank:Checking' ORDER BY date`,
    bankImports,
  );
  const column = (name: string) =>
    dedup.types.findIndex((type) => type.name === name);
  deepStrictEqual(
    dedup.rows.map((row) => [row[column("flag")], row.at(-1)]),
    [
      ["!", "plaid:held"],
      ["*", "plaid:other"],
    ],
  );

  await verifyHoldingsReads(claims);

  console.log(
    `✓ the engine runs all ${statements.length} BQL claims the MCP surface serves, the spending total is one currency, the close lists each commodity held and asserted and its business figures hold, a bank import finds what the ledger holds, by its journal too where no query reads it, and what it wrote while pending, and the hosted holdings and account list read every lot, price and posting`,
  );
}
