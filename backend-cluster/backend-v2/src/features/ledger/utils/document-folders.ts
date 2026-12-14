import { posix } from "node:path";
import { scanIncludeLines } from "./include-target";

/**
 * Each documents root `source` (the entry point's text) declares, as a
 * repository path: `""` for the repository root. Read through
 * {@link scanIncludeLines} so optional spacing, string escapes, trailing-junk
 * rejection, multiline strings, BOM, and stock `\n`-only line breaks match
 * `backend-cluster/ledger`'s `document-discovery.ts` (w31-routine/149,
 * w31-routine/401, w31-routine/552). A root outside the repository holds no
 * folder a commit could move, so it is left out.
 */
export function documentRoots(source: string, entryPoint: string): string[] {
  const roots = scanIncludeLines(source).flatMap(({ option }) => {
    if (option?.name !== "documents") return [];
    const root = posix
      .normalize(posix.join(posix.dirname(entryPoint), option.value))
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
