import { notFound, redirect } from "@tanstack/react-router";
import type { RouterContext } from "@/common/types/router-context";
import { rethrowEntityRouteError } from "@/common/lib/errors/entity-route-error";
import {
  GetCommitDetailsDocument,
  type GetCommitDetailsQuery,
} from "@/graphql/definitions";

/** The same URL (still encoded) with the commit segment replaced. */
function commitHref(href: string, sha: string): string {
  const suffixAt = href.search(/[?#]/);
  const path = suffixAt === -1 ? href : href.slice(0, suffixAt);
  const suffix = suffixAt === -1 ? "" : href.slice(suffixAt);
  const segments = path.split("/");
  segments[5] = sha;
  return segments.join("/") + suffix;
}

export async function loadCommitRoute({
  context,
  params,
  location,
}: {
  context: Pick<RouterContext, "client">;
  params: { ledgerOwner: string; ledgerName: string; commitSha: string };
  location: { href: string; pathname: string };
}) {
  const ledgerId = `${params.ledgerOwner}/${params.ledgerName}`;
  let commit: NonNullable<GetCommitDetailsQuery["getCommitDetails"]>;
  try {
    const { data } = await context.client.query({
      query: GetCommitDetailsDocument,
      variables: { ledgerId, sha: params.commitSha },
      fetchPolicy: "cache-first",
    });
    if (!data?.getCommitDetails) throw notFound();
    commit = data.getCommitDetails;
  } catch (error) {
    return rethrowEntityRouteError(error, location);
  }
  // The API resolves any revision (`deb272d`, an uppercase SHA, `main`), but
  // the page, its history row and its canonical are keyed by the full SHA:
  // send an alias there. Temporary, unlike the ledger-slug 301: `main` moves
  // and an abbreviation can later become ambiguous.
  if (commit.sha !== params.commitSha) {
    context.client.writeQuery({
      query: GetCommitDetailsDocument,
      variables: { ledgerId, sha: commit.sha },
      data: { getCommitDetails: commit },
    });
    throw redirect({
      href: commitHref(location.href, commit.sha),
      statusCode: 307,
    });
  }
}
