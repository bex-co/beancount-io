import { useReactiveVar } from "@apollo/client";
import { sessionVar } from "@/common/vars";
import {
  useCurrentUserAvatarQuery,
  useCurrentUserDefaultCurrencyQuery,
  useCurrentUserQuery,
} from "@/generated-graphql/graphql";
import { userDisplayName } from "@/common/user-display";
import { isUnsupportedDocumentError } from "@/common/graphql-unsupported";

// Servers whose schema rejected `avatarUrl`. A rejected query is never
// cached, so without this every mount would ask again and fail again.
const serversWithoutAvatars = new Set<string>();
// Servers whose schema rejected `defaultCurrency` (w3-routine/m62), for the same reason.
const serversWithoutDefaultCurrency = new Set<string>();

/** The signed-in account's profile, shared by the drawer, Settings and the
 * Profile screen through one cached query. */
export function useCurrentUser() {
  const session = useReactiveVar(sessionVar);
  // Legacy sessions predate per-session servers and use the default one.
  const server = session?.serverUrl ?? "";
  const { data, loading, error, refetch } = useCurrentUserQuery({
    skip: !session,
  });
  // Best effort: on a server without `avatarUrl` this fails on its own and
  // the avatar falls back to initials.
  const avatar = useCurrentUserAvatarQuery({
    skip: !session || serversWithoutAvatars.has(server),
    onError: (avatarError) => {
      // Only a schema that rejects the field means "unsupported": a network
      // failure, or a GraphQL-wrapped outage or rate limit, may pass, where
      // one of those turned photos off until a restart (w21/803).
      if (session && isUnsupportedDocumentError(avatarError)) {
        serversWithoutAvatars.add(server);
      }
    },
  });
  const profile = data?.userProfile ?? null;
  const user = profile
    ? { ...profile, avatarUrl: avatar.data?.userProfile?.avatarUrl ?? null }
    : null;
  return {
    user,
    displayName: profile ? userDisplayName(profile) : "",
    loading: loading && !profile,
    error,
    // Settings' and Profile's Try again. The photo is its own read: one that
    // failed with the profile stayed failed, the account shown with initials,
    // until a screen remounted (w23-routine/364). So it is read again while it
    // has nothing, on a server that has not rejected the field. Settles once
    // both have, so the tile stays busy until then; only the profile rejects.
    refetch: () =>
      Promise.all([
        refetch(),
        session && !avatar.data && !serversWithoutAvatars.has(server)
          ? avatar.refetch().catch(() => undefined)
          : undefined,
      ]),
  };
}

/**
 * The saved currency a new ledger opens with (w3-routine/m62), or null where none is
 * saved or the server predates the field. Its own query, so an older server
 * refuses only this read, and only once.
 */
export function useSavedDefaultCurrency(): string | null {
  const session = useReactiveVar(sessionVar);
  const server = session?.serverUrl ?? "";
  const { data } = useCurrentUserDefaultCurrencyQuery({
    skip: !session || serversWithoutDefaultCurrency.has(server),
    onError: (error) => {
      if (session && isUnsupportedDocumentError(error)) {
        serversWithoutDefaultCurrency.add(server);
      }
    },
  });
  return data?.userProfile?.defaultCurrency ?? null;
}
