import type { FileMap } from "@rustledger/wasm";
import type { BeancountErrorPublic } from "@/foundation/ledger-api-types";
import { readCrossFileSource } from "@/foundation/rustledger/cross-file-order";
import { isCalendarDate } from "@/foundation/rustledger/directive-filter";
import { unescapeStringLiteral } from "@/foundation/rustledger/custom-strings";
import { collectSourceFiles } from "@/foundation/rustledger/file-map-loader";
import { SOURCE_DATE } from "@/foundation/rustledger/source-date";
import { probeBlocks } from "@/foundation/rustledger/source-slice";
import { withStockLines } from "@/foundation/rustledger/stock-lines";

/** Account tokens start with an uppercase, titlecase, or caseless letter. */
const ACCOUNT_START = /^[\p{Lu}\p{Lt}\p{Lo}]/u;
const OPEN_HEADER = new RegExp(
  String.raw`^${SOURCE_DATE}[ \t]*open[ \t]+([^\s";]+)`,
  "u",
);
/**
 * A budget's header through its account: `custom` (with or without a space
 * after the date, w31-routine/568) and its quoted type string (with or without
 * spaces adjacent to quoted strings, its escapes read in {@link budgetAccount},
 * w31-routine/551), then an account token or a string on the header's line.
 * Stock reads a quoted first value as a string, and Fava 1.31 keys the budget
 * by its text all the same (`tuple[str, str, Amount]`), so
 * `custom "budget" "Expenses:Food"` is a budget on `Expenses:Food`
 * (w31-routine/450).
 */
const BUDGET_HEADER = withStockLines(
  new RegExp(
    String.raw`^${SOURCE_DATE}[ \t]*custom[ \t]*"((?:[^"\\]|\\.)*)"[ \t]*(?:"((?:[^"\\]|\\.)*)"|([^\s";]+))`,
    "u",
  ),
);

/**
 * A budget header's account: its token when that is an account, or its
 * string's text as stock reads it.
 */
function budgetAccount(header: string): string | undefined {
  const match = BUDGET_HEADER.exec(header);
  if (!match) return undefined;
  const [, customType, quoted, token] = match;
  if (unescapeStringLiteral(customType!) !== "budget") return undefined;
  if (quoted !== undefined) return unescapeStringLiteral(quoted);
  return token && ACCOUNT_START.test(token) ? token : undefined;
}

/** The accounts a file's `open`s name, and each budget with its 1-based line. */
type Declarations = {
  opened: string[];
  budgets: { lineno: number; account: string }[];
};

/** A source date's parts as written (any spelling the lexer reads). */
const SOURCE_DATE_PARTS = /^(\d{4,})[-/](\d+)[-/](\d+)/u;

/**
 * Read a file's dated blocks the way the slice writes split them, so a
 * comment, an org-mode heading or a line inside a multi-line string is never
 * read as a directive. A byte-order mark before the first date is skipped.
 * A header on a date no calendar day has (`2026-13-01`, `2026-02-30`) is no
 * directive either, as stock refuses the date: backend-v2's twin ignores
 * such opens and budgets (w31-routine/576), and reading them here would
 * refuse a write for a budget that matched nothing before it either.
 */
function declarations(text: string): Declarations {
  const opened: string[] = [];
  const budgets: Declarations["budgets"] = [];
  for (const block of probeBlocks(readCrossFileSource(text))) {
    if (!block.isDated) continue;
    const header = block.text.split("\n", 1)[0] ?? "";
    const parts = SOURCE_DATE_PARTS.exec(header);
    if (
      parts === null ||
      !isCalendarDate(Number(parts[1]), Number(parts[2]), Number(parts[3]))
    )
      continue;
    const open = OPEN_HEADER.exec(header)?.[1];
    if (open && ACCOUNT_START.test(open)) opened.push(open);
    const budget = budgetAccount(header);
    if (budget !== undefined)
      budgets.push({ lineno: block.startLine + 1, account: budget });
  }
  return { opened, budgets };
}

/**
 * Why a budget on `account` matches nothing in `opened`, naming the opened
 * accounts beside it under its deepest existing parent; `undefined` when the
 * account is opened or is a parent of an opened one. backend-v2's
 * `unopenedBudgetAccount` words the same refusal for the entry and file
 * writes it checks itself (w23-routine/071, w31-routine/168), so every write names an
 * orphaned budget alike.
 */
export function unopenedBudgetAccount(
  account: string,
  opened: readonly string[],
): string | undefined {
  const under = (parent: string) => (candidate: string) =>
    candidate === parent || candidate.startsWith(`${parent}:`);
  if (opened.some(under(account))) return undefined;
  const segments = account.split(":");
  let nearest: string[] = [];
  for (let depth = segments.length - 1; depth > 0; depth -= 1) {
    nearest = opened.filter(under(segments.slice(0, depth).join(":")));
    if (nearest.length > 0) break;
  }
  const suggestion =
    nearest.length > 0
      ? `; nearest: ${[...new Set(nearest)].sort().slice(0, 3).join(", ")}`
      : "";
  return `budget account ${account} is not opened in this ledger, nor is any account under it${suggestion}`;
}

/** How many `open`s name each account across `paths`. */
function openCounts(
  read: (path: string) => Declarations,
  paths: Iterable<string>,
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const path of paths) {
    for (const account of read(path).opened)
      counts.set(account, (counts.get(account) ?? 0) + 1);
  }
  return counts;
}

/**
 * The budgets a source-slice write orphans, as new errors at their line in
 * the files it leaves (w31-routine/170). bean-check never reads a `custom "budget"`
 * account, so an edit or delete that dropped its account's only `open`
 * committed as clean and left a budget no report matches, where the file
 * writes refuse the same drop (w31-routine/169).
 *
 * A budget counts when the ledger the write leaves opens neither its account
 * nor any account under it, and the ledger it found did. A budget that matched
 * nothing before is an error the ledger already had; one the write drops with
 * its `open` is gone. `touched` names every file whose text `after` changes.
 * Only those are read unless one of them loses an `open`; then every file the
 * ledger loads is, each untouched one once.
 */
export function orphanedBudgets(
  before: FileMap,
  after: FileMap,
  entryPoint: string,
  touched: Iterable<string>,
): BeancountErrorPublic[] {
  const paths = [...touched];
  const written = new Set(paths);
  const untouched = new Map<string, Declarations>();
  const read = (files: FileMap) => {
    const own = new Map<string, Declarations>();
    return (path: string) => {
      const cache = written.has(path) ? own : untouched;
      let found = cache.get(path);
      if (!found) {
        found = declarations(files[path] ?? "");
        cache.set(path, found);
      }
      return found;
    };
  };
  const readBefore = read(before);
  const readAfter = read(after);
  const kept = openCounts(readAfter, paths);
  const dropsAnOpen = [...openCounts(readBefore, paths)].some(
    ([account, count]) => (kept.get(account) ?? 0) < count,
  );
  if (!dropsAnOpen) return [];

  const loadedAfter = collectSourceFiles(after, entryPoint);
  const openedBefore = collectSourceFiles(before, entryPoint).flatMap(
    (path) => readBefore(path).opened,
  );
  const openedAfter = loadedAfter.flatMap((path) => readAfter(path).opened);
  return loadedAfter.flatMap((filename) =>
    readAfter(filename).budgets.flatMap(({ lineno, account }) => {
      const message = unopenedBudgetAccount(account, openedAfter);
      return message === undefined ||
        unopenedBudgetAccount(account, openedBefore) !== undefined
        ? []
        : [{ message, source: { filename, lineno } }];
    }),
  );
}
