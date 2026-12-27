import { posix } from "node:path";
import type { BeancountError, DirectiveJson } from "@rustledger/wasm";
import { directiveAccounts } from "./directive-accounts";
import { decimalValue } from "./decimal-value";
import { scanDirectives } from "./plugins/collect-plugins";
import { errorBudget } from "./plugins";
import { markGeneratedDirective } from "./plugins/provenance";
import { pluginError } from "./plugins/types";
import { stockDateRefusal } from "./refused-dates";

/** Every `option "documents"` declaration in `entryPointSource` (w31-routine/552). */
const documentsOptions = (entryPointSource: string | undefined) =>
  entryPointSource === undefined
    ? []
    : scanDirectives(entryPointSource).options.filter(
        (opt) => opt.name === "documents",
      );

/** Whether the entry point declares any `option "documents"` root. */
export function hasDocumentsOption(
  entryPointSource: string | undefined,
): boolean {
  return documentsOptions(entryPointSource).length > 0;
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

/**
 * The most dated files discovery reads for one ledger, each a document or a
 * refused date. No real receipts folder comes near it; past it, discovery
 * stops with one error on the option line it stopped in.
 */
export const MAX_DISCOVERED_DOCUMENTS = 100_000;

/**
 * The most `option "documents"` declarations discovery reads. A ledger names
 * a folder or two; each declaration is walked, the same folder again too, as
 * stock walks it. The ones past it are not read, and one error counts them.
 */
export const MAX_DOCUMENTS_ROOTS = 64;

/** The index of the first of the sorted `paths` that is not before `key`. */
function firstFrom(paths: readonly string[], key: string): number {
  let low = 0;
  let high = paths.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (paths[middle]! < key) low = middle + 1;
    else high = middle;
  }
  return low;
}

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
 *
 * A root named twice is walked twice, and its documents are filed twice, as
 * stock files them. At most {@link MAX_DOCUMENTS_ROOTS} declarations are read,
 * their dated files share {@link MAX_DISCOVERED_DOCUMENTS}, and their errors
 * are listed as the plugin passes list theirs ({@link errorBudget}): repeated
 * or nested roots would otherwise multiply the documents and errors without
 * bound. The repository's paths are read once for all roots
 * ({@link datedFolders}): read again for each root, 64 nested roots over a
 * large tree of files that are no root's documents took half a minute.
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
  const declared = documentsOptions(entryPointSource);
  const reported = new Set<string>();
  if (declared.length === 0 || repoPaths === undefined) {
    return { documents: [], errors: [], reported };
  }
  const roots = declared
    .slice(0, MAX_DOCUMENTS_ROOTS)
    .map(({ value, line }) => ({
      root: normalize(posix.join(posix.dirname(entryPoint), value)),
      line,
    }));
  const accounts = new Set(directives.flatMap(directiveAccounts));
  const openedOn = new Map<string, string>();
  for (const directive of directives) {
    if (directive.type === "open" && !openedOn.has(directive.account)) {
      openedOn.set(directive.account, directive.date);
    }
  }
  // Sorted, a root's paths lie together: each root reads only its own.
  const paths = repoPaths.map(normalize).sort();
  const folders = datedFolders(
    paths,
    accounts,
    roots.map(({ root }) => depthOf(root)),
  );
  const found: DirectiveJson[] = [];
  const errors = errorBudget();
  // Listed whatever the budget: each says where discovery stopped.
  const limits: BeancountError[] = [];
  // A root named again is walked again, from the files the first walk found.
  const walked = new Map<string, ReturnType<typeof datedFiles>>();
  let left = MAX_DISCOVERED_DOCUMENTS;
  for (const { root, line } of roots) {
    if (left < 0) break;
    let dated = walked.get(root);
    if (dated === undefined) {
      dated = datedFiles(root, paths, folders);
      walked.set(root, dated);
    }
    if (dated === null) {
      errors.report([
        {
          ...pluginError(`Document root '${root}' does not exist`, {
            code: "E7006",
            file: entryPoint,
            line,
          }),
          column: 1,
        },
      ]);
      continue;
    }
    for (const { path, file, account, date } of dated) {
      left -= 1;
      if (left < 0) {
        limits.push({
          ...pluginError(
            `Document discovery stopped at '${path}': it reads at most ${MAX_DISCOVERED_DOCUMENTS} dated files for one ledger.`,
            { code: "TS_DOCUMENT_DISCOVERY_LIMIT", file: entryPoint, line },
          ),
          column: 1,
        });
        break;
      }
      const [year, month, day] = [date[1]!, date[2]!, date[3]!].map(
        decimalValue,
      );
      const invalid = stockDateRefusal(year, month, day);
      if (invalid !== undefined) {
        errors.report([
          pluginError(`Invalid date on document file '${file}': ${invalid}`, {
            file: entryPoint,
          }),
        ]);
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
        errors.report([
          {
            ...pluginError(
              `Invalid reference to ${state} account '${account}' (document "${path}")`,
              { code: "E1001", file: entryPoint, line },
            ),
            column: 1,
          },
        ]);
      }
    }
  }
  const unread = declared.length - roots.length;
  if (unread > 0) {
    limits.push({
      ...pluginError(
        `Document roots not read: ${unread}. A ledger reads at most ${MAX_DOCUMENTS_ROOTS} \`option "documents"\` declarations.`,
        {
          code: "TS_DOCUMENTS_ROOTS_LIMIT",
          file: entryPoint,
          line: declared[MAX_DOCUMENTS_ROOTS]!.line,
        },
      ),
      column: 1,
    });
  }
  found.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return {
    documents: found,
    errors: [...errors.listed("Document discovery errors"), ...limits],
    reported,
  };
}

