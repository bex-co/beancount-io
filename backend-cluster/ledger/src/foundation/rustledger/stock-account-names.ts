import type { BeancountError } from "@rustledger/wasm";
import { placedAt } from "./error-places";
import { scanDirectives } from "./plugins/collect-plugins";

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

/** The options the reports read a leaf account from, checked with `is_valid_leaf`. */
const LEAF_OPTIONS: ReadonlySet<string> = new Set([
  "account_previous_balances",
  "account_previous_earnings",
  "account_current_earnings",
  "account_current_conversions",
  "account_unrealized_gains",
]);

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
 * not know the ledger's roots (w31-routine/252). The check compares a root
 * with the roots in force and takes a first part such as `食物`, so only an
 * `open` is refused for one (w23-routine/581).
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

/** A `name_*` or leaf option a file sets. */
interface AccountOption {
  /** 0-based line of the `option` keyword. */
  line: number;
  /** 1-based line the directive ends on, past `line + 1` when a string spans lines. */
  endLine: number;
  name: string;
  value: string;
  /** Whether stock takes the value: `is_valid_root` or `is_valid_leaf`. */
  valid: boolean;
}

/** Each `name_*` and leaf option `source` sets, in order. */
function accountOptions(source: string): AccountOption[] {
  if (!source.includes("option")) return [];
  const found: AccountOption[] = [];
  for (const option of scanDirectives(source).options) {
    const root = isRootAccountOption(option.name);
    if (!root && !LEAF_OPTIONS.has(option.name)) continue;
    found.push({
      line: option.line - 1,
      endLine: option.endLine,
      name: option.name,
      value: option.value,
      valid: root
        ? isValidRootAccount(option.value)
        : isValidLeafAccount(option.value),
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

/** The engine's errors for a root and for a leaf value it refuses. */
const REFUSED_ROOT = "E7008";
const REFUSED_LEAF = "E7002";

/**
 * An error for each root and leaf option of the entry file whose value the
 * reports refuse, on its line. The engine takes one that starts with a letter
 * without case (`支出`), reads and queries the ledger by it and reports
 * nothing, while the reports keep the name before: they left every `支出:`
 * account out without a word (w23-routine/565).
 *
 * The options of an included file count for neither, and the engine warns of
 * each itself.
 */
export function refusedAccountOptions(
  source: string,
  entryPoint: string,
): BeancountError[] {
  return accountOptions(source).flatMap(({ line, name, value, valid }) => {
    if (valid) return [];
    const root = isRootAccountOption(name);
    return {
      message: root
        ? `Invalid account type name: '${value}' must start with a capital letter, so the reports keep the previous name and leave its accounts out`
        : `Invalid leaf account name: each part of '${value}' must start with a capital letter or a digit, so the reports keep the previous name`,
      code: root ? REFUSED_ROOT : REFUSED_LEAF,
      phase: "parse",
      hint: null,
      ...placedAt({ file: entryPoint, line: line + 1 }),
      severity: "error",
    };
  });
}

/** The engine's `errors`, then each of `refused` it does not report itself. */
export function withRefusedOptions(
  errors: readonly BeancountError[],
  refused: readonly BeancountError[],
): BeancountError[] {
  const isReported = ({ code, file, line }: BeancountError) =>
    errors.some(
      (error) =>
        error.code === code && error.file === file && error.line === line,
    );
  return [...errors, ...refused.filter((option) => !isReported(option))];
}
