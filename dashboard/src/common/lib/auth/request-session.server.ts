import { getCookie, getRequestHeader } from "@tanstack/react-start/server";
import { AUTH_SESSION_COOKIE } from "./session-cookie";

/** `Sec-Fetch-Dest` of a page that is loaded into another page. */
const FRAME_DESTINATIONS = ["iframe", "frame", "embed", "object"];

/**
 * The session token of the request being served, if it has one. A dashboard
 * shown in a frame has no session (`sessionCredentials`), so the cookie of a
 * request for one does not count.
 */
export function getRequestSession(): string | undefined {
  const destination = getRequestHeader("sec-fetch-dest");
  if (destination && FRAME_DESTINATIONS.includes(destination)) return undefined;
  return getCookie(AUTH_SESSION_COOKIE);
}
