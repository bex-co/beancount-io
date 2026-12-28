/**
 * A comment or a key under a posting, indented no deeper than it, on the live
 * engine through the real services (w31-routine/348). Beancount 3.2.3 gives each key
 * written after a posting to that posting, whatever its indent, and skips an
 * indented comment there. rustledger 0.24.0 ends the posting's metadata at a
 * comment no deeper than the posting, or a key less deep, and gave the keys
 * after it to the transaction: BQL's `meta('receipt')` read NULL on the
 * posting, the journal and an entry's context showed the key on the
 * transaction, and `link_documents` matched a posting's document under every
 * account of the entry.
 *
 * Each shape below reads as stock 3.2.3 reads it (checked with
 * `loader.load_file` on 2026-12-04), with LF, CRLF and `\r\r\n` endings: the
 * controls are a comment deeper than the posting, one above the
 * transaction's own key, and a blank line, which ends the transaction for
 * both. MCP, REST and GraphQL read the ledger, query it and open an entry
 * through these services.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import type { DirectiveJson } from "@rustledger/wasm";
import { LedgerJournalService } from "@/features/ledger/service/ledger-journal-service";
import { LedgerShellService } from "@/features/ledger/service/ledger-shell-service";
import { parseLedgerFiles } from "@/foundation/rustledger/engine";
import { loadRustledger } from "@/foundation/rustledger/loader";
import { committingRepo } from "./entry-move";
import { fileMapRepoFactory } from "./single-file-repo";

const HEAD = [
  'option "operating_currency" "USD"',
  "2026-01-01 open Assets:Cash USD",
  "2026-01-01 open Expenses:Food USD",
  "",
  '2026-01-02 * "Lunch"',
];
const RECEIPT = '    receipt: "r-1"';

/** Each transaction body, and where stock 3.2.3 puts `receipt`, with its value. */
const SHAPES: Record<string, { body: string[]; owner: string[] }> = {
  "a comment at the posting's indent": {
    body: [
      "  Expenses:Food  10.00 USD",
      "  ; receipt below",
      RECEIPT,
      "  Assets:Cash",
    ],
    owner: ["Expenses:Food r-1"],
  },
  "a comment less deep than the posting": {
    body: [
      "  Expenses:Food  10.00 USD",
      " ; receipt below",
      RECEIPT,
      "  Assets:Cash",
    ],
    owner: ["Expenses:Food r-1"],
  },
  "two comments": {
    body: [
      "  Expenses:Food  10.00 USD",
      "  ; receipt",
      "  ; below",
      RECEIPT,
      "  Assets:Cash",
    ],
    owner: ["Expenses:Food r-1"],
  },
  "a bare ;": {
    body: ["  Expenses:Food  10.00 USD", "  ;", RECEIPT, "  Assets:Cash"],
    owner: ["Expenses:Food r-1"],
  },
  tabs: {
    body: [
      "\tExpenses:Food  10.00 USD",
      "\t; receipt below",
      '\t\treceipt: "r-1"',
      "\tAssets:Cash",
    ],
    owner: ["Expenses:Food r-1"],
  },
  "a tab under a four-space posting": {
    body: [
      "    Expenses:Food  10.00 USD",
      "\t; receipt below",
      '      receipt: "r-1"',
      "    Assets:Cash",
    ],
    owner: ["Expenses:Food r-1"],
  },
  "a comment after the posting's own key": {
    body: [
      "  Expenses:Food  10.00 USD",
      '    memo: "lunch"',
      "  ; receipt below",
      RECEIPT,
      "  Assets:Cash",
    ],
    owner: ["Expenses:Food r-1"],
  },
  "a comment under the last posting": {
    body: [
      "  Assets:Cash  -10.00 USD",
      "  Expenses:Food",
      "  ; receipt below",
      RECEIPT,
    ],
    owner: ["Expenses:Food r-1"],
  },
  "a key two tabs deep under a four-space posting": {
    body: [
      "    Expenses:Food  10.00 USD",
      '\t\treceipt: "r-1"',
      "    Assets:Cash",
    ],
    owner: ["Expenses:Food r-1"],
  },
  "control: a comment deeper than the posting": {
    body: [
      "  Expenses:Food  10.00 USD",
      "    ; receipt below",
      RECEIPT,
      "  Assets:Cash",
    ],
    owner: ["Expenses:Food r-1"],
  },
  "control: a comment above the transaction's key": {
    body: [
      "  ; receipt below",
      '  receipt: "r-1"',
      "  Expenses:Food  10.00 USD",
      "  Assets:Cash",
    ],
    owner: ["transaction r-1"],
  },
  // The engine let the posting's key overwrite the transaction's own.
  "a key the transaction has too": {
    body: [
      '  receipt: "r-0"',
      "  Expenses:Food  10.00 USD",
      "  ; receipt below",
      RECEIPT,
      "  Assets:Cash",
    ],
    owner: ["transaction r-0", "Expenses:Food r-1"],
  },
  // Stock refuses the key's line (`unexpected INDENT`) and keeps it nowhere.
  "control: a blank line": {
    body: ["  Expenses:Food  10.00 USD", "", RECEIPT, "  Assets:Cash"],
    owner: [],
  },
};
const ENDINGS = { LF: "\n", CRLF: "\r\n", "\\r\\r\\n": "\r\r\n" };

