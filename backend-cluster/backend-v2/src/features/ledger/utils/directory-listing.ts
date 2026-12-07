import {
  DomainError,
  echoValue,
  ErrorCategory,
  NotFoundError,
} from "@/shared/errors";

/**
 * A directory listing that cannot be mistaken for an empty directory
 * (w23-routine/014). Shared by the repo service (REST `files`, MCP `listLedgerFiles`)
 * and the workflow (GraphQL `getLedgerDirContent`).
 *
 * Git stores no empty directories, so below the repository root an empty
 * listing means the path does not exist, and the ledger's 404 means it names
 * a file. Both used to read as an empty directory or an unnamed resource, so
 * an agent that misspelled `Imports` was told it was empty and could create a
 * duplicate tree. The root of an empty repository still lists as `[]`.
 */
export async function listDirectory<T>(
  dirPath: string | null | undefined,
  list: () => Promise<readonly T[]>,
): Promise<readonly T[]> {
  const named = dirPath?.replace(/^\/+|\/+$/g, "") || undefined;
  const entries = await list().catch((error: unknown) => {
    if (
      named !== undefined &&
      error instanceof DomainError &&
      error.category === ErrorCategory.NOT_FOUND
    ) {
      throw new NotFoundError(
        `Directory '${echoValue(named)}'`,
        undefined,
        FILE_NOT_DIRECTORY_HINT,
      );
    }
    throw error;
  });
  if (named !== undefined && entries.length === 0) {
    throw new NotFoundError(
      `Directory '${echoValue(named)}'`,
      undefined,
      "List its parent directory (or omit the path for the repository root) to see what exists; names are case-sensitive.",
    );
  }
  return entries;
}

/**
 * What a rename of a directory is told. The rename moves one file, so the
 * files in the directory move one at a time; each surface lists them with its
 * own directory read. It named only MCP's `listLedgerFiles`, which REST and
 * GraphQL sent too (w31-routine/408).
 */
export const RENAME_DIRECTORY_HINT =
  "Rename the files in it one at a time. List them with MCP `listLedgerFiles` and `dir_path`, GraphQL `getLedgerDirContent`, or REST `GET /api-gateway/v1/ledgers/{owner}/{name}/files?dir=`.";

/**
 * What a listing of a path that names a file is told. REST, GraphQL and MCP
 * list through {@link listDirectory}, so it names each surface's file read.
 * It said "read it with readLedgerFiles" on all three, and echoed the path the
 * message already names (w31-routine/410).
 */
export const FILE_NOT_DIRECTORY_HINT =
  "The path names a file, not a directory. Read it with MCP `readLedgerFiles`, GraphQL `getLedgerFile`, or REST `GET /api-gateway/v1/ledgers/{owner}/{name}/files/{path}`, or list its parent directory.";

/**
 * What a file read or write is told when its path names a directory: REST
 * and MCP reads and file-write previews, and GraphQL's `getLedgerFile` with
 * `missingAsError`. Each surface lists a directory with its own read; the
 * repo service named MCP's and REST's only, and GraphQL named its own only
 * (w31-routine/410).
 */
export const DIRECTORY_NOT_FILE_HINT =
  "Pass a file path. List a directory with MCP `listLedgerFiles` and `dir_path`, GraphQL `getLedgerDirContent`, or REST `GET /api-gateway/v1/ledgers/{owner}/{name}/files?dir=`.";
