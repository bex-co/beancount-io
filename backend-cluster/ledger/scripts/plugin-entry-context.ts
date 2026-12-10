/**
 * The entries Beancount's own plugins add, opened by the hash the journal
 * lists, on the live engine (w31-routine/440). Those plugins run inside the
 * engine, so their entries carry no provenance: Entry Context and every
 * source write answered `NOT_FOUND`, with a hint to read a fresh hash from the
 * same journal. Each now opens on the text of the entry it comes from, named
 * by `generated_from` (Fava 1.31 opens a drawn price on its transaction and a
 * drained balance on its close), and an edit or delete of it is refused
 * without touching that entry. A hash the journal does not list stays
 * `NOT_FOUND`. Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual, rejects } from "node:assert";
import { NotFoundError, OperationNotAllowedError } from "@/shared/errors";
import { LedgerJournalService } from "@/features/ledger/service/ledger-journal-service";
import { singleFileRepoFactory } from "./single-file-repo";

interface Row {
  entry_hash: string;
  date: string;
  directive_type: string;
  account?: string;
  currency?: string;
  narration?: string;
}

/** A plugin's entry, by its journal row, and the row of the entry it comes from. */
interface Case {
  label: string;
  added: (row: Row) => boolean;
  source: (row: Row) => boolean;
  /** The first line of the source's text. */
  line: string;
}

const LEDGERS: { source: string; cases: Case[] }[] = [
  {
    source: `option "operating_currency" "USD"
plugin "beancount.plugins.implicit_prices"
plugin "beancount.plugins.auto_accounts"

2026-01-01 open Assets:Fx
2026-01-01 open Assets:Pad USD
2026-01-01 open Equity:Open

2026-01-02 * "fx"
  Assets:Fx  10 QAIPR @ 1.10 USD
  Equity:Open  -11.00 USD

2026-01-03 * "auto"
  Expenses:Auto  1.00 USD
  Equity:Open  -1.00 USD

2026-01-04 pad Assets:Pad Equity:Open
2026-01-05 balance Assets:Pad 5.00 USD
`,
    cases: [
      {
        label: "an implicit_prices price",
        added: (row) => row.directive_type === "Price",
        source: (row) => row.narration === "fx",
        line: '2026-01-02 * "fx"',
      },
      {
        label: "an auto_accounts open",
        added: (row) =>
          row.directive_type === "Open" && row.account === "Expenses:Auto",
        source: (row) => row.narration === "auto",
        line: '2026-01-03 * "auto"',
      },
    ],
  },
  {
    source: `option "operating_currency" "USD"
plugin "beancount.plugins.close_tree"
plugin "beancount.plugins.check_drained"
2026-01-01 open Assets:Old
2026-01-01 open Assets:Old:Sub USD
2026-01-01 open Assets:Cash USD
2026-01-01 open Equity:Open
2026-01-02 * "in"
  Assets:Cash  5 USD
  Equity:Open
2026-01-03 * "out"
  Assets:Cash  -5 USD
  Equity:Open
2026-02-01 close Assets:Old
2026-02-01 close Assets:Cash
`,
    cases: [
      {
        label: "a close_tree close",
        added: (row) =>
          row.directive_type === "Close" && row.account === "Assets:Old:Sub",
        source: (row) =>
          row.directive_type === "Close" && row.account === "Assets:Old",
        line: "2026-02-01 close Assets:Old",
      },
      {
        label: "a check_drained balance",
        added: (row) =>
          row.directive_type === "Balance" && row.account === "Assets:Cash",
        source: (row) =>
          row.directive_type === "Close" && row.account === "Assets:Cash",
        line: "2026-02-01 close Assets:Cash",
      },
      {
        label: "a check_drained balance of a close close_tree adds",
        added: (row) =>
          row.directive_type === "Balance" && row.account === "Assets:Old:Sub",
        source: (row) =>
          row.directive_type === "Close" && row.account === "Assets:Old",
        line: "2026-02-01 close Assets:Old",
      },
    ],
  },
  {
    source: `option "operating_currency" "USD"
plugin "beancount.plugins.check_closing"
2026-01-01 open Assets:Cash
2026-01-01 open Equity:Open
2026-01-02 * "in"
  Assets:Cash  5 USD
  Equity:Open
2026-01-03 * "out"
  Assets:Cash  -5 USD
    closing: TRUE
  Equity:Open
`,
    cases: [
      {
        label: "a check_closing balance",
        added: (row) => row.directive_type === "Balance",
        source: (row) => row.narration === "out",
        line: '2026-01-03 * "out"',
      },
    ],
  },
  {
    source: `option "operating_currency" "USD"
plugin "beancount.plugins.currency_accounts" "Equity:FX"
2026-01-01 open Assets:Usd
2026-01-01 open Assets:Eur
2026-01-02 * "fx"
  Assets:Usd  -110 USD @ 0.9 EUR
  Assets:Eur  99 EUR
`,
    cases: ["USD", "EUR"].map((currency) => ({
      label: `a currency_accounts open of Equity:FX:${currency}`,
      added: (row: Row) =>
        row.directive_type === "Open" &&
        row.account === `Equity:FX:${currency}`,
      source: (row: Row) => row.narration === "fx",
      line: '2026-01-02 * "fx"',
    })),
  },
];

const REFUSED = {
  name: OperationNotAllowedError.name,
  message:
    /^Operation 'edit generated entry' not allowed: a plugin adds this entry to the ledger/,
};

export async function verifyPluginEntryContext(): Promise<void> {
  for (const [index, { source, cases }] of LEDGERS.entries()) {
    const journal = new LedgerJournalService(
      singleFileRepoFactory(source) as never,
      {} as never,
    );
    const params = {
      ledgerId: `synthetic/plugin-entries-${index}`,
      userId: undefined,
    };
    const rows = (await journal.getJournal(params)).data as unknown as Row[];
    const hashOf = (match: (row: Row) => boolean, label: string) => {
      const found = rows.filter(match);
      deepStrictEqual(found.length, 1, `the journal lists ${label} once`);
      return found[0].entry_hash;
    };
    for (const { label, added, source: from, line } of cases) {
      const entryHash = hashOf(added, label);
      const sourceHash = hashOf(from, `the entry ${label} comes from`);
      const context = await journal.getContext({ ...params, entryHash });
      deepStrictEqual(
        {
          generated_from: context.generated_from,
          line: context.slice.split("\n")[0],
          document_file: context.document_file,
        },
        { generated_from: sourceHash, line, document_file: null },
        `${label} opens on the entry it comes from`,
      );
      const write = {
        ...params,
        userId: "user-1",
        entryHash,
        sha256sum: context.sha256sum,
        dryRun: true,
      };
      await rejects(
        journal.updateSourceSlice({
          ...write,
          newContent: "2026-03-01 open Assets:Elsewhere",
        }),
        REFUSED,
        `an edit of ${label} is refused, not made to its source`,
      );
      await rejects(
        journal.deleteSourceSlice(write),
        REFUSED,
        `a delete of ${label} is refused, not made to its source`,
      );
    }
    await rejects(
      journal.getContext({
        ...params,
        entryHash: "0123456789abcdef0123456789abcdef",
      }),
      { name: NotFoundError.name },
      "a hash the journal does not list is still NOT_FOUND",
    );
  }
  console.log(
    "✓ an entry Beancount's plugins add opens on the entry it comes from, and its edit and delete are refused (w31-routine/440)",
  );
}
