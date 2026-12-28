import {
  HOSTED_APP_ORIGIN,
  normalizeOrigin,
  resolveAppLink,
  type AppLinkTarget,
} from "./resolve-app-link";
import {
  browserFallbackUrl,
  canonicalizeIncomingAppLinkUrl,
} from "./rewrite-system-path";

export type ServerLink =
  | { kind: "open"; target: AppLinkTarget; url: string }
  | { kind: "browser"; url: string }
  | { kind: "ignore" };

/**
 * What an incoming link means for the server the session is on. A custom-scheme
 * or bare-path link carries no host, so it means the selected server; an https
 * link means the server it names. A beancount.io link while another server is
 * selected is the hosted service's ledger, never the same-named one here, so it
 * goes to the browser (w21/348). So does a link with no host that the app has no
 * screen for, on the selected server; `+native-intent` opens the https ones.
 */
export function resolveServerLink(
  incoming: string,
  serverUrl: string,
): ServerLink {
  if (!/^https?:\/\//i.test(incoming)) {
    return resolveHostlessLink(incoming, normalizeOrigin(serverUrl));
  }
  const target = resolveAppLink(incoming, { serverUrl });
  if (target) return { kind: "open", target, url: incoming };
  const hosted = resolveAppLink(incoming, {
    serverUrl: HOSTED_APP_ORIGIN,
  });
  return hosted ? { kind: "browser", url: incoming } : { kind: "ignore" };
}

/**
 * The path is read at the root of an https URL, which settles any `..` in it,
 * and only then joined to the server, whose address may have a path of its own.
 */
function resolveHostlessLink(incoming: string, server: string): ServerLink {
  const page = browserFallbackUrl(incoming);
  if (page) {
    return {
      kind: "browser",
      url: `${server}${page.slice(HOSTED_APP_ORIGIN.length)}`,
    };
  }
  try {
    const link = new URL(canonicalizeIncomingAppLinkUrl(incoming) ?? incoming);
    // Joined to an origin, any other path would alter its host.
    if (!link.pathname.startsWith("/")) return { kind: "ignore" };
    const { href, pathname, search } = new URL(
      `${HOSTED_APP_ORIGIN}${link.pathname}${link.search}`,
    );
    const target = resolveAppLink(href);
    return target
      ? { kind: "open", target, url: `${server}${pathname}${search}` }
      : { kind: "ignore" };
  } catch {
    return { kind: "ignore" };
  }
}
