/**
 * Column-0 lines stock's lexer does not skip, on the live engine through the
 * real parse (w31-routine/244): `#` and a tag character (`#TODO reconcile`, `#2026`)
 * is a tag, and a line holding only `#`, `*`, `:`, `!`, `&`, `?` or `%` is a
 * token of its own. Stock 3.2.3's `bean-check`, `bea check` and Fava refuse
 * each; `parseableFiles` hands the engine every such line as a `;` comment,
 * so the ledger read them clean.
 *
 * The errors below are stock's on the same text, at stock's lines; the
 * service adds what to write after the colon. Two blank lines stand between
 * the rows, so stock's parser is no longer quiet after the row above.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import type { DirectiveJson } from "@rustledger/wasm";
import { parseLedgerFiles } from "@/foundation/rustledger/engine";
import { loadRustledger } from "@/foundation/rustledger/loader";
import { surfaces, units } from "./bare-total-cost-sale";

const ROWS = ["#TODO reconcile", "#2026", "#", "*", ":", "!", "%"];
const CONTROLS = ["# comment", "#!shebang", "##x", "* heading", ":tag:", "!x"];

const LEDGER = [
  "2026-01-01 open Assets:Cash USD",
  "2026-01-01 open Expenses:Food",
  "",
  ...CONTROLS,
  ...ROWS.flatMap((row) => ["", "", row]),
  '2026-01-02 * "below the rows"',
  "  Expenses:Food  1 USD",
  "  Assets:Cash",
  "",
].join("\n");

const TAG_LINE =
  "a line that starts with # and a letter, a digit or one of -_/. starts with a tag, not a comment, and no entry starts with a tag; begin a comment with ; (or with # and a space)";
const lone = (token: string, mark: string) =>
  `syntax error, unexpected ${token}: Beancount skips a line that starts with *, #, :, !, &, ? or % only when more follows on it, so a ${mark} alone is a token, not a comment; write ; for an empty comment line`;

export async function verifyUnskippedLines(): Promise<void> {
  // The raw engine gives none of these lines stock's error at its line: it
  // reads a lone `#`, `*` or `%` clean, and refuses the rest unlocated, which
  // `commentSkippedLines` hides. Once it gives each stock's error, drop
  // UNSKIPPED_LINE's rule from `stock-syntax-errors.ts` and stop commenting
  // these lines.
  const mod = await loadRustledger();
  const raw = mod.Ledger.fromFiles({ "main.bean": LEDGER }, "main.bean");
  const located = raw
    .getErrors()
    .filter((error) => error.line !== null && error.line !== undefined)
    .map((error) => `${error.line} ${error.message}`);
  raw.free();
  deepStrictEqual(
    located,
    [],
    "the raw engine places an error on a column-0 line stock's lexer does not skip; check it gives stock's error, then drop the w31-routine/244 rule",
  );

  const snapshot = await parseLedgerFiles(
    { "main.bean": LEDGER },
    "main.bean",
    { today: "2099-01-01" },
  );
  deepStrictEqual(
    snapshot.errors
      .filter((error) => error.severity === "error")
      .map((error) => `${error.line}:${error.column} ${error.message}`),
    [
      `12:1 syntax error, unexpected TAG: ${TAG_LINE}`,
      "12:7 Invalid token: 'reconcile'",
      `15:1 syntax error, unexpected TAG: ${TAG_LINE}`,
      `18:1 ${lone("HASH", "#")}`,
      `21:1 ${lone("ASTERISK", "*")}`,
      `24:1 ${lone("COLON", ":")}`,
      `27:1 ${lone("FLAG", "!")}`,
      `30:1 ${lone("FLAG", "%")}`,
    ],
    "each column-0 line stock's lexer does not skip is its syntax error, at its line, and each line it skips stays clean (w31-routine/244)",
  );
  deepStrictEqual(
    snapshot.directives
      .filter((directive) => directive.type === "transaction")
      .map((directive) => directive.narration),
    ["below the rows"],
    "the engine still reads the lines as comments, so the entry below them books (w31-routine/244)",
  );
  console.log(
    "✓ a column-0 `#TODO`, `#2026` or lone `#`, `*`, `:`, `!` or `%` line stock's lexer does not skip is its syntax error (w31-routine/244)",
  );
}

/** The note's ledger before the dry run, `Assets:Cash` at 49.75 USD (w31-routine/269). */
const FUNDED = [
  "2026-01-01 open Assets:Cash USD",
  "2026-01-01 open Expenses:Food:Coffee",
  "2026-01-01 open Equity:Opening",
  "",
  '2026-01-02 * "fund"',
  "  Assets:Cash  49.75 USD",
  "  Equity:Opening",
  "",
];
const COFFEE_POSTINGS = [
  "  Assets:Cash                 -4.50 USD",
  "  Expenses:Food:Coffee         4.50 USD",
];
const BALANCE = ["", "2026-09-01 balance Assets:Cash  45.25 USD", ""];

