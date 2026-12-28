import { endpointFor } from "./server-url-validation";

/** The smallest request a Beancount.io server answers, without a session. */
export function askServerHealth(
  serverUrl: string,
  fetcher: typeof fetch,
  signal?: AbortSignal,
): Promise<Response> {
  return fetcher(endpointFor(serverUrl, "api-gateway/"), {
    method: "POST",
    headers: { "content-type": "application/json" },
    credentials: "omit",
    body: JSON.stringify({ query: "query ServerHealth { health }" }),
    signal,
  });
}
