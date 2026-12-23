/**
 * A carriage return that ends no CRLF pair, on the live engine through the
 * real services (w31-routine/347). Beancount 3.2.3's lexer reads such a `\r` as
 * whitespace, and counts lines only at `\n`: a file whose lines end `\r\r\n`
 * (a CRLF file converted to CRLF again) reads clean in `bean-check`, `bea
 * check` and Fava. rustledger 0.24.0 refused every such `\r` as `parse
 * error: unexpected input` and dropped the directive around it, so the
 * note's QA ledger went from 0 errors to 103 and every balance lost its
 * entries.
 *
 * Each shape below is the item's ledger with a `\r` placed where stock reads
 * whitespace, and reads as stock 3.2.3 reads it: no error, the coffee with
 * both postings, the EUR price, and `Assets:Cash` at -5.00 USD in BQL. The
 * controls are where stock reads a `\r` as more than a space, with stock's
 * own errors and entries. MCP, REST and GraphQL read the ledger, preview a
 * write and serve an entry's source through these services.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import type { DirectiveJson } from "@rustledger/wasm";
import { LedgerDataService } from "@/features/ledger/service/ledger-data-service";
import { LedgerJournalService } from "@/features/ledger/service/ledger-journal-service";
import { LedgerShellService } from "@/features/ledger/service/ledger-shell-service";
import { projectNewLedgerErrors } from "@/features/ledger/utils/new-ledger-errors";
import { parseLedgerFiles } from "@/foundation/rustledger/engine";
import { loadRustledger } from "@/foundation/rustledger/loader";
import { units } from "./bare-total-cost-sale";
import { committingRepo } from "./entry-move";
import { fileMapRepoFactory } from "./single-file-repo";

const BASE = [
  "; coffee",
  "2026-01-01 open Assets:Cash USD",
  "2026-01-01 open Expenses:Food:Coffee USD",
  "",
  '2026-01-05 * "Cafe" "Coffee"',
  '  receipt: "r-1"',
  "  Expenses:Food:Coffee  5.00 USD",
  "  Assets:Cash",
  "",
  "2026-01-06 price EUR 1.10 USD",
  "2026-01-07 balance Assets:Cash -5.00 USD",
];
const LF = `${BASE.join("\n")}\n`;

/** {@link LF} with `old`, which it holds, written `written`. */
function edited(old: string, written: string): string {
  if (!LF.includes(old)) throw new Error(`stray CR shapes: no ${old}`);
  return LF.replace(old, written);
}

/** Line `index` of {@link BASE} ended `\r\r\n`, every other `\n`. */
const lineEndedTwice = (index: number) =>
  BASE.map((line, at) => line + (at === index ? "\r\r\n" : "\n")).join("");

/** Each shape stock reads as {@link LF}. */
const CLEAN: Record<string, string> = {
  "every line ending \\r\\r\\n": LF.replaceAll("\n", "\r\r\n"),
  ...Object.fromEntries(
    BASE.map((_, index) => [
      `line ${index + 1} ending \\r\\r\\n`,
      lineEndedTwice(index),
    ]),
  ),
  "price\\rEUR": edited("price EUR", "price\rEUR"),
  "2026-01-06\\rprice": edited("2026-01-06 price", "2026-01-06\rprice"),
  "Expenses:Food:Coffee\\r 5.00": edited("Coffee  5.00", "Coffee\r 5.00"),
  '"Cafe"\\r"Coffee"': edited('"Cafe" "Coffee"', '"Cafe"\r"Coffee"'),
  "receipt:\\r": edited('receipt: "r-1"', 'receipt:\r"r-1"'),
  "\\r and a space before the line feed": edited("1.10 USD\n", "1.10 USD\r \n"),
  "\\r and a comment before the line feed": edited(
    "1.10 USD\n",
    "1.10 USD\r; c\n",
  ),
  "\\r in a comment": edited("; coffee", "; cof\rfee"),
  "a lone \\r after the last line ending": `${LF}\r`,
  "a whitespace-only line holding \\r": edited(
    "  Assets:Cash\n",
    "  Assets:Cash\n \r \n",
  ),
  "\\r and indent before a comment": edited(
    "  Assets:Cash\n",
    "  Assets:Cash\n  \r; note\n",
  ),
  "\\r before a dated line": edited("2026-01-06 price", "\r2026-01-06 price"),
};

