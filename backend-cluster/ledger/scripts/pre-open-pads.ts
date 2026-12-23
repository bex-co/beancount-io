/**
 * A pad or balance over an account used before its `open`, or never opened,
 * on the live engine (w31-routine/343). rustledger 0.24.0 sized a pad from the
 * postings dated on or after the account's (or a child's) last `open`, and
 * from none of an account never opened; its balance checks skipped a
 * never-opened account, left one out of its parent's subtree, and skipped a
 * pad whose source is one. Every report sums the booked stream, which keeps
 * those postings, so a wallet asserted at 30.00 USD read 130.00 USD and the
 * balance passed. Beancount's pad plugin and balance check read every
 * posting; only `validate_active_accounts` reports the inactive reference.
 * Since 0.25 the engine pads and checks as Beancount does (w6/m14).
 *
 * Each row's padding, balances and balance verdicts are stock `bean-check`
 * and `bean-query` 3.2.3's on the same text; the errors keep the engine's
 * words for the inactive account (stock: `Invalid reference to inactive
 * account`, `… unknown account`, `Balance failed for '…': expected … !=
 * accumulated …`). Run by `verify-rustledger.ts` (live engine; not a jest
 * test).
 *
 * {@link CLOSED_ROWS}: a pad that names an account closed before it. Since
 * 0.25 the engine reports a closed source too, which the service already
 * does in stock's words, and both read the same pad (w31-routine/659).
 */
import { deepStrictEqual } from "node:assert";
import {
  parseLedgerFiles,
  queryLedgerFilesResult,
  withLedger,
} from "@/foundation/rustledger/engine";
import { LedgerJournalService } from "@/features/ledger/service/ledger-journal-service";
import { fileMapRepoFactory } from "./single-file-repo";

const MAIN = "main.bean";
/** Lines 1–4: `Equity:Opening` opened, and 100.00 USD from it on 01-02. */
const deposit = (account = "Assets:Bank") => [
  "2026-01-01 open Equity:Opening",
  '2026-01-02 * "deposit"',
  `  ${account}  100.00 USD`,
  "  Equity:Opening",
];
const LATE_OPEN = [
  ...deposit(),
  "2026-01-03 open Assets:Bank",
  "2026-01-03 pad Assets:Bank Equity:Opening",
  "2026-01-04 balance Assets:Bank 30.00 USD",
];
const LATE = "Account Assets:Bank used on 2026-01-02 but not opened until 2026-01-03";
const NEVER = "Account Assets:Bank was never opened";
const SUB_NEVER = "Account Assets:Bank:Sub was never opened";

interface Row {
  name: string;
  lines: string[];
  /** The padding's amount into the padded account, if any. */
  padding: string[];
  /** Each account's USD balance, as `bean-query` sums it. */
  balances: Array<[string, string]>;
  /** Hosted's errors, `[line, message]`, the balance verdicts stock's. */
  errors: Array<[number, string]>;
}

