/**
 * `close_tree` drops the written close of an account nothing opened, on the
 * live engine through the real services (w31-routine/310). Its docstring closes
 * `Assets:Brokerage` over the opened `…:AAPL` and `…:ORNG`: stock keeps the
 * two child closes it adds and drops the parent's, so Fava's accounts list
 * names the children alone. The engine kept the parent's close, and the
 * account lists, attributes, entry counts, journal and BQL's `#accounts`
 * named an account no `open` makes. The expected entries and errors are
 * `bean-check` 3.2.3's (and Fava 1.31's) on the same text.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import { LedgerAccountService } from "@/features/ledger/service/ledger-account-service";
import { LedgerDataService } from "@/features/ledger/service/ledger-data-service";
import { LedgerJournalService } from "@/features/ledger/service/ledger-journal-service";
import { parseLedgerFiles, queryLedgerFilesResult } from "@/foundation/rustledger";
import { committingRepo } from "./entry-move";
import { reported } from "./plugin-order";

const CLOSE_TREE = 'plugin "beancount.plugins.close_tree"';
const AUTO = 'plugin "beancount.plugins.auto_accounts"';
const BROKERAGE = [
  "2025-01-01 open Assets:Brokerage:AAPL",
  "2025-01-01 open Assets:Brokerage:ORNG",
  "2025-06-30 close Assets:Brokerage",
];

function fail(message: string): never {
  throw new Error(`close_tree dropped closes: ${message}`);
}

function same(what: string, found: unknown, expected: unknown) {
  try {
    deepStrictEqual(found, expected);
  } catch {
    fail(`${what}: ${JSON.stringify(found)}, not ${JSON.stringify(expected)}`);
  }
}

/** The accounts each read names, and the errors, over `lines`. */
async function reads(name: string, lines: string[]) {
  const text = ['option "operating_currency" "USD"', ...lines].join("\n");
  const { factory } = committingRepo({ "main.bean": text });
  const ledgerId = `synthetic/${name}`;
  const params = { ledgerId, userId: undefined };
  const data = new LedgerDataService(factory as never, {} as never);
  const accounts = new LedgerAccountService(factory as never, {} as never);
  const journal = new LedgerJournalService(factory as never, {} as never);
  const counts = await data.getEntriesCountPerType(params as never);
  const rows = (await journal.getJournal(params)).data;
  const bql = await queryLedgerFilesResult(
    { "main.bean": text },
    "main.bean",
    "SELECT account FROM #accounts",
  );
  const { directiveCount } = await parseLedgerFiles(
    { "main.bean": text },
    "main.bean",
  );
  return {
    errors: await reported(text),
    closed: (await accounts.getAccounts("synthetic", name, "closed")).sort(),
    attributes: [...(await data.getAttributes(params)).accounts].sort(),
    closes: counts.find((count) => count.type === "Close")?.number,
    directiveCount,
    journalCloses: rows
      .filter((row) => row.directive_type === "Close")
      .map((row) => row.account)
      .sort(),
    bql: bql.rows.map((row) => row[0]).sort(),
  };
}

export async function verifyCloseTreeDroppedCloses(): Promise<void> {
  const children = ["Assets:Brokerage:AAPL", "Assets:Brokerage:ORNG"];
  const dropped = await reads("close-tree-dropped", [CLOSE_TREE, ...BROKERAGE]);
  same("the docstring's ledger", dropped, {
    errors: [],
    closed: children,
    attributes: children,
    closes: 2,
    directiveCount: 4,
    journalCloses: children,
    bql: children,
  });

  // Opened by a written `open`, or by auto_accounts declared first, the
  // parent's close stands.
  const parent = ["Assets:Brokerage", ...children];
  for (const [what, lines] of [
    ["an opened parent", [CLOSE_TREE, "2025-01-01 open Assets:Brokerage"]],
    ["auto_accounts first", [AUTO, CLOSE_TREE]],
  ] as const) {
    const kept = await reads(`close-tree-${what.replace(/ /gu, "-")}`, [
      ...lines,
      ...BROKERAGE,
    ]);
    same(what, [kept.errors, kept.closed, kept.closes], [[], parent, 3]);
  }

  // Declared after close_tree, auto_accounts never sees the parent's close.
  const after = await reads("close-tree-auto-after", [
    CLOSE_TREE,
    AUTO,
    ...BROKERAGE,
  ]);
  same("auto_accounts after", [after.errors, after.attributes], [[], children]);

  // A posting to it after the close is still an error, on its line: stock's
  // "Invalid reference to unknown account", in the engine's words (w23-routine/067).
  const posted = await reads("close-tree-posted", [
    CLOSE_TREE,
    ...BROKERAGE,
    "2025-01-01 open Equity:Opening",
    '2025-07-01 * "Late"',
    "  Assets:Brokerage  5 USD",
    "  Equity:Opening",
  ]);
  same("a posting after the close", posted.errors, [
    [7, "Account Assets:Brokerage was never opened"],
  ]);
  console.log(
    "✓ close_tree drops the close of a parent nothing opened from the accounts, attributes, entry counts, journal and BQL (w31-routine/310)",
  );
}
