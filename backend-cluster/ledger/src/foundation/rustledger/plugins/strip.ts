import type { BeancountError, FileMap } from "@rustledger/wasm";
import { OPS_PLUGIN_FUNCTIONS } from "../ops-plugins";
import { refusedPlugin } from "../plugin-typos";
import { withStockBookingMethods } from "../stock-booking-methods";
import { decodeStringLiteral, scanDirectives } from "./collect-plugins";
import { pluginError } from "./types";

/**
 * `source`'s lines as Beancount counts them (a `\n`, a CRLF's `\r` with it),
 * to blank or replace by 0-based index and join again with the line breaks
 * `source` used: a CRLF, or a `\r` inside a string that spans lines, stays
 * as written (w31-routine/347).
 */
function linesWithBreaks(source: string) {
  // `split` keeps the separators at odd indexes: lines are the even ones.
  const parts = source.split(/(\r?\n)/u);
  return {
    set(index: number, line: string) {
      if (2 * index < parts.length) parts[2 * index] = line;
    },
    /** Each line from `start` up to `end`, exclusive, written empty. */
    blank(start: number, end: number) {
      for (let index = start; index < end; index += 1) this.set(index, "");
    },
    text: () => parts.join(""),
  };
}

/** The python-only plugin namespace the WASM engine cannot run (emits `E8005`). */
const FAVA_PREFIX = "fava.plugins.";

interface StrippedPlugin {
  name: string;
  /** 1-based line number of the stripped `plugin` directive in the entry-point. */
  line: number;
}

export interface StripResult {
  /** The FileMap with `fava.plugins.*` lines blanked (same ref if nothing changed). */
  strippedFiles: FileMap;
  stripped: StrippedPlugin[];
}

/**
 * Blank every `plugin "fava.plugins.*"` line in the entry-point file so the WASM
 * parser does not emit `E8005: requires the python-plugins feature` (which would
 * flip `isValid()` to false). fava plugins are reimplemented in the TS post-parse
 * layer instead (see `plugins/index.ts`).
 *
 * The line is blanked **in place** (not removed) so line numbers of every other
 * directive — and therefore the source locations of any remaining errors — are
 * preserved. Native beancount plugins (e.g. `beancount.plugins.auto_accounts`)
 * never carry the `fava.plugins.` prefix and are left untouched for the WASM to
 * run. Beancount only reads `plugin` directives from the entry-point file
 * (`include`d files are ignored), so only that file is scanned.
 */
export function stripFavaPlugins(
  files: FileMap,
  entryPoint: string,
): StripResult {
  const stripped: StrippedPlugin[] = [];
  const strippedFiles = rewritePluginLines(files, entryPoint, (name, line) => {
    if (!name.startsWith(FAVA_PREFIX)) return null;
    stripped.push({ name, line });
    return "";
  });
  return { strippedFiles, stripped };
}

const CURRENCY_ACCOUNTS = "beancount.plugins.currency_accounts";

/** Stock's `currency_accounts.DEFAULT_BASE_ACCOUNT`. */
const DEFAULT_CURRENCY_ACCOUNTS_BASE = "Equity:CurrencyAccounts";

/**
 * Stock's `account.is_valid`: a root component, then one or more `:`-joined
 * components (`ACCOUNT_RE`, full match). It does not check the root against
 * the ledger's five root names.
 */
const VALID_ACCOUNT_RE =
  /^[\p{Lu}][\p{L}\p{Nd}-]*(?::[\p{Lu}\p{Nd}][\p{L}\p{Nd}-]*)+$/u;

/**
 * The base account stock's `currency_accounts` books its legs under: the
 * config without surrounding space when that is a valid account name, and
 * `Equity:CurrencyAccounts` otherwise.
 */
export function currencyAccountsBase(config: string): string {
  const base = config.trim();
  return VALID_ACCOUNT_RE.test(base) ? base : DEFAULT_CURRENCY_ACCOUNTS_BASE;
}