/** What a path under `root` starts with: nothing under the repository's top. */
const prefixOf = (root: string) =>
  root === "." || root === "" ? "" : `${root}/`;

/** How many folders `root` names. */
const depthOf = (root: string) =>
  prefixOf(root) === "" ? 0 : root.split("/").length;

/**
 * Accounts by their names, last first, as a folder is read from its deepest
 * name up: `named` where some account's first name is reached.
 */
interface AccountNames {
  named: boolean;
  readonly above: Map<string, AccountNames>;
}

function accountNames(accounts: ReadonlySet<string>): AccountNames {
  const names: AccountNames = { named: false, above: new Map() };
  for (const account of accounts) {
    let node = names;
    for (const name of account.split(":").reverse()) {
      let next = node.above.get(name);
      if (next === undefined) {
        next = { named: false, above: new Map() };
        node.above.set(name, next);
      }
      node = next;
    }
    node.named = true;
  }
  return names;
}

/**
 * The folders of the sorted `paths` that hold dated files, read once for
 * every root: `folders` in path order, so the ones under a root lie together;
 * `files`, each one's dated files; and, for each root depth of `depths`,
 * `named` marks the folders whose names from that depth down, NFKC-normalized
 * and joined with `:`, are an account of `accounts`. A folder is normalized
 * name by name, which reads it as normalizing the joined names would: NFKC
 * never reaches across a `:`.
 */
function datedFolders(
  paths: readonly string[],
  accounts: ReadonlySet<string>,
  depths: readonly number[],
) {
  const filesIn = new Map<string, string[]>();
  for (const path of paths) {
    const slash = path.lastIndexOf("/");
    // A file outside any folder names no account.
    if (slash < 0 || !DATED.test(path.slice(slash + 1))) continue;
    const folder = path.slice(0, slash);
    const files = filesIn.get(folder);
    if (files === undefined) filesIn.set(folder, [path]);
    else files.push(path);
  }
  const folders = [...filesIn.keys()].sort();
  const named = new Map(
    depths.map((depth) => [depth, new Uint8Array(folders.length)]),
  );
  const tree = accountNames(accounts);
  folders.forEach((folder, at) => {
    const names = folder.split("/");
    let node: AccountNames | undefined = tree;
    for (let depth = names.length - 1; depth >= 0; depth -= 1) {
      for (const name of names[depth]!.normalize("NFKC").split(":").reverse()) {
        node = node?.above.get(name);
      }
      if (node === undefined) break;
      const marks = named.get(depth);
      if (node.named && marks !== undefined) marks[at] = 1;
    }
  });
  return {
    folders,
    files: folders.map((folder) => filesIn.get(folder)!),
    named,
  };
}

/**
 * The dated files under `root` that name an account, in the order
 * `account.walk` finds them, or `null` when no path is or lies under `root`.
 */
function datedFiles(
  root: string,
  paths: readonly string[],
  { folders, files, named }: ReturnType<typeof datedFolders>,
) {
  const prefix = prefixOf(root);
  if (
    paths[firstFrom(paths, prefix)]?.startsWith(prefix) !== true &&
    paths[firstFrom(paths, root)] !== root
  ) {
    return null;
  }
  const marks = named.get(depthOf(root))!;
  const dated = [];
  for (
    let at = firstFrom(folders, prefix);
    folders[at]?.startsWith(prefix) === true;
    at += 1
  ) {
    if (marks[at] !== 1) continue;
    const account = folders[at]!.slice(prefix.length)
      .replaceAll("/", ":")
      .normalize("NFKC");
    for (const path of files[at]!) {
      const parts = path.slice(prefix.length).split("/");
      const file = parts.at(-1)!;
      dated.push({ path, parts, file, account, date: DATED.exec(file)! });
    }
  }
  dated.sort((a, b) => walkOrder(a.parts, b.parts));
  return dated;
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
  // One push each: spread, 200,000 arguments overflow the stack.
  while (next < found.length) merged.push(found[next++]!);
  return merged;
}
