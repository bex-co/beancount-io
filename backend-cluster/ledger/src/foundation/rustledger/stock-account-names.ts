import type { BeancountError, FileMap } from "@rustledger/wasm";
import { decodeStringLiteral } from "./plugins/collect-plugins";
import { pythonStringRepr } from "./python-literal";
import { loadedFiles, splitIntoBlocks } from "./source-slice";
import {
  ACCOUNT_TOKEN_RE,
  ENGINE_ROOT_START,
  UNREADABLE_PART,
} from "./unreadable-accounts";
import { withStockLines } from "./stock-lines";

/**
 * Account names stock Beancount refuses and the engine reads (w31-routine/251).
 *
 * Stock's lexer reads an account with any non-ASCII character, and its
 * grammar checks each account it reads against `valid_account_regexp`
 * (`beancount/parser/grammar.py`), a prefix match of
 * `(<roots>)(:[\p{Lu}\p{Nd}][\p{L}\p{Nd}-]*)+`. The root must be one the
 * file's options name, and the first part after it must start with an
 * uppercase letter or a digit; later parts go unchecked, so
 * `Expenses:Food:食物` is valid. A first part that starts with a caseless or
 * titlecase letter (`Expenses:食物`, `Expenses:식비`, `Expenses:אוכל`,
 * `Expenses:ǅx`), and a root no option names (`Foo:Bar`), is
 * `Invalid account name: Expenses:食物` on every line that writes it, though
 * stock keeps the entries. rustledger 0.24.0 starts a part at `\p{Lu}`,
 * `\p{Lt}` or `\p{Lo}` (upstream keeps that on purpose, rustledger#2908) and
 * reports an unknown root only on its `open` (E1005), so every other such
 * line read clean.
 *
 * The roots are the ones stock applies at that line: Beancount's, then each
 * `name_*` option above it in the same file whose value `is_valid_root`
 * takes. An included file reads its own options here, as stock reads them.
 * A value it refuses (`支出`, `ǅx`, `expenses`) is
 * `Error for option 'name_expenses': Invalid root account name: '支出'`, and
 * the root stays as it was. The engine applied any value, so `支出:Food` read
 * clean and `Expenses:Food` was its E1005: {@link withStockRootOptions} hands
 * it the root stock keeps. A leaf option (`account_current_earnings` and six
 * others) whose value `is_valid_leaf` refuses (`收益`, `Earnings:本期`) is
 * `Error for option 'account_current_earnings': Invalid leaf account name:
 * '收益'`; the engine checks a leaf its own way, and only its first part.
 *
 * Syntactic, like `unreadable-accounts.ts`: an account token is read as
 * stock's lexer reads one, outside strings and `;` comments, in a dated
 * directive's lines or a `pushmeta` value. A token the engine cannot read
 * at all (a part `unreadable-accounts.ts` reports, a root it cannot start)
 * is left to that error.
 */

/** Beancount's root names, by the option that renames each. */
export const DEFAULT_ROOTS = {
  name_assets: "Assets",
  name_liabilities: "Liabilities",
  name_equity: "Equity",
  name_income: "Income",
  name_expenses: "Expenses",
} as const;

export type RootAccountOption = keyof typeof DEFAULT_ROOTS;

const isRootAccountOption = (name: string): name is RootAccountOption =>
  Object.hasOwn(DEFAULT_ROOTS, name);

/** The options Beancount checks with `is_valid_leaf`. */
const LEAF_OPTIONS: ReadonlySet<string> = new Set([
  "account_previous_balances",
  "account_previous_earnings",
  "account_previous_conversions",
  "account_current_earnings",
  "account_current_conversions",
  "account_unrealized_gains",
  "account_rounding",
]);

/**
 * An account token that Beancount's own roots do not read clean: one under
 * another root, or with a non-ASCII start to its first part. A file with none,
 * and no option that renames a root, holds no account stock refuses.
 */
