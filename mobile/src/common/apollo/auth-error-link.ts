import { fromPromise, type Operation } from "@apollo/client";
import { onError } from "@apollo/client/link/error";
import type { Session } from "../oauth/session-record";
import { OAuthRefreshError } from "../oauth/token-manager";
import { tokenInTime } from "./write-limit";

export type AuthErrorLinkDependencies = {
  getSession: () => Session | null;
  refresh: () => Promise<string | undefined>;
  teardown: () => Promise<void>;
  onTerminalRefreshFailure: () => void;
};

/** Operation context naming the session a request is made for. */
export function sessionOwnerContext(session: Session | null) {
  return { sessionOwner: session };
}

/**
 * Whether the current session is still the one the operation was made for: the
 * same user on the same server. Tokens are not compared, because a refresh
 * replaces them. A user or server that is not known matches nothing but the
 * very same session object.
 */
function isOwnSession(operation: Operation, current: Session | null): boolean {
  const owner: Session | null | undefined = operation.getContext().sessionOwner;
  if (!owner || !current) return false;
  if (owner === current) return true;
  return (
    Boolean(owner.userId && owner.serverUrl) &&
    owner.userId === current.userId &&
    owner.serverUrl === current.serverUrl
  );
}

/** Refresh/replay policy kept independent of navigation and cache wiring. */
export function createAuthErrorLink(dependencies: AuthErrorLinkDependencies) {
  return onError(({ graphQLErrors, operation, forward }) => {
    const unauthenticated = graphQLErrors?.some(
      (error) => error.extensions?.code === "UNAUTHENTICATED",
    );
    if (!unauthenticated) return undefined;

    const session = dependencies.getSession();
    // No session is a signed-out app: whatever was still in flight (a deferred
    // refresh after Log out) has nothing to end, and tearing down again set
    // "Your session ended" over the Welcome screen and cleared a pending
    // sign-in (w21/924).
    if (session === null) return undefined;
    // Made for another account, or signed out: the answer says nothing about
    // the current session, and the request must not be resent under it.
    if (!isOwnSession(operation, session)) return undefined;
    if (session.kind !== "oauth" || operation.getContext().oauthRetry) {
      void dependencies.teardown();
      return undefined;
    }

    const refreshed = dependencies.refresh().catch((error: unknown) => {
      // A terminal failure has normally cleared the session already; only a
      // different account's session is left where it is.
      const current = dependencies.getSession();
      if (
        error instanceof OAuthRefreshError &&
        error.terminal &&
        (current === null || isOwnSession(operation, current))
      ) {
        dependencies.onTerminalRefreshFailure();
      }
      throw error;
    });
    return fromPromise(tokenInTime(operation, refreshed)).flatMap((token) => {
      // The session may have changed while the refresh was in flight.
      if (!isOwnSession(operation, dependencies.getSession())) {
        throw new OAuthRefreshError(false);
      }
      operation.setContext(
        ({ headers = {} }: { headers?: Record<string, string> }) => ({
          oauthRetry: true,
          headers: {
            ...headers,
            ...(token ? { authorization: `Bearer ${token}` } : {}),
          },
        }),
      );
      return forward(operation).map((result) => {
        if (
          result.errors?.some(
            (error) => error.extensions?.code === "UNAUTHENTICATED",
          ) &&
          isOwnSession(operation, dependencies.getSession())
        ) {
          void dependencies.teardown();
        }
        return result;
      });
    });
  });
}