/**
 * A tag line read as stock reads it, on the live engine through the real
 * services (w31-routine/269): a quote on it opens a string that runs to the next `"`
 * and drops the entry it runs into, and a dated directive after the tag books.
 * The errors and balances are stock 3.2.3's `bean-check` on the same text.
 */
export async function verifyTagLines(): Promise<void> {
  const repro = (...lines: string[]) =>
    [...FUNDED, ...lines, ...BALANCE].join("\n");
  const quoted = repro(
    '#NOTE bought a 27" monitor, ask about the refund',
    "",
    "2026-08-30 open Expenses:Food:Tea",
    "",
    '2026-08-30 * "Coffee qa-20261202-r21"',
    ...COFFEE_POSTINGS,
  );
  const dated = repro(
    '#review 2026-08-30 * "Coffee qa-20261202-r21"',
    ...COFFEE_POSTINGS,
  );

  // The raw engine refuses a tag line, so the postings of the directive after
  // it are lines it refuses too. Once it books that directive, drop
  // `withDeclarationsRecovered`'s shift.
  const mod = await loadRustledger();
  const raw = mod.Ledger.fromFiles({ "main.bean": dated }, "main.bean");
  const rawNarrations = raw
    .getDirectives()
    .flatMap((directive: DirectiveJson) =>
      directive.type === "transaction" ? [directive.narration] : [],
    );
  raw.free();
  deepStrictEqual(
    rawNarrations,
    ["fund"],
    "the raw engine books a dated directive after a tag now; check it gives stock's errors, then drop the w31-routine/269 shift",
  );

  const tagError = `syntax error, unexpected TAG: ${TAG_LINE}`;
  const quotedRead = await surfaces("tag-line-quote", quoted);
  deepStrictEqual(
    {
      errors: [...quotedRead.errors].sort(
        (a, b) =>
          Number(a[0]) - Number(b[0]) ||
          String(a[1]).localeCompare(String(b[1])),
      ),
      balances: quotedRead.balances,
    },
    {
      errors: [
        [9, "Invalid token: 'a'"],
        [9, "Invalid token: 'bought'"],
        [9, tagError],
        [13, "Invalid token: 'Coffee'"],
        [13, `Invalid token: 'qa-20261202-r21"'`],
        [
          17,
          "Balance failed for Assets:Cash: expected 45.25 USD, got 49.75 USD",
        ],
      ],
      balances: [["Assets:Cash", units("49.75", "USD")]],
    },
    "a quote on a tag line opens a string that drops the open and the coffee it runs into (w31-routine/269)",
  );
  const { directives } = await parseLedgerFiles(
    { "main.bean": quoted },
    "main.bean",
    { today: "2099-01-01" },
  );
  deepStrictEqual(
    directives.flatMap((directive) =>
      directive.type === "open" ? [directive.account] : [],
    ),
    ["Assets:Cash", "Expenses:Food:Coffee", "Equity:Opening"],
    "the engine is handed no open a tag line's string holds (w31-routine/269)",
  );

  const datedRead = await surfaces("tag-line-directive", dated);
  deepStrictEqual(
    { errors: datedRead.errors, balances: datedRead.balances },
    {
      errors: [[9, tagError]],
      balances: [["Assets:Cash", units("45.25", "USD")]],
    },
    "a dated directive after a tag books, and the balance after it passes (w31-routine/269)",
  );
  console.log(
    "✓ a tag line's quote opens a string to the next quote, and a dated directive after its tag books (w31-routine/269)",
  );
}
