import type { BeancountError, FileMap } from "@rustledger/wasm";
import { OPTION_LINE_RE } from "../beancount-options";
import { isSkippedLine } from "../parseable-files";
import { refusedPlugin } from "../plugin-typos";
import { endsInsideString } from "../source-slice";
import { PLUGIN_LINE_RE, decodeStringLiteral } from "./collect-plugins";
import { pluginError } from "./types";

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
function currencyAccountsBase(config: string): string {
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
 *   reported as an error on its line (w31/172).
 * - `currency_accounts` with no config is blanked and reported: stock's
 *   plugin requires its config and fails, where the engine ran it with the
 *   default base. A config that is not a valid account name
 *   (`"CurrencyAccounts"`, `"Equity:trading"`) is handed to the engine as
 *   `Equity:CurrencyAccounts`, stock's fallback, where the engine opened
 *   accounts under the text as written (w31/190).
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
 * still held money read clean (w31/155). Each member gets the bundle's
 * config, as Beancount passes it to every member.
 *
 * Plugins run in the order declared, and every other line must keep its
 * number, so the bundle and each plugin line after it are blanked in place
 * and written again, in order and with the bundle expanded, after the file's
 * last line. A file that ends inside a string is left as it is.
 */
export function runPluginBundlesAsMembers(
  files: FileMap,
  entryPoint: string,
): FileMap {
  const source = files[entryPoint];
  if (source === undefined) return files;
  const lines = source.split(/\r\n|\r|\n/u);
  const moved: string[] = [];
  let inString = false;
  lines.forEach((line, index) => {
    if (!inString && isSkippedLine(line)) return;
    const startsInsideString = inString;
    inString = endsInsideString(line, inString);
    const match = startsInsideString ? null : PLUGIN_LINE_RE.exec(line);
    if (match === null) return;
    const members = BUNDLE_MEMBERS.get(decodeStringLiteral(match[1]));
    if (members === undefined && moved.length === 0) return;
    const config = match[2] === undefined ? "" : ` "${match[2]}"`;
    moved.push(
      ...(members?.map((name) => `plugin "${name}"${config}`) ?? [line]),
    );
    lines[index] = "";
  });
  if (moved.length === 0 || inString) return files;
  return { ...files, [entryPoint]: [...lines, ...moved].join("\n") };
}

/**
 * Hand each `plugin` line Beancount reads in the entry-point file to
 * `rewrite`, with its decoded name, its 1-based line number and its config
 * literal as written (`undefined` without one), and put the line it returns
 * in that line's place; `null` keeps the line. Beancount only reads `plugin`
 * directives from the entry point (`include`d files are ignored). The FileMap
 * comes back by reference when no line changed.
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

  const lines = source.split(/\r\n|\r|\n/u);
  let changed = false;
  let inString = false;
  lines.forEach((line, index) => {
    // A line Beancount skips whole opens no string (w31/099).
    if (!inString && isSkippedLine(line)) return;
    const startsInsideString = inString;
    inString = endsInsideString(line, inString);
    const match = startsInsideString ? null : PLUGIN_LINE_RE.exec(line);
    if (match === null) return;
    const replacement = rewrite(
      decodeStringLiteral(match[1]),
      index + 1,
      match[2],
    );
    if (replacement === null) return;
    lines[index] = replacement;
    changed = true;
  });

  return changed ? { ...files, [entryPoint]: lines.join("\n") } : files;
}

/**
 * Neutralize every `option` and `plugin` directive in the ledger's INCLUDED
 * (non-entry-point) files, so the WASM does not apply them.
 *
 * Beancount reads `option`/`plugin` directives ONLY from the top-level
 * entry-point file — the same ones in `include`d files are silently ignored
 * (verified live; see {@link "./collect-plugins".collectLedgerPlugins}), with
 * one exception: its loader adds each included file's `operating_currency` to
 * the entry file's. The parse adds those itself, in stock's order (see
 * `aggregateOperatingCurrencies`, w31/182). The rustledger WASM instead applies
 * every option from every file, which can invalidate an otherwise-valid
 * ledger: e.g. an included `option "name_assets" "Actif"` renames the Assets
 * root, so the entry-point's `Assets:Cash` postings fail with `E1005` even
 * though real Beancount would have ignored the included option entirely.
 *
 * Each matched directive line is blanked **in place** (not removed) so every
 * other directive's line number — and therefore the source location of any
 * remaining error — is preserved. The entry-point file is never touched (its
 * options/plugins are authoritative). A ledger with no includes, or whose
 * includes carry no option/plugin lines, is returned by reference unchanged.
 */
export function neutralizeIncludedOptionsAndPlugins(
  files: FileMap,
  entryPoint: string,
): FileMap {
  let changed = false;
  const result: FileMap = { ...files };
  for (const [path, source] of Object.entries(files)) {
    if (path === entryPoint || source === undefined) continue;
    let fileChanged = false;
    const lines = source.split(/\r\n|\r|\n/u);
    lines.forEach((line, index) => {
      if (OPTION_LINE_RE.test(line) || PLUGIN_LINE_RE.test(line)) {
        lines[index] = "";
        fileChanged = true;
      }
    });
    if (fileChanged) {
      result[path] = lines.join("\n");
      changed = true;
    }
  }
  return changed ? result : files;
}
