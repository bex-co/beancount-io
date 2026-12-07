/**
 * A tag or a link a transaction's header writes twice, on the live engine
 * through the real services (w31-routine/417). Beancount 3.2.3 holds tags and links
 * as frozensets, so `#trip #trip ^inv-1 ^inv-1` is one tag and one link to
 * its loader, to `bean-query` 0.2.0 and to Fava 1.31. rustledger 0.24.0 keeps
 * a header's repeat, so the journal, an entry's context and BQL listed it,
 * `length(tags)` counted it, `SELECT DISTINCT tags` split one set into two
 * rows, and the entry hashed apart from its `#trip` twin. A typed write with
 * `tags: ["trip", "trip"]` wrote the repeat.
 *
 * The tags, links and hashes below are stock's on the same text
 * (`loader.load_string` and `compare.hash_entry(entry, exclude_meta=True)`,
 * checked on 2026-12-06), with LF and CRLF endings. MCP, REST and GraphQL
 * read the ledger, query it, open an entry and write one through these
 * services.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import type { DirectiveJson } from "@rustledger/wasm";
import { LedgerJournalService } from "@/features/ledger/service/ledger-journal-service";
import { LedgerShellService } from "@/features/ledger/service/ledger-shell-service";
import { createBookedBlockParser } from "@/foundation/rustledger/booked-block-parser";
import { entryInputToText } from "@/foundation/rustledger/entry-build";
import { parseLedgerFiles } from "@/foundation/rustledger/engine";
import { hashEntry } from "@/foundation/rustledger/entry-hash";
import { loadRustledger } from "@/foundation/rustledger/loader";
import { committingRepo } from "./entry-move";
import { fileMapRepoFactory } from "./single-file-repo";

const OPENS = [
  'option "operating_currency" "USD"',
  "2026-01-01 open Assets:Cash USD",
  "2026-01-01 open Expenses:Food:Coffee USD",
];
const posted = (amount: string) => [
  `  Expenses:Food:Coffee  ${amount} USD`,
  `  Assets:Cash  -${amount} USD`,
];
/** The note's repro: the header twice, a tags line, the header once, and a header after a string on two lines. */
const REPRO = [
  ...OPENS,
  "",
  '2026-09-05 * "qa" "header twice" #trip #trip ^inv-1 ^inv-1',
  ...posted("0.01"),
  "",
  '2026-09-05 * "qa" "tags line" #trip ^inv-1',
  "  #trip ^inv-1",
  ...posted("0.02"),
  "",
  '2026-09-05 * "qa" "once" #trip ^inv-1',
  ...posted("0.03"),
  "",
  '2026-09-05 * "qa" "two',
  'lines" #trip #trip',
  ...posted("0.05"),
  "",
];
/** Each transaction's narration, tags and links, and its hash, as stock 3.2.3 reads REPRO. */
const STOCK = [
  ["header twice", ["trip"], ["inv-1"], "b739bb5fee793d56e382b350ff854708"],
  ["tags line", ["trip"], ["inv-1"], "64196bef90abd275de848825063d8c46"],
  ["once", ["trip"], ["inv-1"], "c47edb9291f2533ff1dbb4fb29db5ae5"],
  ["two\nlines", ["trip"], [], "9a98697598037b17dff0d93101e24c66"],
];

type Transaction = Extract<DirectiveJson, { type: "transaction" }>;
const transactionsOf = (directives: DirectiveJson[]) =>
  directives.filter(
    (directive): directive is Transaction => directive.type === "transaction",
  );
const read = (directives: DirectiveJson[]) =>
  transactionsOf(directives).map((directive) => [
    directive.narration,
    [...directive.tags].sort(),
    [...directive.links].sort(),
    hashEntry(directive),
  ]);

/** A ledger of one `"qa" "same"` transaction with `header` after its strings. */
const single = (header: string, prefix = "") =>
  [
    ...OPENS,
    "",
    `${prefix}2026-09-05 * "qa" "same" ${header}`,
    ...posted("0.01"),
    "",
  ].join("\n");

