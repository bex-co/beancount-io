import type { AnyRouter } from "@tanstack/react-router";

/** The status that the server answers with for the page the router shows. */
export function responseStatus({ state }: AnyRouter): 200 | 404 | 500 {
  if (state.matches.some(({ status }) => status === "error")) return 500;
  return state.matches.some(
    (match) => match.status === "notFound" || match._notFound,
  )
    ? 404
    : 200;
}
