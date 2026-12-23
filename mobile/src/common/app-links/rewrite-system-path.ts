import { setPendingAppLink } from "./pending-app-link";
import { resolveAppLink, HOSTED_APP_ORIGIN } from "./resolve-app-link";
import { isOAuthCallbackUrl } from "./oauth-callback-url";
import { hasUnsavedEdits } from "../unsaved-edits-guard";
import type { Href } from "expo-router";

/**
 * Pure rewrite used by `app/+native-intent.tsx`. Kept free of server-url vars
 * so unit tests can load it under jest-lite. `initial` is false for a link that
 * reaches an app already running.
 */
export function rewriteSystemPath(
  path: string,
  serverUrl: string = HOSTED_APP_ORIGIN,
  initial = true,
): string | null {
  // Expo Router's own navigation to a link drops the screens it replaces
  // without their unsaved-changes alert. While a screen of a running app holds
  // unsaved edits the app stays put: Expo Router ignores a null path. The link
  // handler then asks, and opens a ledger link (`openAppLinkTarget`) or a link
  // straight to a screen (`openScreenLink`) itself (w23-routine/446).
  const holdForEdits = !initial && hasUnsavedEdits();

  // A callback completes a sign-in, so it is held only when none is pending.
  if (isOAuthCallbackUrl(path)) {
    return holdForEdits && !mayHavePendingSignIn() ? null : path;
  }

  const url = canonicalizeIncomingAppLinkUrl(path);
  if (!url) {
    return holdForEdits ? null : path;
  }

  const target = resolveAppLink(url, { serverUrl });
  if (!target) {
    if (holdForEdits) {
      return null;
    }
    if (pathIncludesLedger(path)) {
      return "/";
    }
    return path;
  }

  // Only the hosted origin's links are kept here: the selected server may not
  // be loaded yet, so the link handler keeps that server's own links.
  if (new URL(url).origin === HOSTED_APP_ORIGIN) {
    setPendingAppLink(target, url);
  }
  if (holdForEdits) {
    return null;
  }
  return hrefToPath(target.href);
}

// The record `pending-authorization-storage.ts` saves before the browser opens.
const PENDING_AUTHORIZATION_KEY = "oauth-pending-authorization";

/**
 * Whether a sign-in may be waiting for its callback. The stored record is read,
 * not a flag in memory, because the app may have restarted since the browser
 * opened. A record that cannot be read counts as pending: losing a sign-in is
 * worse than losing a draft.
 */
function mayHavePendingSignIn(): boolean {
  try {
    // Loaded on use: the module needs its native side as soon as it loads,
    // which the unit tests of this file's importers do not have.
    const SecureStore =
      require("expo-secure-store") as typeof import("expo-secure-store");
    return SecureStore.getItem(PENDING_AUTHORIZATION_KEY) !== null;
  } catch {
    return true;
  }
}

/**
 * Map an incoming system path or custom-scheme URL to a hosted https ledger
 * URL the resolver understands. Returns null when the input is not a ledger
 * link (so callers leave non-ledger deep links alone).
 */
export function canonicalizeIncomingAppLinkUrl(path: string): string | null {
  if (/^https?:\/\//i.test(path)) {
    return path;
  }
  // Custom-scheme links that still carry a /ledger/... path (simulator
  // verification when AASA is not yet live, or share-sheet fallbacks).
  const custom = /^[a-z][a-z0-9+.-]*:\/+(.+)$/i.exec(path);
  if (custom?.[1]) {
    const rest = custom[1].startsWith("/") ? custom[1] : `/${custom[1]}`;
    if (rest.startsWith("/ledger/")) {
      return `${HOSTED_APP_ORIGIN}${rest}`;
    }
  }
  if (path.startsWith("/ledger/") || path.startsWith("ledger/")) {
    const normalized = path.startsWith("/") ? path : `/${path}`;
    return `${HOSTED_APP_ORIGIN}${normalized}`;
  }
  return null;
}

/**
 * The screen a custom-scheme link names directly, such as `beancount://plan`,
 * read as Expo Router reads it: everything after the scheme is the path. Null
 * for ledger and web links, and for one that only brings the app forward.
 */
export function screenLinkPath(incoming: string): string | null {
  if (canonicalizeIncomingAppLinkUrl(incoming)) return null;
  const rest = /^[a-z][a-z0-9+.-]*:\/+([^#]*)/i.exec(incoming)?.[1];
  // The development client's own launch link names no screen.
  if (!rest || /^expo-development-client(?:[/?]|$)/.test(rest)) return null;
  return `/${rest}`;
}

/**
 * The hosted https URL of a `/ledger/…` link the app has no screen for: a
 * profile such as `/ledger/open_ledger`, or `/ledger` itself. Opening it in the
 * browser beats the old rewrite to Home for whatever ledger was current
 * (w21/346). Null for links the resolver maps, for anything that is not a
 * hosted ledger URL, and for foreign hosts, which are never opened from here.
 * The URL returned is the parsed one, so its path is the path that was checked.
 */
export function browserFallbackUrl(path: string): string | null {
  const url = canonicalizeIncomingAppLinkUrl(path);
  if (!url || !pathIncludesLedger(path)) return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.origin !== HOSTED_APP_ORIGIN) return null;
  if (!/^\/ledger(?:\/|$)/.test(parsed.pathname)) return null;
  return resolveAppLink(url) === null ? parsed.href : null;
}

function pathIncludesLedger(path: string): boolean {
  return /(?:^|\/)ledger\//.test(path) || /beancount\.io\/ledger\//i.test(path);
}

export function hrefToPath(href: Href): string {
  if (typeof href === "string") {
    return href;
  }
  if (!href || typeof href !== "object" || !("pathname" in href)) {
    return "/";
  }
  const pathname = String(href.pathname ?? "/");
  const params = (href.params ?? {}) as Record<string, string | undefined>;
  const query = Object.entries(params)
    .filter((entry): entry is [string, string] => typeof entry[1] === "string")
    .map(
      ([key, value]) =>
        `${encodeURIComponent(key)}=${encodeURIComponent(value)}`,
    )
    .join("&");
  return query ? `${pathname}?${query}` : pathname;
}

/** The route showing: `usePathname` and `useGlobalSearchParams`. */
export type ShownRoute = {
  pathname: string;
  params: Record<string, string | string[] | undefined>;
};

/**
 * Whether the route showing is `href`'s page. A param the page has dropped does
 * not count: the file editor clears `initialLine` once it has jumped there.
 */
export function isHrefShowing(href: Href, shown: ShownRoute): boolean {
  const { pathname, params = {} } =
    typeof href === "string" ? { pathname: href } : href;
  return (
    pathname === shown.pathname &&
    Object.entries(params).every(([key, value]) => {
      const current = shown.params[key];
      return current === undefined || current === decodedParam(String(value));
    })
  );
}

/** Expo Router decodes a param once more after parsing the URL (`routeText`). */
function decodedParam(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}
