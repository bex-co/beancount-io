import { posix } from "node:path";
import type { BeancountError, DirectiveJson } from "@rustledger/wasm";
import { directiveAccounts } from "./auto-accounts";
import { markGeneratedDirective } from "./plugins/provenance";
import { pluginError } from "./plugins/types";
import { stockDateRefusal } from "./refused-dates";
import { withStockLines } from "./stock-lines";

/** Text after the value makes the line a syntax error stock drops (w31-routine/184). */
const DOCUMENTS_OPTION = withStockLines(
  /^[^\S\r\n]*option[^\S\r\n]+"documents"[^\S\r\n]+"([^"]*)"[^\S\r\n]*(?:;.*)?$/gmu,
);
/** Beancount's `(\d\d\d\d)-(\d\d)-(\d\d).(.*)`, matched from the start. */
const DATED = withStockLines(/^(\d{4})-(\d{2})-(\d{2})./u);
const SORT_ORDER: Partial<Record<DirectiveJson["type"], number>> = {
  open: -2,
  balance: -1,
  document: 1,
  close: 2,
};

const normalize = (path: string) =>
  posix.normalize(path).replace(/^\/+/u, "").replace(/\/+$/u, "");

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
  const paths = repoPaths.map(normalize).sort();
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
    for (const path of paths) {
      if (!path.startsWith(prefix)) continue;
      const folders = path.slice(prefix.length).split("/");
      const file = folders.pop()!;
      const account = folders.join(":");
      const dated = DATED.exec(file);
      if (dated === null || !accounts.has(account)) continue;
      const [, year = "", month = "", day = ""] = dated;
      const invalid = stockDateRefusal(
        Number(year),
        Number(month),
        Number(day),
      );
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
        date: `${year}-${month}-${day}`,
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