/** Where a load puts `receipt`, the transaction or a posting's account, and its value. */
function receiptOwners(directives: DirectiveJson[]): string[] {
  const owners: string[] = [];
  for (const directive of directives) {
    if (directive.type !== "transaction") continue;
    const own = directive.meta?.receipt;
    if (own !== undefined) owners.push(`transaction ${String(own)}`);
    for (const { account, meta } of directive.postings) {
      if (meta?.receipt !== undefined) {
        owners.push(`${account} ${String(meta.receipt)}`);
      }
    }
  }
  return owners;
}

const LEDGER = [
  ...HEAD,
  ...SHAPES["a comment at the posting's indent"]!.body,
  "",
].join("\n");

const DOCUMENTS = [
  'option "operating_currency" "USD"',
  'plugin "fava.plugins.link_documents"',
  "",
  "2026-01-01 open Assets:Cash USD",
  "2026-01-01 open Expenses:Food USD",
  "",
  '2026-01-02 document Assets:Cash "docs/r.pdf"',
  '2026-01-05 * "qa" "filed under the other posting\'s account"',
  "  Expenses:Food  5.00 USD",
  "  ; the receipt",
  '    document: "r.pdf"',
  "  Assets:Cash",
  '2026-01-06 * "qa" "filed under its posting\'s account"',
  "  Expenses:Food  5.00 USD",
  "  Assets:Cash",
  "  ; the receipt",
  '    document: "r.pdf"',
  "",
].join("\n");

