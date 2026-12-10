import { defaultParseSearch } from "@tanstack/react-router";

const LEDGER_FILTER_KEYS = ["account", "filter", "time"] as const;
const TEXT_SEARCH_BY_ROUTE = [
  { path: /^\/(?:ledger-gallery|gallery)\/?$/i, key: "q" },
  { path: /^\/ledger\/[^/]+\/?$/i, key: "q" },
  { path: /^\/ledger\/[^/]+\/[^/]+\/(?:agent|ask)\/?$/i, key: "q" },
  { path: /^\/ledger\/[^/]+\/[^/]+\/accounts\/?$/i, key: "search" },
] as const;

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
  const route = TEXT_SEARCH_BY_ROUTE.find(({ path }) =>
    path.test(url.pathname),
  );
  if (!route) return url;
  const { key } = route;
  const values = url.searchParams.getAll(key);
  const raw = values[0];
  if (values.length !== 1 || raw === undefined) return url;

  // Use the router's own string encoding before parsing can coerce the text.
  const decoded = jsonValue(raw);
  if (decoded !== undefined && searchText(raw, decoded) === raw) {
    url.searchParams.set(key, JSON.stringify(raw));
  }
  return url;
}