const MAY_HOLD_REFUSED_ACCOUNT_RE = new RegExp(
  String.raw`(?<![A-Za-z0-9'._/#^:-]|[^\x00-\x7f])(?!(?:${Object.values(DEFAULT_ROOTS).join("|")}):[A-Z0-9])(?:[A-Z]|[^\x00-\x7f])(?:[A-Za-z0-9-]|[^\x00-\x7f])*:(?:[A-Z0-9]|[^\x00-\x7f])`,
  "u",
);

/** `account.ACC_COMP_TYPE_RE`, full match: a root option's value. */
const ROOT_RE = /^\p{Lu}[\p{L}\p{Nd}-]*$/u;
/** `account.ACC_COMP_NAME_RE`, full match: each part of a leaf option's value. */
const LEAF_PART_RE = /^[\p{Lu}\p{Nd}][\p{L}\p{Nd}-]*$/u;
/** How `account.ACC_COMP_NAME_RE` starts: the first part after a root. */
const FIRST_PART_START_RE = /^[\p{Lu}\p{Nd}]/u;

/** `is_valid_root(value)` from `beancount.core.account`. */
export function isValidRootAccount(value: string): boolean {
  return ROOT_RE.test(value);
}

/** `is_valid_leaf(value)` from `beancount.core.account`. */
export function isValidLeafAccount(value: string): boolean {
  return value.split(":").every((part) => LEAF_PART_RE.test(part));
}

/**
 * Why stock's `valid_account_regexp` cannot match `account` under any roots
 * a file could name, or `null` when it can: its root is no value
 * `is_valid_root` takes, so no option names it, or its first part after the
 * root starts with neither an uppercase letter nor a digit (`Expenses:食物`).
 * The structured writes ask this before they render a line, since they do
 * not know the ledger's roots (w31-routine/252); the check asks the roots in force.
 */
export function stockAccountProblem(
  account: string,
): "root" | "first part" | null {
  const colon = account.indexOf(":");
  if (colon < 0 || !isValidRootAccount(account.slice(0, colon))) return "root";
  return FIRST_PART_START_RE.test(account.slice(colon + 1))
    ? null
    : "first part";
}

/** The `option` lines a file may name a root or a leaf in. */
const MAY_HOLD_ACCOUNT_OPTION_RE = /option[ \t]*"(?:name|account)_/u;
/**
 * A line Beancount skips, a string or a comment, matched whole so a quote on
 * one opens nothing; or an `option` line stock applies (an indented one too),
 * its name and value captured, with any space and comment after it but not a
 * CRLF line's `\r`.
 */
const OPTION_OR_TOKEN_RE = withStockLines(
  new RegExp(
    [
      String.raw`^[*#:!&?%][^\n]*`,
      String.raw`^[ \t]*option[ \t]*"((?:[^"\\\r\n]|\\.)*)"[ \t]*"((?:[^"\\\r\n]|\\.)*)"[ \t]*(?:;[^\r\n]*)?(?=\r?$)`,
      String.raw`"(?:[^"\\]|\\.)*"`,
      String.raw`;[^\n]*`,
    ].join("|"),
    "gmu",
  ),
);

/** A `name_*` or leaf option a file sets. */
interface AccountOption {
  /** 0-based line. */
  line: number;
  /** Where its line's text starts and how long it is. */
  at: number;
  length: number;
  name: string;
  value: string;
  /** Whether stock takes the value: `is_valid_root` or `is_valid_leaf`. */
  valid: boolean;
}

/** Each `name_*` and leaf option `source` sets, in order. */
function accountOptions(source: string): AccountOption[] {
  if (!MAY_HOLD_ACCOUNT_OPTION_RE.test(source)) return [];
  const found: AccountOption[] = [];
  let line = 0;
  let scanned = 0;
  for (const match of source.matchAll(OPTION_OR_TOKEN_RE)) {
    if (match[1] === undefined) continue;
    const name = decodeStringLiteral(match[1]);
    const root = isRootAccountOption(name);
    if (!root && !LEAF_OPTIONS.has(name)) continue;
    for (; scanned < match.index; scanned += 1) {
      if (source.charCodeAt(scanned) === 10) line += 1;
    }
    const value = decodeStringLiteral(match[2]!);
    found.push({
      line,
      at: match.index,
      length: match[0].length,
      name,
      value,
      valid: root ? isValidRootAccount(value) : isValidLeafAccount(value),
    });
  }
  return found;
}

