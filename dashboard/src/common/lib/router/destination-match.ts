import type { AnyRouteMatch, AnyRouter } from "@tanstack/react-router";

/**
 * The page a location leads to, as the router matches it. While a navigation
 * loads, the router's state holds the matches of the page still shown and only
 * the location of the next one.
 */
export function destinationMatch(
  router: AnyRouter,
  location: AnyRouter["state"]["location"],
): AnyRouteMatch | undefined {
  return router.matchRoutes(location).at(-1);
}