const ROWS: Row[] = [
  {
    name: "a deposit before the open, then a pad",
    lines: LATE_OPEN,
    padding: ["-70.00"],
    balances: [
      ["Assets:Bank", "30.00"],
      ["Equity:Opening", "-30.00"],
    ],
    errors: [[2, LATE]],
  },
  {
    name: "the same with a posting after the open",
    lines: [
      ...deposit(),
      "2026-01-03 open Assets:Bank",
      '2026-01-03 * "more"',
      "  Assets:Bank  5.00 USD",
      "  Equity:Opening",
      "2026-01-03 pad Assets:Bank Equity:Opening",
      "2026-01-04 balance Assets:Bank 30.00 USD",
    ],
    padding: ["-75.00"],
    balances: [
      ["Assets:Bank", "30.00"],
      ["Equity:Opening", "-30.00"],
    ],
    errors: [[2, LATE]],
  },
  {
    name: "an account never opened, padded",
    lines: [
      ...deposit(),
      "2026-01-03 pad Assets:Bank Equity:Opening",
      "2026-01-04 balance Assets:Bank 30.00 USD",
    ],
    padding: ["-70.00"],
    balances: [
      ["Assets:Bank", "30.00"],
      ["Equity:Opening", "-30.00"],
    ],
    errors: [
      [2, NEVER],
      [5, "Pad target account Assets:Bank was never opened"],
      [6, NEVER],
    ],
  },
  {
    name: "an account never opened, no pad",
    lines: [...deposit(), "2026-01-04 balance Assets:Bank 30.00 USD"],
    padding: [],
    balances: [
      ["Assets:Bank", "100.00"],
      ["Equity:Opening", "-100.00"],
    ],
    // Balance failures first, as stock lists them (w6/m14).
    errors: [
      [5, "Balance failed for Assets:Bank: expected 30.00 USD, got 100.00 USD"],
      [2, NEVER],
      [5, NEVER],
    ],
  },
  {
    name: "a parent's balance over a child never opened",
    lines: [
      ...deposit("Assets:Bank:Sub"),
      "2026-01-01 open Assets:Bank",
      "2026-01-04 balance Assets:Bank 100.00 USD",
    ],
    padding: [],
    balances: [
      ["Assets:Bank:Sub", "100.00"],
      ["Equity:Opening", "-100.00"],
    ],
    errors: [[2, SUB_NEVER]],
  },
  {
    name: "a pad of a parent over a child never opened",
    lines: [
      ...deposit("Assets:Bank:Sub"),
      "2026-01-01 open Assets:Bank",
      "2026-01-03 pad Assets:Bank Equity:Opening",
      "2026-01-04 balance Assets:Bank 130.00 USD",
    ],
    padding: ["30.00"],
    balances: [
      ["Assets:Bank", "30.00"],
      ["Assets:Bank:Sub", "100.00"],
      ["Equity:Opening", "-130.00"],
    ],
    errors: [[2, SUB_NEVER]],
  },
  {
    name: "a pad of a parent over a child opened late",
    lines: [
      ...deposit("Assets:Bank:Sub"),
      "2026-01-01 open Assets:Bank",
      "2026-01-10 open Assets:Bank:Sub",
      "2026-01-11 pad Assets:Bank Equity:Opening",
      "2026-01-12 balance Assets:Bank 130.00 USD",
    ],
    padding: ["30.00"],
    balances: [
      ["Assets:Bank", "30.00"],
      ["Assets:Bank:Sub", "100.00"],
      ["Equity:Opening", "-130.00"],
    ],
    errors: [
      [
        2,
        "Account Assets:Bank:Sub used on 2026-01-02 but not opened until 2026-01-10",
      ],
    ],
  },
  {
    name: "a pad from a source never opened",
    lines: [
      "2026-01-01 open Assets:Bank",
      '2026-01-02 * "deposit"',
      "  Assets:Bank  100.00 USD",
      "  Equity:Opening",
      "2026-01-03 pad Assets:Bank Equity:Opening",
      "2026-01-04 balance Assets:Bank 30.00 USD",
    ],
    padding: ["-70.00"],
    balances: [
      ["Assets:Bank", "30.00"],
      ["Equity:Opening", "-30.00"],
    ],
    errors: [
      [2, "Account Equity:Opening was never opened"],
      [5, "Pad source account Equity:Opening was never opened"],
    ],
  },
  {
    name: "a balance of an account never opened or used",
    lines: [
      "2026-01-01 open Equity:Opening",
      "2026-01-04 balance Assets:Bank 30.00 USD",
    ],
    padding: [],
    balances: [],
    errors: [
      [2, "Balance failed for Assets:Bank: expected 30.00 USD, got 0 USD"],
      [2, NEVER],
    ],
  },
  {
    name: "a deposit before a second open, then a pad",
    lines: [
      "2026-01-01 open Assets:Bank",
      ...deposit(),
      "2026-01-05 open Assets:Bank",
      "2026-01-06 pad Assets:Bank Equity:Opening",
      "2026-01-07 balance Assets:Bank 30.00 USD",
    ],
    padding: ["-70.00"],
    balances: [
      ["Assets:Bank", "30.00"],
      ["Equity:Opening", "-30.00"],
    ],
    errors: [
      [6, "Account Assets:Bank is already open (opened on 2026-01-01)"],
    ],
  },
  {
    name: "a deposit before the open, then a pad, under a Fava plugin",
    lines: ['plugin "fava.plugins.link_documents"', ...LATE_OPEN],
    padding: ["-70.00"],
    balances: [
      ["Assets:Bank", "30.00"],
      ["Equity:Opening", "-30.00"],
    ],
    errors: [[3, LATE]],
  },
  {
    name: "a deposit before the open, no pad, a wrong balance (control)",
    lines: [
      ...deposit(),
      "2026-01-03 open Assets:Bank",
      "2026-01-04 balance Assets:Bank 30.00 USD",
    ],
    padding: [],
    balances: [
      ["Assets:Bank", "100.00"],
      ["Equity:Opening", "-100.00"],
    ],
    errors: [
      [6, "Balance failed for Assets:Bank: expected 30.00 USD, got 100.00 USD"],
      [2, LATE],
    ],
  },
  {
    name: "an account opened first (control)",
    lines: [
      "2026-01-01 open Assets:Bank",
      ...deposit(),
      "2026-01-03 pad Assets:Bank Equity:Opening",
      "2026-01-04 balance Assets:Bank 30.00 USD",
    ],
    padding: ["-70.00"],
    balances: [
      ["Assets:Bank", "30.00"],
      ["Equity:Opening", "-30.00"],
    ],
    errors: [],
  },
];

