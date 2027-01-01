import type { RouterContext } from "@/common/types/router-context";

interface MatchSnapshot {
  id?: string;
  status: string;
  globalNotFound?: boolean;
}

/**
 * Whether a part of the page could not be loaded or was not found, so that the
 * page shown for it has its own title and metadata. The matches that a route's
 * `head` is given can still hold the status from before they loaded.
 */
export function hasFailedMatch(
  context: Pick<RouterContext, "getRouteMatch"> | undefined,
  matches: readonly MatchSnapshot[],
): boolean {
  return matches.some((snapshot) => {
    const current =
      (snapshot.id && context?.getRouteMatch?.(snapshot.id)) || snapshot;
    return (
      current.status === "error" ||
      current.status === "notFound" ||
      Boolean(current.globalNotFound)
    );
  });
}