/** What a load reads: each error's line (warnings aside), the transactions, prices and Cash. */
async function read(name: string, source: string) {
  const files = { "main.bean": source };
  const snapshot = await parseLedgerFiles(files, "main.bean", {
    today: "2099-01-01",
  });
  const directives = snapshot.directives as DirectiveJson[];
  const repo = fileMapRepoFactory(files) as never;
  const cash = (
    await new LedgerShellService(repo, {} as never).queryShell({
      ledgerId: `synthetic/stray-cr-${name.replace(/\W+/gu, "-")}`,
      userId: undefined,
      query:
        "SELECT account, sum(position) AS total WHERE account = 'Assets:Cash' GROUP BY account",
    })
  ).table?.rows;
  return {
    errors: snapshot.errors
      .filter((error) => error.severity !== "warning")
      .map((error) => error.line)
      .sort((a, b) => Number(a) - Number(b)),
    transactions: directives.flatMap((directive) =>
      directive.type === "transaction"
        ? [[directive.narration, directive.postings.length]]
        : [],
    ),
    prices: directives.flatMap((directive) =>
      directive.type === "price"
        ? [`${directive.currency} ${directive.amount.number}`]
        : [],
    ),
    cash,
  };
}

const COFFEE = {
  errors: [],
  transactions: [["Coffee", 2]],
  prices: ["EUR 1.10"],
  cash: [["Assets:Cash", units("-5.00", "USD")]],
};

/** The note's append, each line ending `\r\r\n`, after a clean CRLF ledger. */
const BEFORE = [
  "2026-01-01 open Assets:Cash USD",
  "2026-01-01 open Expenses:Food:Coffee USD",
  "2026-01-01 open Equity:Opening",
  "",
  '2026-01-02 * "fund"',
  "  Assets:Cash  49.75 USD",
  "  Equity:Opening",
  "",
].join("\r\n");
const APPENDED = [
  '2026-08-30 * "qa-20261204-r25" "qa-20261204-r25 coffee"',
  "  Expenses:Food:Coffee  4.50 USD",
  "  Assets:Cash",
  "",
  "2026-08-31 balance Assets:Cash  45.25 USD",
  "",
].join("\r\r\n");

