import {
  holdPendingAppLinkForSignIn,
  releaseHeldAppLink,
} from "../app-links/pending-app-link";
import { purgeApolloCache } from "../apollo/cache-persist";
import { apolloClient } from "../apollo/client";
import { forgetAccountVars } from "../vars/forget-account";
import { persistSession } from "../vars/session";
import { clearAccountChoiceNeeded } from "./account-choice";
import { createAuthorizationCompleter } from "./authorization-completer";
import { finalizeOAuthSignIn } from "./oauth-sign-in-finalizer";
import { createOAuthSessionFromCode } from "./code-exchange";
import { authorizationGeneration } from "./authorization-context";
import { getServerUrl } from "../vars/server-url";
import {
  clearPendingAuthorization,
  loadPendingAuthorization,
} from "./pending-authorization-storage";

export const completeOAuthAuthorization = createAuthorizationCompleter({
  contextVersion: authorizationGeneration,
  canComplete: (pending) => pending.serverUrl === getServerUrl(),
  loadPending: loadPendingAuthorization,
  clearPending: clearPendingAuthorization,
  exchange: createOAuthSessionFromCode,
  // A completed sign-in is the account choice the sign-out asked for.
  persist: async (session, isCurrent) => {
    // Setting the session wakes the link handler's session effect; the link
    // waiting for sign-in is the finisher's to open, not that effect's.
    holdPendingAppLinkForSignIn();
    try {
      // Every sign-in starts from an empty store. Before the session is set:
      // clearing cancels running queries, and the new account's start then.
      await apolloClient.clearStore().catch(() => undefined);
      // The saved copy too, which a signed-out launch leaves in place. After the
      // clear, so a save already due cannot put the old data back.
      await purgeApolloCache().catch(() => undefined);
      // And the last account's ledger, picks and marks, still here when its
      // session was lost rather than signed out.
      await forgetAccountVars();
      await persistSession(session, isCurrent);
      if (isCurrent()) await clearAccountChoiceNeeded().catch(() => undefined);
    } catch (error) {
      releaseHeldAppLink();
      throw error;
    }
  },
  afterPersist: async (_session, pending) => {
    try {
      await finalizeOAuthSignIn(pending.state);
    } finally {
      releaseHeldAppLink();
    }
  },
});
