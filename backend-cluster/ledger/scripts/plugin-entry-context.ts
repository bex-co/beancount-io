/**
 * The entries Beancount's own plugins add, opened by the hash the journal
 * lists, on the live engine (w31-routine/440). Those plugins run inside the
 * engine, so their entries carry no provenance: Entry Context and every
 * source write answered `NOT_FOUND`, with a hint to read a fresh hash from the
 * same journal. Each now opens on the text of the entry it comes from, named
 * by `generated_from` (Fava 1.31 opens a drawn price on its transaction and a
 * drained balance on its close), and an edit or delete of it is refused
 * without touching that entry. A hash the journal does not list stays
 * `NOT_FOUND`, except the one a copy of a Fava plugin names as
 * `generated_from`: the journal lists the copies in the entry's place, and it
 * still opens on the entry's text. Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual, ok, rejects } from "node:assert";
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

/** Entries a Fava plugin replaces with copies, which alone the journal lists. */
const REPLACED: { plugin: string; entry: string }[] = [
  {
    plugin: "fava.plugins.amortize_over",
    entry: `2026-01-05 * "Insurer" "Car"
  amortize_months: 3
  Assets:Bank  -600.00 USD
  Expenses:Insurance`,
  },
  {
    plugin: "fava.plugins.forecast",
    entry: `2026-01-05 # "Insurer" "Car [MONTHLY REPEAT 3 TIMES]"
  Assets:Bank  -600.00 USD
  Expenses:Insurance`,
  },
];

const WRITTEN_PRICE = "2026-01-03 price QAIPR 1.1 USD";
/** A price `implicit_prices` adds beside an identical written one. */
const PRICE_TWINS = `plugin "beancount.plugins.implicit_prices"
2026-01-01 open Assets:Fx
2026-01-01 open Equity:Open

2026-01-03 * "fx"
  Assets:Fx  10 QAIPR @ 1.1 USD
  Equity:Open

${WRITTEN_PRICE}
`;

const REFUSED = {
  name: OperationNotAllowedError.name,
  message:
    /^Operation 'edit generated entry' not allowed: a plugin adds this entry to the ledger/,
};

/** The source a copy names opens by its hash, though no journal row has it. */
async function verifyReplacedEntries(): Promise<void> {
  for (const { plugin, entry } of REPLACED) {
    const journal = new LedgerJournalService(
      singleFileRepoFactory(`plugin "${plugin}"
2026-01-01 open Assets:Bank USD
2026-01-01 open Expenses:Insurance USD

${entry}
`) as never,
      {} as never,
    );
    const params = { ledgerId: `synthetic/${plugin}`, userId: undefined };
    const rows = (await journal.getJournal(params)).data as unknown as Row[];
    const copies = rows.filter((row) => row.directive_type === "Transaction");
    ok(copies.length > 1, `${plugin} lists copies`);
    for (const { entry_hash: entryHash } of copies) {
      const { generated_from: from } = await journal.getContext({
        ...params,
        entryHash,
      });
      ok(from, `a copy of ${plugin} names its source`);
      ok(
        rows.every((row) => row.entry_hash !== from),
        `the journal does not list the source of a copy of ${plugin}`,
      );
      const source = await journal.getContext({ ...params, entryHash: from });
      deepStrictEqual(source.slice, entry, `${plugin}'s source still opens`);
    }
  }
}

/**
 * A price a plugin adds opens on its transaction even where an identical
 * written price follows it, and a delete of it is refused: it once removed the
 * written one.
 */
async function verifyPriceTwins(): Promise<void> {
  const journal = new LedgerJournalService(
    singleFileRepoFactory(PRICE_TWINS) as never,
    {} as never,
  );
  const params = { ledgerId: "synthetic/price-twins", userId: undefined };
  const rows = (await journal.getJournal(params)).data as unknown as Row[];
  const prices = await Promise.all(
    rows
      .filter((row) => row.directive_type === "Price")
      .map(({ entry_hash: entryHash }) =>
        journal
          .getContext({ ...params, entryHash })
          .then((context) => ({ entryHash, context })),
      ),
  );
  deepStrictEqual(
    prices
      .map(({ context }) => [
        context.slice.split("\n")[0],
        context.generated_from !== null,
      ])
      .sort(),
    [
      ['2026-01-03 * "fx"', true],
      [WRITTEN_PRICE, false],
    ],
    "each of two identical prices opens on its own text",
  );
  for (const { entryHash, context } of prices) {
    const deletion = journal.deleteSourceSlice({
      ...params,
      userId: "user-1",
      entryHash,
      sha256sum: context.sha256sum,
      dryRun: true,
    });
    if (context.generated_from === null) await deletion;
    else await rejects(deletion, REFUSED, "a delete of the added price");
  }
}

export async function verifyPluginEntryContext(): Promise<void> {
  await verifyReplacedEntries();
  await verifyPriceTwins();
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