/**
 * Settle each entry-point `plugin` line the engine must not read as written,
 * before it reads it. The check path and the query path both read the
 * result, so reports match `bean-check` and `bean-query` on the same file.
 *
 * - A name stock Beancount cannot import (see {@link refusedPlugin}) is
 *   blanked, so the engine's native plugin of that name never runs, and
 *   reported as an error on its line (w31-routine/172).
 * - One of Beancount's own steps (`beancount.ops.pad`, `.balance`,
 *   `.documents`) is blanked: the engine pads, checks and finds documents
 *   itself, and the parse leaves out what raw mode does not run
 *   (`opsSteps`). With a config, stock calls each of the step's functions
 *   with an argument it does not take, and reports each failure (w31-routine/371).
 * - `currency_accounts` with no config is blanked and reported: stock's
 *   plugin requires its config and fails, where the engine ran it with the
 *   default base. A config that is not a valid account name
 *   (`"CurrencyAccounts"`, `"Equity:trading"`) is handed to the engine as
 *   `Equity:CurrencyAccounts`, stock's fallback, where the engine opened
 *   accounts under the text as written (w31-routine/190).
 *
 * Every line keeps its number.
 */
export function stripUnavailablePlugins(
  files: FileMap,
  entryPoint: string,
): { strippedFiles: FileMap; errors: BeancountError[] } {
  const errors: BeancountError[] = [];
  const report = (message: string, hint: string | null, line: number) =>
    errors.push(
      pluginError(message, { code: "E8005", file: entryPoint, line, hint }),
    );
  const strippedFiles = rewritePluginLines(
    files,
    entryPoint,
    (name, line, rawConfig) => {
      const refused = refusedPlugin(name);
      if (refused !== null) {
        report(refused.message, refused.hint, line);
        return "";
      }
      const steps = OPS_PLUGIN_FUNCTIONS.get(name);
      if (steps !== undefined) {
        if (rawConfig !== undefined) {
          for (const step of steps) {
            errors.push(
              pluginError(
                `Error applying plugin "${name}": ${step}() takes 2 positional arguments but 3 were given`,
                { file: entryPoint, line },
              ),
            );
          }
        }
        return "";
      }
      if (name !== CURRENCY_ACCOUNTS) return null;
      if (rawConfig === undefined) {
        report(
          `Plugin "${name}" needs a configuration string: the base account for its currency accounts`,
          `Add the base account as its config: plugin "${name}" "${DEFAULT_CURRENCY_ACCOUNTS_BASE}"`,
          line,
        );
        return "";
      }
      const base = currencyAccountsBase(decodeStringLiteral(rawConfig));
      return rawConfig === base ? null : `plugin "${name}" "${base}"`;
    },
  );
  return { strippedFiles, errors };
}

/**
 * What the engine runs for each of Beancount's two plugin bundles: `auto` is
 * `auto_accounts` then `implicit_prices`, and `pedantic` ends with
 * `check_drained`, which the engine's own `pedantic` leaves out.
 */
const BUNDLE_MEMBERS = new Map([
  [
    "beancount.plugins.auto",
    ["beancount.plugins.auto_accounts", "beancount.plugins.implicit_prices"],
  ],
  [
    "beancount.plugins.pedantic",
    ["beancount.plugins.pedantic", "beancount.plugins.check_drained"],
  ],
]);

/**
 * Run Beancount's `auto` and `pedantic` bundles as their plugins. The engine
 * has no `auto`, so it refused the plugin with E8005 and opened no account,
 * and its `pedantic` runs no `check_drained`, so closing an account that
 * still held money read clean (w31-routine/155). Each member gets the bundle's
 * config, as Beancount passes it to every member.
 *
 * Plugins run in the order declared, and every other line must keep its
 * number, so the bundle and each plugin directive after it are blanked in
 * place and written again, in order and with the bundle expanded, after the
 * file's last line. A file with a string that never closes is left as it is:
 * written after it, the plugins would be inside it.
 */
