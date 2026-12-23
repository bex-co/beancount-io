/**
 * Line spellings stock's grammar refuses and rustledger 0.24.0 reads past, on
 * the live engine through the real parse (w31-routine/243): an `open` currency list
 * with a comma that no currency follows (`USD,`, `USD,,EUR`, `USD, "FIFO"`),
 * a `balance` with a comma between its tolerance and its currency, an
 * `option` or `plugin` short of its strings, and a `pushmeta` with two values.
 * Stock 3.2.3's `bean-check`, `bea check` and Fava refuse each; the engine
 * read them clean, and pushed `"a"` onto the entry below the `pushmeta`.
 *
 * The errors below are stock's on the same text, at stock's lines (an end of
 * line is placed on the next line); the service adds what to write after the
 * colon. Stock's `popmeta` error reads `Attempting to pop absent metadata
 * key: 'qa-r6'`; the service keeps the engine's words for it.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import { parseLedgerFiles } from "@/foundation/rustledger/engine";
import { loadRustledger } from "@/foundation/rustledger/loader";

const LEDGER = [
  "2026-01-01 open Assets:Cash USD",
  "2026-01-01 open Equity:Opening",
  "",
  '2026-01-02 * "fund"',
  "  Assets:Cash  49.75 USD",
  "  Equity:Opening",
  "",
  "2026-09-01 open Assets:A USD,",
  "",
  "2026-09-01 open Assets:B USD,,EUR",
  '2026-09-01 open Assets:C USD, "FIFO"',
  "2026-09-01 balance Assets:Cash 49.75 ~ 0.01, USD",
  'option "title"',
  "",
  "plugin",
  "",
  'pushmeta qa-r6: "a" "b"',
  'pushmeta qa-r7: "kept"',
  '2026-09-02 * "under the pushes"',
  "  Assets:Cash  1 USD",
  "  Equity:Opening",
  "popmeta qa-r7:",
  "popmeta qa-r6:",
  "",
].join("\n");

const LIST_ITEM =
  "expecting CAPITAL or CURRENCY: a comma in an open directive's currencies stands between two of them (USD,EUR)";

export async function verifyStockStatements(): Promise<void> {
  // Since 0.25 the raw engine refuses each line itself, but in its own words,
  // and an error stock places on the line after (an open's trailing comma,
  // an option or plugin with no string) on the line itself (w6/m14). Once it
  // says stock's, drop the readings in `stock-statements.ts`, the `expect`
  // calls in the OPEN and BALANCE readings, and `withoutRefusedStatements`.
  const mod = await loadRustledger();
  const raw = mod.Ledger.fromFiles({ "main.bean": LEDGER }, "main.bean");
  const rawErrors = raw.getErrors().map((error) => error.message);
  raw.free();
  const stockWords = mod
    .parseMultiFile({ "main.bean": LEDGER }, "main.bean")
    .errors.some((error) => error.message.startsWith("syntax error"));
  deepStrictEqual(
    [rawErrors, stockWords],
    [["parse errors in main.bean"], false],
    "the raw engine says stock's words for a line stock's grammar refuses now, or reads it clean again; check it gives stock's errors, then drop the w31-routine/243 readings (w6/m14)",
  );

  const snapshot = await parseLedgerFiles({ "main.bean": LEDGER }, "main.bean", {
    today: "2099-01-01",
  });
  deepStrictEqual(
    snapshot.errors
      .filter((error) => error.severity === "error")
      .map((error) => `${error.line} ${error.message}`)
      .sort(),
    [
      `9 syntax error, unexpected EOL, ${LIST_ITEM}`,
      `10 syntax error, unexpected COMMA, ${LIST_ITEM}`,
      `11 syntax error, unexpected STRING, ${LIST_ITEM}`,
      "12 syntax error, unexpected COMMA: a balance is a number, an optional ~ and tolerance, then its currency (49.75 ~ 0.01 USD), nothing between them",
      '14 syntax error, unexpected EOL, expecting STRING: an option is two strings, its name and its value (option "title" "Household"), so this one is not set',
      "16 syntax error, unexpected EOL, expecting STRING: a plugin is its module's name and an optional configuration, each a string, then at most a ; comment, so this one does not run",
      '17 syntax error, unexpected STRING, expecting end of file or EOL: a pushmeta is one key and at most one value (pushmeta trip: "Paris"), so nothing is pushed',
      "23 popmeta attempted on key 'qa-r6' which was never pushed",
    ].sort(),
    "each line stock's grammar refuses is its syntax error, at its line (w31-routine/243)",
  );
  const entry = snapshot.directives.find(
    (directive) =>
      directive.type === "transaction" &&
      directive.narration === "under the pushes",
  );
  deepStrictEqual(
    [entry?.meta?.["qa-r6"], entry?.meta?.["qa-r7"]],
    [undefined, "kept"],
    "a pushmeta stock refuses pushes nothing; the one beside it still does (w31-routine/243)",
  );
  console.log(
    "✓ an open, balance, option, plugin or pushmeta line stock's grammar refuses is its syntax error, and the refused pushmeta pushes nothing (w31-routine/243)",
  );
}
