/**
 * The legacy Files alias, a folder or file (`files/tree/…`, `files/blob/…`),
 * or a file being created or uploaded (`files/new/…`, `files/upload/…`).
 */
// Case-insensitive, as the router's own matching is (#345). The capture
// normalizes the literal `/ledger` prefix while keeping the owner and ledger
// names as addressed.
const FILES_WORKSPACE_PATH =
  /^\/ledger(\/[^/]+\/[^/]+)\/files\/(?:content\/?$|(?:tree|blob|new|upload)\/[^/]+(?:\/|$))/i;

/**
 * `/ledger/<owner>/<name>` when the pathname is a page of that ledger's Files
 * workspace (with or without a trailing slash), otherwise null.
 */
export function filesWorkspaceLedger(pathname: string): string | null {
  const match = FILES_WORKSPACE_PATH.exec(pathname);
  return match ? `/ledger${match[1]}` : null;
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