/** Lines 1–2: both accounts opened; a pad on 01-10, from `Equity:Open`. */
const OPENED = ["2026-01-01 open Assets:Cash", "2026-01-01 open Equity:Open"];
const PAD = "2026-01-10 pad Assets:Cash Equity:Open";
const USED = "2026-01-11 balance Assets:Cash 50.00 USD";
const PADDED: Pick<Row, "padding" | "balances"> = {
  padding: ["50.00"],
  balances: [
    ["Assets:Cash", "50.00"],
    ["Equity:Open", "-50.00"],
  ],
};
const inactive = (account: string) =>
  `Invalid reference to inactive account '${account}'`;

/**
 * Stock reports the inactive reference once more for the padding a used pad
 * makes; the service, once per pad (`inactivePads`).
 */
const CLOSED_ROWS: Row[] = [
  {
    name: "a pad from a source closed before it, unused",
    lines: [...OPENED, "2026-01-05 close Equity:Open", PAD],
    padding: [],
    balances: [],
    errors: [
      [4, "Unused Pad entry"],
      [4, inactive("Equity:Open")],
    ],
  },
  {
    name: "a pad from a source closed before it, used",
    lines: [...OPENED, "2026-01-05 close Equity:Open", PAD, USED],
    ...PADDED,
    errors: [[4, inactive("Equity:Open")]],
  },
  {
    name: "a pad into a target closed before it, used",
    lines: [...OPENED, "2026-01-05 close Assets:Cash", PAD, USED],
    ...PADDED,
    errors: [[4, inactive("Assets:Cash")]],
  },
  {
    name: "a pad from a source closed and opened again before it",
    lines: [
      ...OPENED,
      "2026-01-05 close Equity:Open",
      "2026-01-07 open Equity:Open",
      PAD,
      USED,
    ],
    ...PADDED,
    errors: [
      [4, "Account Equity:Open is opened again after its close on 2026-01-05"],
    ],
  },
  {
    name: "a pad from a source opened after it",
    lines: [
      "2026-01-01 open Assets:Cash",
      PAD,
      USED,
      "2026-01-15 open Equity:Open",
    ],
    ...PADDED,
    errors: [
      [
        2,
        "Account Equity:Open used on 2026-01-10 but not opened until 2026-01-15",
      ],
    ],
  },
];

const ledger = (lines: string[]) => ({ [MAIN]: `${lines.join("\n")}\n` });

export async function verifyPreOpenPads(): Promise<void> {
  // Since 0.25 the raw engine pads from every posting, as stock does (w6/m14).
  deepStrictEqual(
    await withLedger(ledger(LATE_OPEN), MAIN, (engine) =>
      engine
        .expandPads()
        .padding_transactions.flatMap((padding) =>
          padding.type === "transaction"
            ? [padding.postings[0]?.units?.number]
            : [],
        ),
    ),
    ["-70.00"],
    "the raw engine pads a late-opened account from every posting, as stock does (w31-routine/343)",
  );

  for (const row of [...ROWS, ...CLOSED_ROWS]) {
    const files = ledger(row.lines);
    const { directives, errors } = await parseLedgerFiles(files, MAIN);
    deepStrictEqual(
      {
        padding: directives.flatMap((directive) =>
          directive.type === "transaction" && directive.flag === "P"
            ? [directive.postings[0]?.units?.number]
            : [],
        ),
        errors: errors.map((error) => [error.line, error.message]),
        balances: (
          await queryLedgerFilesResult(
            files,
            MAIN,
            "SELECT account, sum(number) AS n WHERE currency = 'USD' GROUP BY account ORDER BY account",
          )
        ).rows.map(([account, number]) => [account, String(number)]),
      },
      { padding: row.padding, errors: row.errors, balances: row.balances },
      `${row.name}: pads and checks balances as bean-check 3.2.3 does (${CLOSED_ROWS.includes(row) ? "w31-routine/659" : "w31-routine/343"})`,
    );
  }

  // The register the MCP `register/` resource, REST and GraphQL serve.
  const journal = new LedgerJournalService(
    fileMapRepoFactory(ledger(LATE_OPEN)) as never,
    {} as never,
  );
  const { items } = (await journal.getAccountJournal({
    ledgerId: "synthetic/pre-open-pads",
    userId: undefined,
    query: { account: "Assets:Bank" },
  })) as unknown as {
    items: Array<{
      entry: { directive_type: string };
      change: Record<string, string>;
      balance: Record<string, string>;
    }>;
  };
  deepStrictEqual(
    items
      .filter((item) => item.entry.directive_type !== "Open")
      .map((item) => [item.entry.directive_type, item.change, item.balance]),
    [
      ["Balance", {}, { USD: "30.00" }],
      ["Transaction", { USD: "-70.00" }, { USD: "30.00" }],
      ["Pad", {}, { USD: "100.00" }],
      ["Transaction", { USD: "100.00" }, { USD: "100.00" }],
    ],
    "the register pads a late-opened account down to its balance (w31-routine/343)",
  );
  console.log(
    "✓ a pad or balance over an account used before its open, or never opened, reads every posting, and a pad naming a closed account is reported once, as bean-check does (w31-routine/343, w31-routine/659)",
  );
}
