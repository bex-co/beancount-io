/**
 * The `credentials` of every browser request that may act for the signed-in
 * user. A dashboard shown in a frame has no session, on whatever page the
 * frame is: it shows what is public, as it does on any other site. The server
 * draws it that way too (`getRequestSession`).
 */
export function sessionCredentials(): RequestCredentials {
  const framed = typeof window !== "undefined" && window.self !== window.top;
  return framed ? "omit" : "include";
}
