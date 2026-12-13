import { posix } from "node:path";
import type { BeancountError, DirectiveJson } from "@rustledger/wasm";
import { directiveAccounts } from "./auto-accounts";
import { decimalValue } from "./decimal-value";
import { markGeneratedDirective } from "./plugins/provenance";
import { pluginError } from "./plugins/types";
import { stockDateRefusal } from "./refused-dates";
import { withStockLines } from "./stock-lines";

/** Text after the value makes the line a syntax error stock drops (w31-routine/184). */
const DOCUMENTS_OPTION = withStockLines(
  /^[^\S\r\n]*option[^\S\r\n]+"documents"[^\S\r\n]+"([^"]*)"[^\S\r\n]*(?:;.*)?$/gmu,
);

/** Whether the entry point declares any `option "documents"` root. */
export function hasDocumentsOption(
  entryPointSource: string | undefined,
): boolean {
  return (
    entryPointSource !== undefined &&
    entryPointSource.search(DOCUMENTS_OPTION) !== -1
  );
}
/**
 * Beancount's `(\d\d\d\d)-(\d\d)-(\d\d).(.*)`, matched from the start of a
 * file's name, as Python reads it: `\d` is a digit of any script (`٢٠٢٦` is
 * 2026), and `.` any character but `\n` (w31-routine/428).
 */
const DATED = /^(\p{Nd}{4})-(\p{Nd}{2})-(\p{Nd}{2})[^\n]/u;
const SORT_ORDER: Partial<Record<DirectiveJson["type"], number>> = {
  open: -2,
  balance: -1,
  document: 1,
  close: 2,
};

const normalize = (path: string) =>
  posix.normalize(path).replace(/^\/+/u, "").replace(/\/+$/u, "");

/** Python's `str` order: by code point, where `<` compares UTF-16 units. */
function byCodePoint(left: string, right: string): number {
  const length = Math.min(left.length, right.length);
  for (let at = 0; at < length; at += 1) {
    if (left[at] !== right[at]) {
      return left.codePointAt(at)! - right.codePointAt(at)!;
    }
  }
  return left.length - right.length;
}

/**
 * The order `account.walk` (`os.walk`, each folder's names sorted) finds two
 * files under one root, each given as its folders and then its name: a
 * folder's own files first, then each subfolder's whole tree, names in code
 * point order.
 */
function walkOrder(left: readonly string[], right: readonly string[]): number {
  for (let at = 0; ; at += 1) {
    const leftFile = at === left.length - 1;
    const rightFile = at === right.length - 1;
    if (leftFile !== rightFile) return leftFile ? -1 : 1;
    const order = byCodePoint(left[at]!, right[at]!);
    if (order !== 0 || leftFile) return order;
  }
}

/**
 * Beancount's `option "documents"` discovery (`beancount.ops.documents`, run
 * before any plugin): each root, relative to the entry point's directory,
 * holds folders named for accounts (`Assets/Bank/Checking`), and each file in
 * one named `YYYY-MM-DD.<anything>` is a `document` of that account on that
 * date, when some entry names the account. The engine has no filesystem, so
 * none was ever made and a statement in the folder never reached the account
 * (w21/738); the repository's file list (`repoPaths`) stands in for the disk.
 *
 * A discovered document names its file by repository path and has no source
 * line, so it is marked generated: there is no text to edit or delete. A file
 * whose date does not exist raises Beancount's error instead. The documents
 * come back in date order, for {@link mergeDiscoveredDocuments}.
 *
 * Each is read as `beancount.ops.documents.find_documents` reads it
 * (w31-routine/428). Its folders name the account once NFKC-normalized, as
 * `account.walk` reads them, so a folder stored decomposed (`Cafe` and
 * U+0301) or in a compatibility form (full-width `Ｔransport`) is filed under
 * `Café` or `Transport`, its path kept as stored. Its date may be written in
 * any script's digits. Files are taken in the order the walk finds them, so
 * one day's documents keep that order in the ledger, and a `document:` link
 * that several accounts' folders could answer opens the file Fava's does:
 * `Checking/` before its sibling `Checking-Old/`, and a folder's own files
 * before a subfolder's, where plain path order put each the other way.
 *
 * A document dated before its account opens is an inactive reference, as
 * Beancount validates it, and one of an account never opened an unknown one;
 * the engine had validated before discovery, so it raised nothing (w21/758,
 * w31-routine/342). Each error names the file and sits on the `option "documents"`
 * line that found it (bean-check gives that file's line 0). `reported` names
 * those accounts: a revalidation after the fava plugins reports them again,
 * unlocated. auto_accounts, which opens an account on its first use, this
 * document included, clears both (`openAutoAccounts`).
 *
 * A root that does not exist raises Beancount's `Document root '<root>' does
 * not exist` on its option line, naming the root by repository path. The engine
 * stopped reporting it in 0.24 and cannot tell, having no filesystem, so a
 * mistyped root found nothing and said nothing (w31-routine/021). A Git repository
 * holds no empty folder, so a root exists when it is a path or some path lies
 * under it.
 */
