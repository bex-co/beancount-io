import { notFound, redirect } from "@tanstack/react-router";
import { rethrowEntityRouteError } from "@/common/lib/errors/entity-route-error";
import type { RouteLoader } from "@/common/types/route-loader";
import {
  GetUserProfileDocument,
  GetUserRepositoriesDocument,
} from "@/graphql/definitions";
import {
  DEFAULT_LEDGER_COLLECTION_SORT,
  profileLedgerReads,
  userProfileSearchSchema,
} from "./lib/search";

export const userProfileLoader: RouteLoader<
  "/ledger/$username",
  { profileExists: true }
> = async ({ params, context, location, cause }) => {
  const requestedUsername = params.username;
  // The ledger collection's first read, beside the profile's, so it renders
  // on the server. Staying on the profile (a new search or sort) leaves the
  // read to the collection. A failure is the collection's to show and retry.
  const search = userProfileSearchSchema.parse(location.search);
  const { page, inventory } = profileLedgerReads(
    requestedUsername,
    search.q ?? "",
    search.sort ?? DEFAULT_LEDGER_COLLECTION_SORT,
  );
  const ledgerReads =
    cause === "stay"
      ? []
      : [page, inventory].flatMap((variables) =>
          variables
            ? context.client
                .query({
                  query: GetUserRepositoriesDocument,
                  variables,
                  fetchPolicy: "cache-first",
                })
                .catch(() => undefined)
            : [],
        );
  let data;
  try {
    const result = await context.client.query({
      query: GetUserProfileDocument,
      variables: { username: requestedUsername },
      fetchPolicy: "cache-first",
    });
    data = result.data;
  } catch (error) {
    rethrowEntityRouteError(error, location);
    return { profileExists: true };
  }

  const profile = data?.getUserProfile?.profile;
  if (!profile) throw notFound();

  const { username } = profile;
  if (
    username !== requestedUsername &&
    username.toLowerCase() === requestedUsername.toLowerCase()
  ) {
    const suffixIndex = location.href.search(/[?#]/);
    const suffix = suffixIndex === -1 ? "" : location.href.slice(suffixIndex);
    throw redirect({
      href: `/ledger/${encodeURIComponent(username)}${suffix}`,
      statusCode: 301,
    });
  }

  await Promise.all(ledgerReads);
  return { profileExists: true };
};
