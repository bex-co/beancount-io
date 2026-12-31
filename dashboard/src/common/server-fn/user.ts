import { CombinedGraphQLErrors } from "@apollo/client/errors";
import { getClient } from "@/common/apollo/client";
import {
  getKeptUser,
  sayNobodyIsSignedIn,
} from "@/common/apollo/signed-in-user";
import { getErrorMessageKey } from "@/common/lib/errors/error-message";
import {
  GetCurrentUserDocument,
  type GetCurrentUserQuery,
} from "@/graphql/definitions";

export type UserProfile = NonNullable<GetCurrentUserQuery["userProfile"]>;

/**
 * The identity probe has three outcomes, not two. A transport or 5xx failure
 * says nothing about the session, so it must stay distinguishable from "no
 * session": treating an outage as signed-out sends a signed-in user to the
 * login form (w3-routine/646).
 */
export type AuthStatus = "signed-in" | "signed-out" | "unavailable";

export type UserProfileResult =
  | { status: "signed-in"; profile: UserProfile }
  | { status: "signed-out" }
  | {
      status: "unavailable";
      error: Error;
      /** Who was signed in when the server could last be asked. */
      kept?: UserProfile;
    };

export async function fetchUserProfile(
  defaultClient?: ReturnType<typeof getClient>,
  fetchPolicy: "network-only" | "cache-first" = "network-only",
): Promise<UserProfileResult> {
  const client = defaultClient ?? getClient();
  try {
    const result = await client.query({
      query: GetCurrentUserDocument,
      fetchPolicy,
    });
    const profile = result.data?.userProfile ?? null;
    // The resolver is anonymous-reachable and answers null with no session.
    return profile
      ? { status: "signed-in", profile }
      : { status: "signed-out" };
  } catch (error) {
    // Same classification as `isUnauthenticatedError`, without the auth
    // link's import chain.
    if (CombinedGraphQLErrors.is(error) && sayNobodyIsSignedIn(error.errors)) {
      return { status: "signed-out" };
    }
    // Route context cannot carry `unknown`; every Apollo failure is already
    // an Error, so only exotic non-Error throws are wrapped.
    return {
      status: "unavailable",
      error:
        error instanceof Error
          ? error
          : new Error("Authentication unavailable", { cause: error }),
      kept: getKeptUser(client),
    };
  }
}

/**
 * The root route context a profile result contributes. An unavailable probe
 * leaves the user of this page signed in, if there was one. Otherwise nobody
 * can say, which is not the same as signed out. Route context must stay
 * serializable, so it then contributes the localized message key for its
 * failure instead of the live Error.
 */
export function toAuthContext(result: UserProfileResult): {
  userProfile: UserProfile | null;
  authStatus: AuthStatus;
  authErrorKey: string | undefined;
} {
  if (result.status === "unavailable" && result.kept) {
    return toAuthContext({ status: "signed-in", profile: result.kept });
  }
  return {
    userProfile: result.status === "signed-in" ? result.profile : null,
    authStatus: result.status,
    authErrorKey:
      result.status === "unavailable"
        ? getErrorMessageKey(result.error)
        : undefined,
  };
}