export function discoverDocuments(
  directives: readonly DirectiveJson[],
  entryPointSource: string | undefined,
  entryPoint: string,
  repoPaths: readonly string[] | undefined,
): {
  documents: DirectiveJson[];
  errors: BeancountError[];
  reported: ReadonlySet<string>;
} {
  const source = entryPointSource ?? "";
  const roots = [...source.matchAll(DOCUMENTS_OPTION)].map((match) => ({
    root: normalize(posix.join(posix.dirname(entryPoint), match[1]!)),
    line: source.slice(0, match.index).split("\n").length,
  }));
  const reported = new Set<string>();
  if (roots.length === 0 || repoPaths === undefined) {
    return { documents: [], errors: [], reported };
  }
  const accounts = new Set(directives.flatMap(directiveAccounts));
  const openedOn = new Map<string, string>();
  for (const directive of directives) {
    if (directive.type === "open" && !openedOn.has(directive.account)) {
      openedOn.set(directive.account, directive.date);
    }
  }
  const paths = repoPaths.map(normalize);
  const found: DirectiveJson[] = [];
  const errors: BeancountError[] = [];
  for (const { root, line } of roots) {
    const prefix = root === "." || root === "" ? "" : `${root}/`;
    if (!paths.some((path) => path === root || path.startsWith(prefix))) {
      errors.push({
        ...pluginError(`Document root '${root}' does not exist`, {
          code: "E7006",
          file: entryPoint,
          line,
        }),
        column: 1,
      });
      continue;
    }
    const dated = paths.flatMap((path) => {
      if (!path.startsWith(prefix)) return [];
      const parts = path.slice(prefix.length).split("/");
      const file = parts.at(-1)!;
      const account = parts.slice(0, -1).join(":").normalize("NFKC");
      const date = DATED.exec(file);
      return date !== null && accounts.has(account)
        ? [{ path, parts, file, account, date }]
        : [];
    });
    dated.sort((a, b) => walkOrder(a.parts, b.parts));
    for (const { path, file, account, date } of dated) {
      const [year, month, day] = [date[1]!, date[2]!, date[3]!].map(
        decimalValue,
      );
      const invalid = stockDateRefusal(year, month, day);
      if (invalid !== undefined) {
        errors.push(
          pluginError(`Invalid date on document file '${file}': ${invalid}`, {
            file: entryPoint,
          }),
        );
        continue;
      }
      const document: DirectiveJson = {
        type: "document",
        date: [
          String(year).padStart(4, "0"),
          String(month).padStart(2, "0"),
          String(day).padStart(2, "0"),
        ].join("-"),
        account,
        path,
      };
      markGeneratedDirective(document);
      found.push(document);
      const opened = openedOn.get(account);
      if (opened === undefined || document.date < opened) {
        reported.add(account);
        const state = opened === undefined ? "unknown" : "inactive";
        errors.push({
          ...pluginError(
            `Invalid reference to ${state} account '${account}' (document "${path}")`,
            { code: "E1001", file: entryPoint, line },
          ),
          column: 1,
        });
      }
    }
  }
  found.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return { documents: found, errors, reported };
}

/**
 * `directives` with the discovered `found` where Beancount sorts them (a
 * source line of 0): after the day's opens, balances and other entries, before
 * its written documents and closes.
 */
export function mergeDiscoveredDocuments(
  directives: readonly DirectiveJson[],
  found: readonly DirectiveJson[],
): DirectiveJson[] {
  if (found.length === 0) return [...directives];
  const merged: DirectiveJson[] = [];
  let next = 0;
  for (const directive of directives) {
    while (
      next < found.length &&
      (directive.date > found[next]!.date ||
        (directive.date === found[next]!.date &&
          (SORT_ORDER[directive.type] ?? 0) >= 1))
    ) {
      merged.push(found[next++]!);
    }
    merged.push(directive);
  }
  merged.push(...found.slice(next));
  return merged;
}