export function runPluginBundlesAsMembers(
  files: FileMap,
  entryPoint: string,
): FileMap {
  const source = files[entryPoint];
  if (source === undefined) return files;
  const { plugins, unclosedQuote } = scanDirectives(source);
  const first = plugins.findIndex(({ name }) => BUNDLE_MEMBERS.has(name));
  if (first === -1 || unclosedQuote) return files;
  const lines = linesWithBreaks(source);
  const moved = plugins.slice(first).flatMap((plugin) => {
    lines.blank(plugin.line - 1, plugin.endLine);
    const config =
      plugin.rawConfig === undefined ? "" : ` "${plugin.rawConfig}"`;
    return (
      BUNDLE_MEMBERS.get(plugin.name)?.map(
        (name) => `plugin "${name}"${config}`,
      ) ?? [plugin.text]
    );
  });
  return { ...files, [entryPoint]: [lines.text(), ...moved].join("\n") };
}

/**
 * Hand each `plugin` directive Beancount reads in the entry-point file to
 * `rewrite`, with its decoded name, the 1-based line of its keyword and its
 * config literal as written (`undefined` without one), and put the line it
 * returns in the directive's place, the rest of a directive written over
 * several lines blanked; `null` keeps the directive. Beancount only reads
 * `plugin` directives from the entry point (`include`d files are ignored).
 * The FileMap comes back by reference when nothing changed.
 */
function rewritePluginLines(
  files: FileMap,
  entryPoint: string,
  rewrite: (
    name: string,
    line: number,
    rawConfig: string | undefined,
  ) => string | null,
): FileMap {
  const source = files[entryPoint];
  if (source === undefined) return files;

  let lines: ReturnType<typeof linesWithBreaks> | undefined;
  for (const plugin of scanDirectives(source).plugins) {
    const replacement = rewrite(plugin.name, plugin.line, plugin.rawConfig);
    if (replacement === null) continue;
    lines ??= linesWithBreaks(source);
    lines.blank(plugin.line, plugin.endLine);
    lines.set(plugin.line - 1, replacement);
  }

  return lines === undefined ? files : { ...files, [entryPoint]: lines.text() };
}

/**
 * Neutralize every `option` and `plugin` directive in the ledger's INCLUDED
 * (non-entry-point) files, so the WASM does not apply them.
 *
 * Beancount applies `option`/`plugin` directives ONLY from the top-level
 * entry-point file — the same ones in `include`d files take no effect beyond
 * their own file (verified live; see
 * {@link "./collect-plugins".collectLedgerPlugins}), with one exception: its
 * loader adds each included file's `operating_currency` to the entry file's.
 * It still checks each included `option` line as it reads it; the parse
 * reports those errors itself (`included-option-errors.ts`, w31-routine/335). The parse adds those itself, in stock's order (see
 * `aggregateOperatingCurrencies`, w31-routine/182). The rustledger WASM instead applies
 * every option from every file, which can invalidate an otherwise-valid
 * ledger: e.g. an included `option "name_assets" "Actif"` renames the Assets
 * root, so the entry-point's `Assets:Cash` postings fail with `E1005` even
 * though real Beancount would have ignored the included option entirely.
 *
 * Each directive is blanked **in place** (not removed), every line of one
 * whose string runs over several (w31-routine/237), so every other directive's line
 * number — and therefore the source location of any remaining error — is
 * preserved. The entry-point file is never touched (its
 * options/plugins are authoritative). A ledger with no includes, or whose
 * includes carry no option/plugin lines, is returned by reference unchanged.
 *
 * Stock does read an included file's `booking_method` for one thing: an
 * `open` in that file whose method is no `Booking` name opens with it. Such a
 * method is written as that one first (w31-routine/246).
 */
export function neutralizeIncludedOptionsAndPlugins(
  files: FileMap,
  entryPoint: string,
): FileMap {
  let changed = false;
  const result: FileMap = { ...files };
  for (const [path, written] of Object.entries(files)) {
    if (path === entryPoint || written === undefined) continue;
    if (!written.includes("option") && !written.includes("plugin")) continue;
    const source = withStockBookingMethods(written);
    const { ranges } = scanDirectives(source);
    if (ranges.length === 0) continue;
    const lines = linesWithBreaks(source);
    for (const { line, endLine } of ranges) lines.blank(line - 1, endLine);
    result[path] = lines.text();
    changed = true;
  }
  return changed ? result : files;
}