export async function verifyPostingComments(): Promise<void> {
  // Since 0.25 the raw engine keeps the key on the posting, as stock does
  // (w6/m14). The engine is still handed the comment indented, as the scans
  // and the block parser read it: check the shapes below with the rewrite
  // gone, then delete posting-comments.ts and the reads of it.
  const mod = await loadRustledger();
  const raw = mod.Ledger.fromFiles({ "main.bean": LEDGER }, "main.bean");
  const rawOwners = receiptOwners(raw.getDirectives());
  raw.free();
  deepStrictEqual(
    rawOwners,
    ["Expenses:Food r-1"],
    "the raw engine gives a key under a comment at the posting's indent to the transaction again; keep the w31-routine/348 rewrite (w6/m14)",
  );

  for (const [name, { body, owner }] of Object.entries(SHAPES)) {
    for (const [ending, end] of Object.entries(ENDINGS)) {
      const { directives } = await parseLedgerFiles(
        { "main.bean": [...HEAD, ...body, ""].join(end) },
        "main.bean",
        { today: "2099-01-01" },
      );
      deepStrictEqual(
        receiptOwners(directives),
        owner,
        `${name} (${ending}): receipt is where stock 3.2.3 reads it (w31-routine/348)`,
      );
    }
  }

  // BQL, as bean-query 3.2.3 answers it.
  const shell = new LedgerShellService(
    fileMapRepoFactory({ "main.bean": LEDGER }) as never,
    {} as never,
  );
  const ask = async (query: string) =>
    (
      await shell.queryShell({
        ledgerId: "synthetic/posting-comments",
        userId: undefined,
        query,
      })
    ).table?.rows;
  deepStrictEqual(
    await ask("SELECT account, meta('receipt') AS r FROM #postings"),
    [
      ["Expenses:Food", "r-1"],
      ["Assets:Cash", null],
    ],
    "BQL reads the key on its posting (w31-routine/348)",
  );
  deepStrictEqual(
    await ask("SELECT date, entry_meta('receipt') AS r"),
    [
      ["2026-01-02", null],
      ["2026-01-02", null],
    ],
    "BQL reads no such key on the transaction (w31-routine/348)",
  );

  // The journal and the entry's context: the key on its posting, the text
  // as written.
  const journal = new LedgerJournalService(
    committingRepo({ "main.bean": LEDGER }).factory as never,
    {} as never,
  );
  const params = { ledgerId: "synthetic/posting-comments", userId: undefined };
  const rows = (
    await journal.getJournal({
      ...params,
      query: { includeSource: true, limit: 100 },
    })
  ).data as unknown as Array<{
    entry_hash: string;
    meta?: Record<string, unknown> | null;
    postings?: Array<{
      account: string;
      meta?: Record<string, unknown> | null;
    }>;
    source?: { text: string } | null;
  }>;
  const lunch = rows.find((row) => row.postings !== undefined);
  const written = SHAPES["a comment at the posting's indent"]!.body;
  deepStrictEqual(
    {
      meta: lunch?.meta ?? null,
      postings: lunch?.postings?.map((posting) => [
        posting.account,
        posting.meta ?? null,
      ]),
      source: lunch?.source?.text,
    },
    {
      meta: null,
      postings: [
        ["Expenses:Food", { receipt: "r-1" }],
        ["Assets:Cash", null],
      ],
      source: [HEAD[4], ...written].join("\n"),
    },
    "the journal serves the key on its posting and the entry as written (w31-routine/348)",
  );
  const context = await journal.getContext({
    ...params,
    entryHash: lunch!.entry_hash,
  });
  const entry = context.entry as {
    postings?: Array<{
      account: string;
      meta?: Record<string, unknown> | null;
    }>;
  };
  deepStrictEqual(
    {
      postings: entry.postings?.map((posting) => [
        posting.account,
        posting.meta ?? null,
      ]),
      slice: context.slice,
    },
    {
      postings: [
        ["Expenses:Food", { receipt: "r-1" }],
        ["Assets:Cash", null],
      ],
      slice: [HEAD[4], ...written].join("\n"),
    },
    "the entry's context opens it with the key on its posting (w31-routine/348)",
  );

  // link_documents matches a posting's document under that posting's
  // account only, as Fava 1.31 does: the first is not found, the second is.
  const documents = await parseLedgerFiles(
    { "main.bean": DOCUMENTS },
    "main.bean",
    { repoPaths: ["main.bean", "docs/r.pdf"], today: "2099-01-01" },
  );
  deepStrictEqual(
    {
      errors: documents.errors.map((error) => `${error.line} ${error.message}`),
      links: documents.directives
        .filter((directive) => directive.type !== "open")
        .map((directive) => [
          directive.type,
          "links" in directive ? (directive.links ?? []) : [],
        ]),
    },
    {
      errors: ["8 Document not found: 'r.pdf'"],
      links: [
        ["document", ["dok-2026-01-06"]],
        ["transaction", []],
        ["transaction", ["dok-2026-01-06"]],
      ],
    },
    "link_documents reads a posting's document under its posting's account, as Fava 1.31 does (w31-routine/348)",
  );
}
