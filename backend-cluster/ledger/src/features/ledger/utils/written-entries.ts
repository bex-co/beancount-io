import type { DirectiveJson, FileMap } from "@rustledger/wasm";
import type { BeancountErrorPublic } from "@/foundation/ledger-api-types";
import {
  getDirectiveSourceLocation,
  parseLedgerFiles,
  type LedgerSnapshot,
  type ReplacedSourceRange,
} from "@/foundation/rustledger";

/**
 * What the checks of the entries that a write brings share (`unnamed-lots.ts`,
 * `statement-balances.ts`).
 */

/** A ledger's files, as a write finds them or would leave them. */
export interface LedgerFiles {
  files: FileMap;
  entryPoint: string;
  repoPaths?: readonly string[];
}

/** The ledger that a write finds, and the lines there of what an edit replaces. */
export interface ReplacedEntries {
  ledger: LedgerFiles;
  lines: readonly ReplacedSourceRange[];
}

/** An error of an entry, and what tells it in an edit of that entry. */
export interface EntryError {
  key: string;
  error: BeancountErrorPublic;
}

/** Whether a directive starts on one of the lines `written`. */
export function startsIn(
  written: readonly ReplacedSourceRange[],
): (directive: DirectiveJson) => boolean {
  const lines = new Set(
    written.flatMap(({ file, startLine, lineCount }) =>
      Array.from(
        { length: lineCount },
        (_, index) => `${file}:${startLine + index + 1}`,
      ),
    ),
  );
  return (directive) => {
    const at = getDirectiveSourceLocation(directive);
    return at !== undefined && lines.has(`${at.filename}:${at.lineno}`);
  };
}

/** The parse that a ledger's errors are from, which places no entry. */
export const parseUnplaced = ({ files, entryPoint, repoPaths }: LedgerFiles) =>
  parseLedgerFiles(files, entryPoint, { repoPaths });

/** A ledger's parse that says where each of its entries is. */
export const parsePlaced = ({
  files,
  entryPoint,
  repoPaths,
}: LedgerFiles): Promise<LedgerSnapshot> =>
  parseLedgerFiles(files, entryPoint, {
    repoPaths,
    includeSourceDetails: true,
  });

/** What `found` has and the entries `had` did not, one for one. */
export function notHad<T extends Pick<EntryError, "key">>(
  found: readonly T[],
  had: readonly Pick<EntryError, "key">[],
): T[] {
  const keys = had.map(({ key }) => key);
  return found.filter(({ key }) => {
    const at = keys.indexOf(key);
    return at < 0 || !keys.splice(at, 1);
  });
}
