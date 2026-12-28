import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes } from "node:crypto";

const requestNonce = new AsyncLocalStorage<string>();

/**
 * Serve one request with a fresh nonce for its page's scripts.
 *
 * The server entry wraps each request in this, so the router built for it
 * (`ssr.nonce` in `src/router.tsx`) and the Content-Security-Policy header
 * name the same nonce, and no two pages share one.
 */
export function withRequestNonce<T>(serve: (nonce: string) => T): T {
  const nonce = randomBytes(16).toString("base64");
  return requestNonce.run(nonce, () => serve(nonce));
}

/** The nonce of the request being served, if any. */
export function getRequestNonceOnServer(): string | undefined {
  return requestNonce.getStore();
}