/** Valid parser root changes in one file, in one-based source line order. */
export function accountRootChanges(source: string) {
  return accountOptions(source).flatMap(({ line, name, value, valid }) =>
    valid && isRootAccountOption(name) ? [{ line: line + 1, name, value }] : [],
  );
}

/**
 * `source` with each `name_*` option whose value stock refuses blanked, its
 * line break kept, so the engine keeps the root stock keeps: the one an
 * option above it set, or Beancount's. The engine applied any value
 * (`option "name_expenses" "支出"`), with no error for a caseless or
 * titlecase one, so `Expenses:Food` was its E1005 and `支出:Food` read clean
 * where stock reads the reverse. {@link withStockAccountNameErrors} reports
 * stock's error at the option's line.
 */
export function withStockRootOptions(source: string): string {
  let rewritten: string | undefined;
  let end = 0;
  for (const option of accountOptions(source)) {
    if (option.valid || !isRootAccountOption(option.name)) continue;
    rewritten = `${rewritten ?? ""}${source.slice(end, option.at)}`;
    end = option.at + option.length;
  }
  return rewritten === undefined ? source : rewritten + source.slice(end);
}

/** What stock reports in a file, with where. */
interface Finding {
  /** 0-based line and column. */
  line: number;
  column: number;
  message: string;
  /** An account stock refuses, or a leaf option's value it refuses. */
  account?: string;
  leaf?: string;
}

/** A `pushmeta` statement, whose value may be an account. */
const PUSHMETA_RE = /^pushmeta[ \t]/u;

/**
 * Stock's account-name errors in one file, in line order: each option value
 * stock refuses, and each account it refuses under the roots in force at its
 * line.
 */
function stockFindings(source: string): Finding[] {
  const options = accountOptions(source);
  if (options.length === 0 && !MAY_HOLD_REFUSED_ACCOUNT_RE.test(source)) {
    return [];
  }
  const findings: Finding[] = [];
  const roots: Record<RootAccountOption, string> = { ...DEFAULT_ROOTS };
  let names = new Set(Object.values(roots));
  let next = 0;
  /** Apply, and report, the options above `line`. */
  const applyOptionsBefore = (line: number) => {
    for (; next < options.length && options[next]!.line < line; next += 1) {
      const { name, value, valid, line: optionLine } = options[next]!;
      const root = isRootAccountOption(name);
      if (valid) {
        if (root) {
          roots[name] = value;
          names = new Set(Object.values(roots));
        }
        continue;
      }
      findings.push({
        line: optionLine,
        column: 0,
        message: `Error for option '${name}': Invalid ${root ? "root" : "leaf"} account name: ${pythonStringRepr(value)}`,
        leaf: root ? undefined : value,
      });
    }
  };
  for (const block of splitIntoBlocks(source)) {
    if (!block.isDated && !PUSHMETA_RE.test(block.text)) continue;
    for (const match of block.text.matchAll(ACCOUNT_TOKEN_RE)) {
      const account = match[1];
      if (
        account === undefined ||
        !ENGINE_ROOT_START.test(account) ||
        UNREADABLE_PART.test(account)
      ) {
        continue;
      }
      const before = block.text.slice(0, match.index);
      const line = block.startLine + before.split("\n").length - 1;
      applyOptionsBefore(line);
      const colon = account.indexOf(":");
      if (
        names.has(account.slice(0, colon)) &&
        FIRST_PART_START_RE.test(account.slice(colon + 1))
      ) {
        continue;
      }
      findings.push({
        line,
        column: match.index - (before.lastIndexOf("\n") + 1),
        message: `Invalid account name: ${account}`,
        account,
      });
    }
  }
  applyOptionsBefore(Infinity);
  return findings;
}

