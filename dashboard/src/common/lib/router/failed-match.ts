interface MatchResult {
  status: string;
  /** Set by the router on the match that shows its page for an unknown URL. */
  _notFound?: boolean;
}

/**
 * Whether a part of the page could not be loaded or was not found, so that the
 * page shown for it has its own title and metadata.
 */
export function hasFailedMatch(matches: readonly MatchResult[]): boolean {
  return matches.some(
    (match) =>
      match.status === "error" ||
      match.status === "notFound" ||
      Boolean(match._notFound),
  );
}
