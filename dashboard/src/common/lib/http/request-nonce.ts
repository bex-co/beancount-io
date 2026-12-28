import { createIsomorphicFn } from "@tanstack/react-start";
import { getRequestNonceOnServer } from "./request-nonce.server";

/**
 * The nonce the router gives every script it renders (`ssr.nonce`).
 *
 * On the server it is the request's own (`withRequestNonce`). The browser
 * makes none: when the router hydrates, it reads the server's from the page
 * (the `csp-nonce` meta tag the router writes into the head).
 */
export const getRequestNonce = createIsomorphicFn()
  .server(getRequestNonceOnServer)
  .client((): string | undefined => undefined);