/**
 * Whether stock's `valid_account_regexp` takes `account` at `line` (from 0)
 * of the file whose `name_*` and leaf options are `options`: under
 * Beancount's roots and the ones each valid `name_*` option above that line
 * sets, with a first part that starts with an uppercase letter or a digit.
 */
function stockTakesAccountAt(
  options: readonly AccountOption[],
  line: number,
  account: string,
): boolean {
  const colon = account.indexOf(":");
  if (colon < 0 || !FIRST_PART_START_RE.test(account.slice(colon + 1))) {
    return false;
  }
  const roots: Record<RootAccountOption, string> = { ...DEFAULT_ROOTS };
  for (const option of options) {
    if (option.line >= line) break;
    if (option.valid && isRootAccountOption(option.name)) {
      roots[option.name] = option.value;
    }
  }
  return Object.values(roots).includes(account.slice(0, colon));
}

/** The engine's E1005 on an `open` of an account no root names. */
const ENGINE_INVALID_ACCOUNT_RE = /^Invalid account name "([^"]*)"/u;
/** The engine's leaf check, its value quoted. */
const ENGINE_INVALID_LEAF_RE = /^Invalid leaf account name: '([\s\S]*)'$/u;

/**
 * `errors` with stock's account-name errors in every file `entryPoint`
 * loads (see the file comment): `Invalid account name: Expenses:食物` at the
 * account's line and column, once per account, as stock reports it, but
 * where the engine's E1005 already names it on that line; and
 * `Error for option 'name_expenses': Invalid root account name: '支出'` or
 * `… Invalid leaf account name: '收益'` at the option's line, in place of the
 * engine's leaf error for the same value.
 *
 * The engine checks every `open` against the entry point's roots, wherever
 * it stands, so its E1005 is dropped where stock's roots for that file and
 * line take the account (w31-routine/335): an included file that renames a root for
 * itself, or one that keeps Beancount's root where `main.bean` renames it,
 * and a line above the entry point's own `name_*` option.
 */
export function withStockAccountNameErrors(
  errors: readonly BeancountError[],
  files: FileMap,
  entryPoint: string,
): BeancountError[] {
  const loaded = loadedFiles(files, entryPoint);
  const loadedSet = new Set(loaded);
  const optionsOf = new Map<string, AccountOption[]>();
  const engine = errors.filter(({ code, file, line, message }) => {
    const account =
      code === "E1005" ? ENGINE_INVALID_ACCOUNT_RE.exec(message)?.[1] : null;
    if (!account || !file || !line || !loadedSet.has(file)) return true;
    let options = optionsOf.get(file);
    if (options === undefined) {
      options = accountOptions(files[file]!);
      optionsOf.set(file, options);
    }
    return !stockTakesAccountAt(options, line - 1, account);
  });
  const found: BeancountError[] = [];
  const leaves = new Set<string>();
  let engineReported: Set<string> | undefined;
  for (const file of loaded) {
    for (const finding of stockFindings(files[file]!)) {
      if (finding.account !== undefined) {
        engineReported ??= new Set(
          engine.flatMap(({ code, file: at, line, message }) => {
            const named = ENGINE_INVALID_ACCOUNT_RE.exec(message)?.[1];
            return code === "E1005" && named !== undefined
              ? [`${at}\n${line}\n${named}`]
              : [];
          }),
        );
        if (
          engineReported.has(`${file}\n${finding.line + 1}\n${finding.account}`)
        ) {
          continue;
        }
      }
      if (finding.leaf !== undefined) leaves.add(finding.leaf);
      found.push({
        message: finding.message,
        code: finding.account === undefined ? "E7002" : "E1005",
        phase: "parse",
        hint: null,
        file,
        line: finding.line + 1,
        column: finding.column + 1,
        end_line: null,
        end_column: null,
        severity: "error",
      });
    }
  }
  if (found.length === 0) return [...engine];
  const kept =
    leaves.size === 0
      ? engine
      : engine.filter(({ code, message }) => {
          const leaf = ENGINE_INVALID_LEAF_RE.exec(message)?.[1];
          return code !== "E7002" || leaf === undefined || !leaves.has(leaf);
        });
  return [...kept, ...found];
}
