import { createIsomorphicFn } from "@tanstack/react-start";
import { getCookie } from "@tanstack/react-start/server";
import { AUTH_SESSION_COOKIE } from "./session-cookie";

/**
 * Whether the page is being rendered for a request that carries no session, so
 * that nobody is signed in whatever the API says or fails to say. A browser
 * cannot tell: the cookie is hidden from its scripts.
 */
export const isRequestWithoutSession = createIsomorphicFn()
  .client(() => false)
  .server(() => !getCookie(AUTH_SESSION_COOKIE));
