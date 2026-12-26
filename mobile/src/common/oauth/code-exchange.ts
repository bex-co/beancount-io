import { afterLimit } from "../after-limit";
import { endpointFor } from "../server-url-validation";
import type { OAuthSession } from "./session-record";
import type { PendingOAuthAuthorization } from "./authorization-result";
import {
  accessTokenExpiry,
  parseOAuthTokenResponse,
  type OAuthTokenResponse,
} from "./token-response";

/**
 * How long the two requests have together. React Native sets no limit, so on a
 * connection that went dead the sign-in never ended, and every later one
 * waited with it (w23-routine/560).
 *
 * A shorter limit costs sign-ins. The code works once, so a slow answer that is
 * not waited for is a finished sign-in thrown away, and the profile takes 90
 * seconds while the ledger service hangs. And iOS needs 39 seconds to notice
 * that an HTTP/2 connection is dead: after an abort before that, the next
 * sign-in goes out on the same one. At the hosted server, Cloudflare gives up
 * on a request after 120.
 */
const SIGN_IN_LIMIT_MS = 120_000;

async function exchangeCode(
  pending: PendingOAuthAuthorization,
  code: string,
  fetcher: typeof fetch,
  signal: AbortSignal,
): Promise<OAuthTokenResponse> {
  const response = await fetcher(pending.tokenEndpoint, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    credentials: "omit",
    redirect: "error",
    signal,
    body: new URLSearchParams({
      grant_type: "authorization_code",
      client_id: pending.clientId,
      code,
      code_verifier: pending.codeVerifier,
      redirect_uri: pending.redirectUri,
      resource: pending.resource,
    }).toString(),
  });
  const body: unknown = await response.json();
  if (!response.ok) throw new Error("OAuth code exchange failed");
  return parseOAuthTokenResponse(body, {
    expectedScopes: pending.scopes,
    requireRefreshToken: true,
  });
}

async function resolveCurrentUserId(
  pending: PendingOAuthAuthorization,
  accessToken: string,
  fetcher: typeof fetch,
  signal: AbortSignal,
): Promise<string> {
  const response = await fetcher(
    endpointFor(pending.serverUrl, "api-gateway/"),
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-app-id": "beancount-mobile",
        authorization: `Bearer ${accessToken}`,
      },
      credentials: "omit",
      redirect: "error",
      signal,
      body: JSON.stringify({
        query: "query OAuthCurrentUser { userProfile { id } }",
      }),
    },
  );
  const body: unknown = await response.json();
  const userId =
    typeof body === "object" &&
    body !== null &&
    "data" in body &&
    typeof body.data === "object" &&
    body.data !== null &&
    "userProfile" in body.data &&
    typeof body.data.userProfile === "object" &&
    body.data.userProfile !== null &&
    "id" in body.data.userProfile &&
    typeof body.data.userProfile.id === "string"
      ? body.data.userProfile.id
      : undefined;
  if (!response.ok || !userId) {
    throw new Error("Authenticated user profile is unavailable");
  }
  return userId;
}

/** Exchange a code and resolve the caller through GraphQL; tokens stay opaque. */
async function requestSession(
  pending: PendingOAuthAuthorization,
  code: string,
  fetcher: typeof fetch,
  now: number,
  signal: AbortSignal,
): Promise<OAuthSession> {
  const token = await exchangeCode(pending, code, fetcher, signal);
  if (!token.refreshToken) {
    throw new Error("OAuth token response is invalid");
  }
  const userId = await resolveCurrentUserId(
    pending,
    token.accessToken,
    fetcher,
    signal,
  );
  return {
    kind: "oauth",
    serverUrl: pending.serverUrl,
    issuer: pending.issuer,
    resource: pending.resource,
    tokenEndpoint: pending.tokenEndpoint,
    revocationEndpoint: pending.revocationEndpoint,
    clientId: pending.clientId,
    userId,
    scopes: token.scopes,
    tokenType: "Bearer",
    accessToken: token.accessToken,
    accessTokenExpiresAt: accessTokenExpiry(now, token.expiresIn),
    refreshToken: token.refreshToken,
  };
}

/**
 * The session for a code, or a failure once the time is up. An answer that
 * still comes then changes nothing. If the server has issued tokens by then,
 * nobody holds them, and they expire unused.
 */
export function createOAuthSessionFromCode(
  pending: PendingOAuthAuthorization,
  code: string,
  fetcher: typeof fetch = fetch,
  now: number = Date.now(),
): Promise<OAuthSession> {
  const controller = new AbortController();
  return new Promise((resolve, reject) => {
    const stop = afterLimit(SIGN_IN_LIMIT_MS, () => {
      // Not left to the abort: on iOS an aborted `fetch` leaves the body of an
      // answer that had begun to arrive pending.
      reject(new Error("The server did not answer in time"));
      controller.abort();
    });
    requestSession(pending, code, fetcher, now, controller.signal)
      .then(resolve, reject)
      .finally(stop);
  });
}