async function parsed(text: string) {
  return parseLedgerFiles({ "main.bean": text }, "main.bean", {
    today: "2099-01-01",
  });
}

export async function verifyRepeatedHeaderTags(): Promise<void> {
  const text = REPRO.join("\n");
  // The raw engine still reads the repeat. Once it reads a set, delete
  // repeated-header-tags.ts and the reads of it.
  const mod = await loadRustledger();
  const raw = mod.Ledger.fromFiles({ "main.bean": text }, "main.bean");
  const rawTags = transactionsOf(raw.getDirectives())[0]?.tags;
  raw.free();
  deepStrictEqual(
    rawTags,
    ["trip", "trip"],
    "the raw engine reads a header's repeated tag once now; check the shapes below with the rewrite gone, then drop the w31-routine/417 workaround",
  );

  const lf = await parsed(text);
  deepStrictEqual(
    { errors: lf.errors.map((error) => error.message), read: read(lf.directives) },
    { errors: [], read: STOCK },
    "each transaction reads its header's tags and links once, as stock 3.2.3 does (w31-routine/417)",
  );
  // With CRLF endings the two-line narration keeps its `\r`, and hashes
  // with it; the sets are the same.
  const crlf = await parsed(REPRO.join("\r\n"));
  deepStrictEqual(
    {
      errors: crlf.errors.map((error) => error.message),
      read: read(crlf.directives).map((row) => row.slice(1, 3)),
    },
    { errors: [], read: STOCK.map((row) => row.slice(1, 3)) },
    "CRLF: each transaction reads its header's tags and links once (w31-routine/417)",
  );

  // `#trip #trip` and `#trip` are one entry: the same hash as stock's.
  for (const header of ["#trip #trip ^inv-1 ^inv-1", "#trip ^inv-1"]) {
    deepStrictEqual(
      read((await parsed(single(header))).directives),
      [["same", ["trip"], ["inv-1"], "93b990fa0edfdb44e2bcab504b0de150"]],
      `${header}: the entry hashes as stock's (w31-routine/417)`,
    );
  }
  // An entry's block, read alone where its source is not located, hashes as
  // the full parse does.
  const parseBlock = await createBookedBlockParser();
  deepStrictEqual(
    read(parseBlock(single("#trip #trip ^inv-1 ^inv-1").split("\n\n")[1]!)),
    [["same", ["trip"], ["inv-1"], "93b990fa0edfdb44e2bcab504b0de150"]],
    "an entry's block reads its header's repeat once (w31-routine/417)",
  );
  // A tag and a link may share a name; each set keeps its own.
  deepStrictEqual(
    read((await parsed(single("#inv-1 #trip #trip ^trip ^trip"))).directives),
    [["same", ["inv-1", "trip"], ["trip"], "b0bc7b0eab11e19179254b4eaa90a921"]],
    "a tag and a link of one name are each read once (w31-routine/417)",
  );
  // A transaction stock's parser reads past an error on its line.
  const recovered = await parsed(
    single("#trip #trip ^inv-1 ^inv-1", "#TODO "),
  );
  deepStrictEqual(
    {
      errors: recovered.errors.map((error) => error.message.split(":")[0]),
      read: read(recovered.directives).map((row) => row.slice(0, 3)),
    },
    {
      errors: ["syntax error, unexpected TAG"],
      read: [["same", ["trip"], ["inv-1"]]],
    },
    "a transaction read past a tag line reads its header's repeat once (w31-routine/417)",
  );

  // BQL, as bean-query 0.2.0 answers it; the same with a Fava plugin and a
  // pad, whose ledgers BQL reads written out again.
  const plugin = 'plugin "fava.plugins.link_documents"';
  const pad = [
    "2026-01-01 open Equity:Opening USD",
    "2026-01-02 pad Assets:Cash Equity:Opening",
    "2026-01-03 balance Assets:Cash 10.00 USD",
  ];
  for (const [name, ledger] of Object.entries({
    plain: text,
    "a Fava plugin": [plugin, text].join("\n"),
    "a pad": [text, ...pad, ""].join("\n"),
  })) {
    const shell = new LedgerShellService(
      fileMapRepoFactory({ "main.bean": ledger }) as never,
      {} as never,
    );
    const ask = async (query: string) =>
      (
        await shell.queryShell({
          ledgerId: "synthetic/repeated-header-tags",
          userId: undefined,
          query,
        })
      ).table?.rows;
    deepStrictEqual(
      await ask(
        "SELECT narration, tags, links, length(tags), length(links) WHERE account = 'Assets:Cash' AND 'trip' IN tags",
      ),
      [
        ["header twice", "trip", "inv-1", 1, 1],
        ["tags line", "trip", "inv-1", 1, 1],
        ["once", "trip", "inv-1", 1, 1],
        ["two\nlines", "trip", "", 1, 0],
      ],
      `${name}: BQL reads each header's tags and links once (w31-routine/417)`,
    );
    deepStrictEqual(
      await ask("SELECT DISTINCT tags WHERE 'trip' IN tags"),
      [["trip"]],
      `${name}: SELECT DISTINCT tags reads one set (w31-routine/417)`,
    );
  }

  // The journal and the entry's context: the set, the text as written.
  const journal = new LedgerJournalService(
    committingRepo({ "main.bean": text }).factory as never,
    {} as never,
  );
  const params = {
    ledgerId: "synthetic/repeated-header-tags",
    userId: undefined,
  };
  const rows = (
    await journal.getJournal({
      ...params,
      query: { includeSource: true, limit: 100 },
    })
  ).data as unknown as Array<{
    entry_hash: string;
    narration?: string;
    tags?: string[];
    links?: string[];
    source?: { text: string } | null;
  }>;
  const twice = rows.find((row) => row.narration === "header twice");
  deepStrictEqual(
    {
      tags: twice?.tags,
      links: twice?.links,
      entryHash: twice?.entry_hash,
      source: twice?.source?.text.split("\n")[0],
    },
    {
      tags: ["trip"],
      links: ["inv-1"],
      entryHash: STOCK[0]![3],
      source: REPRO[4],
    },
    "the journal lists the set and serves the entry as written (w31-routine/417)",
  );
  const context = await journal.getContext({
    ...params,
    entryHash: twice!.entry_hash,
  });
  const entry = context.entry as { tags?: string[]; links?: string[] };
  deepStrictEqual(
    {
      tags: entry.tags,
      links: entry.links,
      slice: context.slice.split("\n")[0],
    },
    { tags: ["trip"], links: ["inv-1"], slice: REPRO[4] },
    "the entry's context opens it with the set, as written (w31-routine/417)",
  );

  // A typed write writes each tag and link once, as Fava 1.31 does, and
  // reads back as the entry it names.
  const typed = entryInputToText({
    type: "transaction",
    entry: {
      date: "2026-09-05",
      flag: "*",
      payee: "qa",
      narration: "same",
      tags: ["trip", "trip"],
      links: ["inv-1", "inv-1"],
      postings: [
        {
          account: "Expenses:Food:Coffee",
          units: { number: "0.01", currency: "USD" },
        },
        { account: "Assets:Cash", units: { number: "-0.01", currency: "USD" } },
      ],
    },
  });
  deepStrictEqual(
    typed.split("\n")[0],
    '2026-09-05 * "qa" "same" #trip ^inv-1',
    "a typed write writes each tag and link once (w31-routine/417)",
  );
  deepStrictEqual(
    read((await parsed([...OPENS, "", typed].join("\n"))).directives),
    [["same", ["trip"], ["inv-1"], "93b990fa0edfdb44e2bcab504b0de150"]],
    "the typed write reads back as stock's entry (w31-routine/417)",
  );
  console.log(
    "✓ a tag or link a transaction's header writes twice reads once, as stock's set: the parse, BQL, the journal, the Entry Context, the entry hash and a typed write (w31-routine/417)",
  );
}
