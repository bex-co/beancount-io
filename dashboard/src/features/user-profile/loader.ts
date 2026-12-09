import { notFound, redirect } from "@tanstack/react-router";
import { rethrowEntityRouteError } from "@/common/lib/errors/entity-route-error";
import type { RouteLoader } from "@/common/types/route-loader";
import { GetUserProfileDocument } from "@/graphql/definitions";

export const userProfileLoader: RouteLoader<
  "/ledger/$username",
  { profileExists: true }
> = async ({ params, context, location }) => {
  const requestedUsername = params.username;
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

  return { profileExists: true };
};
