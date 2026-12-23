import { sessionVar, type Session } from "@/common/vars/session";
import type { OAuthSession } from "@/common/oauth/session-record";
import { apolloClient } from "@/common/apollo/client";
import { LogoutDocument } from "@/generated-graphql/graphql";
import { revokeOAuthSession } from "@/common/oauth/token-manager";
import { oauthTokenManager } from "@/common/oauth/oauth-token-manager";
import { clearServerScopedState } from "@/common/server-url-actions";
import { performLogout } from "./logout-action";
import { markAccountChoiceNeeded } from "@/common/oauth/account-choice";

/**
 * The current session when it belongs to the same user and server as `session`.
 * A refresh replaces the refresh token, so this one may hold a newer token.
 */
function currentOAuthSession(session: Session): OAuthSession | null {
  const current = sessionVar();
  return current?.kind === "oauth" &&
    current.userId === session.userId &&
    current.serverUrl === session.serverUrl
    ? current
    : null;
}

/**
 * Sign-out choke point: clear the session, wipe the persisted Apollo cache,
 * and reset the in-memory store so a later sign-in can never render another
 * account's ledger from disk.
 */
export async function actionLogout(session: Session) {
  let revokedToken: string | undefined;
  await performLogout(session, {
    cancelRefreshes: () => oauthTokenManager.cancelPendingRefreshes(),
    revokeOAuth: (passed) => {
      const newest = currentOAuthSession(session) ?? passed;
      revokedToken = newest.refreshToken;
      return revokeOAuthSession(newest);
    },
    revokeLegacy: async (authToken) => {
      await apolloClient.mutate({
        mutation: LogoutDocument,
        context: { headers: { authorization: `Bearer ${authToken}` } },
      });
    },
    clearLocalState: async () => {
      // A request made while the revocation was pending may have refreshed the
      // session again. Its token is revoked too, without waiting for the answer.
      await oauthTokenManager.cancelPendingRefreshes();
      const newest = currentOAuthSession(session);
      if (newest && newest.refreshToken !== revokedToken) {
        void revokeOAuthSession(newest).catch(() => undefined);
      }
      await clearServerScopedState();
    },
    markSignedOut: markAccountChoiceNeeded,
  });
}
