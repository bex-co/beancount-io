/**
 * The legacy Files alias, a folder or file (`files/tree/…`, `files/blob/…`),
 * or a file being created or uploaded (`files/new/…`, `files/upload/…`).
 */
const FILES_WORKSPACE_PATH =
  /^(\/ledger\/[^/]+\/[^/]+)\/files\/(?:content\/?$|(?:tree|blob|new|upload)\/[^/]+(?:\/|$))/;

/**
 * `/ledger/<owner>/<name>` when the pathname is a page of that ledger's Files
 * workspace (with or without a trailing slash), otherwise null.
 */
export function filesWorkspaceLedger(pathname: string): string | null {
  return FILES_WORKSPACE_PATH.exec(pathname)?.[1] ?? null;
}
