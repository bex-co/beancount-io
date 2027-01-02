import { createIsomorphicFn } from "@tanstack/react-start";
import { getRequestSession } from "./request-session.server";

/**
 * Whether the page is being rendered for a request that carries no session, so
 * that nobody is signed in whatever the API says or fails to say. A browser
 * cannot tell: the cookie is hidden from its scripts.
 */
export const isRequestWithoutSession = createIsomorphicFn()
  .client(() => false)
  .server(() => !getRequestSession());
