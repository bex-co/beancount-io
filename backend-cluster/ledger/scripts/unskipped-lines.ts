/**
 * Column-0 lines stock's lexer does not skip, on the live engine through the
 * real parse (w31/244): `#` and a tag character (`#TODO reconcile`, `#2026`)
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
import { parseLedgerFiles } from "@/foundation/rustledger/engine";
import { loadRustledger } from "@/foundation/rustledger/loader";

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
    "the raw engine places an error on a column-0 line stock's lexer does not skip; check it gives stock's error, then drop the w31/244 rule",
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
    "each column-0 line stock's lexer does not skip is its syntax error, at its line, and each line it skips stays clean (w31/244)",
  );
  deepStrictEqual(
    snapshot.directives
      .filter((directive) => directive.type === "transaction")
      .map((directive) => directive.narration),
    ["below the rows"],
    "the engine still reads the lines as comments, so the entry below them books (w31/244)",
  );
  console.log(
    "✓ a column-0 `#TODO`, `#2026` or lone `#`, `*`, `:`, `!` or `%` line stock's lexer does not skip is its syntax error (w31/244)",
  );
}
