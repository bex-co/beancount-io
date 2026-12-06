import { ApiClient } from "./api-client";
import { FavaApiClient } from "./types";

/**
 * Entry/bulk writes can cold-start past the shared 30s read default (WASM load
 * or git warm-up). Aborting after the ledger already committed makes a user
 * retry duplicate the append — see `.pm/w3-routine/003.md`. Prefer a longer write
 * budget on authenticated clients that own mutations.
 */
export const FAVA_WRITE_TIMEOUT_MS = 90_000;

export const createFavaApi = (
  baseUrl: string,
  username: string,
  password: string,
  onWrite?: () => void,
): FavaApiClient => {
  return new ApiClient({
    baseUrl,
    timeoutMs: FAVA_WRITE_TIMEOUT_MS,
    onWrite,
    baseApiParams: {
      headers: {
        Authorization: `Basic ${Buffer.from(`${username}:${password}`).toString("base64")}`,
      },
    },
  });
};

/**
 * Ask ledger-v2 to use Gitea's unauthenticated client. This private protocol
 * can read public repositories only and carries no reusable user credential.
 */
export const createAnonymousFavaApi = (baseUrl: string): FavaApiClient => {
  return new ApiClient({
    baseUrl,
    baseApiParams: { headers: { Authorization: "Anonymous" } },
  });
};

/**
 * Reuse an `Authorization` header the caller already holds.
 *
 * The git proxies translate a user's app credentials into their Gitea
 * credentials before forwarding, and ledger-v2 authenticates against the same
 * Gitea identity — so they have a ready-made header and never see the
 * username/password pair `createFavaApi` wants.
 */
export const createFavaApiWithAuthorization = (
  baseUrl: string,
  authorization: string,
  /** Overrides `ApiClient`'s 30s default — see `GATE_TIMEOUT_MS`. */
  timeoutMs?: number,
): FavaApiClient => {
  return new ApiClient({
    baseUrl,
    baseApiParams: { headers: { Authorization: authorization } },
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
  });
};