export async function verifyStrayCarriageReturns(): Promise<void> {
  // Since 0.25 the raw engine reads a stray `\r` between tokens as stock
  // does, but refuses a line a leading `\r` takes the indent off in its own
  // words (`parse error: unexpected input`, w6/m14), which the scans give as
  // stock's, reading the source with the rewrite. Once the engine says
  // stock's words there too, hand it the source as written
  // (`filesAsStockLexes`); the scans keep the rewrite.
  const mod = await loadRustledger();
  const raw = mod.Ledger.fromFiles(
    { "main.bean": LF.replaceAll("\n", "\r\r\n") },
    "main.bean",
  );
  const rawErrors = raw.getErrors().length;
  raw.free();
  const unindented = mod.parseMultiFile(
    {
      "main.bean": [
        "2026-01-01 open Assets:Cash USD",
        '2026-01-06 * "x"',
        "  Assets:Cash  5 USD",
        "\r  Assets:Bank",
        "",
      ].join("\n"),
    },
    "main.bean",
  );
  deepStrictEqual(
    [rawErrors, unindented.errors.map((error) => [error.line, error.message])],
    [0, [[4, "parse error: unexpected input"]]],
    "the raw engine reads a stray \\r otherwise now; check the shapes below with the engine handed the source as written, then drop the w31-routine/347 rewrite from what it is handed (w6/m14)",
  );

  deepStrictEqual(
    await read("lf", LF),
    COFFEE,
    "the LF ledger reads as stock 3.2.3 reads it",
  );
  for (const [name, source] of Object.entries(CLEAN)) {
    deepStrictEqual(
      await read(name, source),
      COFFEE,
      `${name}: a stray \\r reads as the whitespace stock 3.2.3 reads it as (w31-routine/347)`,
    );
  }

  // Where stock reads a `\r` as more than a space.
  deepStrictEqual(
    (await read("narration", edited('"Coffee"', '"Cof\rfee"'))).transactions,
    [["Cof\rfee", 2]],
    "a \\r inside a string stays the string's text (w31-routine/347)",
  );
  deepStrictEqual(
    await read("indent", edited("  Assets:Cash\n", "\r  Assets:Cash\n")),
    {
      errors: [5, 8, 11],
      transactions: [["Coffee", 1]],
      prices: ["EUR 1.10"],
      cash: [],
    },
    "a \\r before an indent takes it away, as stock's indent rule does: the posting is refused and ends the transaction (w31-routine/347)",
  );
  deepStrictEqual(
    await read(
      "capital",
      edited(
        "2026-01-06 price EUR 1.10 USD",
        "2026-01-06 price EUR 1.10 USD\n2026-01-06 price V\r2 USD",
      ),
    ),
    { ...COFFEE, errors: [11] },
    "a capital alone before a \\r is stock's invalid token, and its price is dropped (w31-routine/347)",
  );
  deepStrictEqual(
    (await read("star", edited("; coffee", "\r* coffee"))).errors,
    [1, 1],
    "a \\r before a star is no line Beancount skips (w31-routine/347)",
  );

  // Every write preview and gate (appendLedgerText, updateLedgerFiles, REST
  // and GraphQL) diffs this error list: the note's append previews clean.
  const { factory } = committingRepo({ "main.bean": BEFORE });
  const service = new LedgerDataService(factory as never, {} as never);
  const params = { ledgerId: "synthetic/stray-cr", userId: undefined };
  const projected = await projectNewLedgerErrors(
    await service.checkProjectedErrors({
      ...params,
      overlays: [
        {
          path: "main.bean",
          content: Buffer.from(`${BEFORE}${APPENDED}`).toString("base64"),
        },
      ],
    }),
    () => service.getErrors(params),
  );
  deepStrictEqual(
    [projected.errorsBefore, projected.newErrors],
    [0, []],
    "the note's \\r\\r\\n append previews no new error (w31-routine/347)",
  );

  // Each entry of a `\r\r\n` ledger is served its source as written.
  const crcrlf = LF.replaceAll("\n", "\r\r\n");
  const journal = new LedgerJournalService(
    committingRepo({ "main.bean": crcrlf }).factory as never,
    {} as never,
  );
  const rows = (
    await journal.getJournal({
      ledgerId: "synthetic/stray-cr-source",
      userId: undefined,
      query: { includeSource: true, limit: 100 },
    })
  ).data as unknown as Array<{ source?: { text: string } | null }>;
  deepStrictEqual(
    rows.map((row) => row.source?.text),
    [
      "2026-01-07 balance Assets:Cash -5.00 USD\r\r",
      "2026-01-06 price EUR 1.10 USD\r\r",
      [
        '2026-01-05 * "Cafe" "Coffee"\r\r',
        '  receipt: "r-1"\r\r',
        "  Expenses:Food:Coffee  5.00 USD\r\r",
        "  Assets:Cash\r\r",
      ].join("\n"),
      "2026-01-01 open Expenses:Food:Coffee USD\r\r",
      "2026-01-01 open Assets:Cash USD\r\r",
    ],
    "every entry of a \\r\\r\\n ledger is served its own text (w31-routine/347)",
  );
}
