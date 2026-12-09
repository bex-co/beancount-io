import { defaultParseSearch } from "@tanstack/react-router";

const LEDGER_FILTER_KEYS = ["account", "filter", "time"] as const;
const ASK_PATH = /^\/ledger\/[^/]+\/[^/]+\/(?:agent|ask)\/?$/i;

function jsonValue(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

/** The router quotes a string only when its contents can also parse as JSON. */
function searchText(raw: string, decoded: unknown): string {
  return typeof decoded === "string" && jsonValue(decoded) !== undefined
    ? decoded
    : raw;
}

export function parseRouterSearch(search: string) {
  const parsed = defaultParseSearch(search) as Record<string, unknown>;
  const params = new URLSearchParams(search);
  for (const key of LEDGER_FILTER_KEYS) {
    const values = params.getAll(key);
    const raw = values[0];
    if (values.length === 1 && raw !== undefined) {
      parsed[key] = searchText(raw, parsed[key]);
    }
  }
  return parsed;
}

export function rewriteSearchInput({ url }: { url: URL }) {
  if (!ASK_PATH.test(url.pathname)) return url;
  const values = url.searchParams.getAll("q");
  const raw = values[0];
  if (values.length !== 1 || raw === undefined) return url;

  // Give Ask the router's own string encoding before it parses the query.
  // Other routes also use `q` and keep the default decoding.
  const decoded = jsonValue(raw);
  if (decoded !== undefined && searchText(raw, decoded) === raw) {
    url.searchParams.set("q", JSON.stringify(raw));
  }
  return url;
}
