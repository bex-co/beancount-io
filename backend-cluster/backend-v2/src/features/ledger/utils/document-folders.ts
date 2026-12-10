import { posix } from "node:path";

/**
 * Beancount's `option "documents"` (`beancount.ops.documents`): each root,
 * relative to the entry point's folder, holds folders named for accounts, and
 * a file `YYYY-MM-DD.<anything>` in `<root>/Assets/Bank/Checking` is a
 * document of `Assets:Bank:Checking` while some entry names that account. The
 * hosted engine reads the option from the entry point alone, with this
 * pattern (`backend-cluster/ledger`, `document-discovery.ts`), so an account
 * rename finds the folders it has to move the same way (w31-routine/149). A line
 * starts at the text's start or after a `\n` alone, as Beancount's lexer
 * reads one: a comment holding U+2028, U+2029 or a lone `\r` runs on to that
 * `\n`, so an option after one is no root (w31-routine/401).
 */
const DOCUMENTS_OPTION =
  /(?<![^\n])[^\S\r\n]*option[^\S\r\n]+"documents"[^\S\r\n]+"([^"]*)"/gu;

/**
 * Each documents root `source` (the entry point's text) declares, as a
 * repository path: `""` for the repository root. A root outside the
 * repository holds no folder a commit could move, so it is left out.
 */
export function documentRoots(source: string, entryPoint: string): string[] {
  const roots = [...source.matchAll(DOCUMENTS_OPTION)].flatMap((match) => {
    const root = posix
      .normalize(posix.join(posix.dirname(entryPoint), match[1]!))
      .replace(/^\/+/u, "")
      .replace(/\/+$/u, "");
    if (root === ".." || root.startsWith("../")) return [];
    return [root === "." ? "" : root];
  });
  return [...new Set(roots)];
}

/**
 * The folder under `root` named for `account` as it is spelled, where Fava
 * files a statement uploaded for it.
 */
export function accountFolder(root: string, account: string): string {
  const folders = account.split(":").join("/");
  return root === "" ? folders : `${root}/${folders}`;
}

/**
 * The account names a folder stands for, given as its folders' names below a
 * documents root: as stored, the spelling {@link accountFolder} writes, and
 * NFKC-normalized, as stock discovery (`account.walk`) and the hosted engine
 * read it, so a folder stored decomposed (`Cafe` and U+0301, as macOS often
 * writes it) or full-width (`Ｔransport`) holds `Café`'s or `Transport`'s
 * documents too (w31-routine/429).
 */
function folderAccounts(folders: readonly string[]): string[] {
  const stored = folders.join(":");
  return [stored, stored.normalize("NFKC")];
}

/** Whether the folder `folders` names below a documents root holds `account`'s documents. */
export function holdsAccount(
  folders: readonly string[],
  account: string,
): boolean {
  return folderAccounts(folders).includes(account);
}

/** Whether a folder of `account`'s documents may lie below the one `folders` names. */
export function leadsToAccount(
  folders: readonly string[],
  account: string,
): boolean {
  return folderAccounts(folders).some((name) => account.startsWith(`${name}:`));
}
