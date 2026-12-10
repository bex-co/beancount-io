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

/** The directory goes in the new path. Keep other query parameters as sent. */
export function legacyFilesRedirectHref(
  href: string,
  searchStr: string,
): string {
  const pathname = href.split(/[?#]/u, 1)[0];
  const search = new URLSearchParams(searchStr);
  search.delete("dirPath");
  const query = search.toString();
  return query ? `${pathname}?${query}` : pathname;
}
