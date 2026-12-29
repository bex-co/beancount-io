import {
  browserFallbackUrl,
  rewriteSystemPath,
} from "@/common/app-links/rewrite-system-path";
import { HOSTED_APP_ORIGIN } from "@/common/app-links/resolve-app-link";
import { closeModalRoutes } from "@/common/app-links/modal-routes";
import { openLinkInBrowser } from "@/common/app-links/open-in-browser";
import { resolveServerLink } from "@/common/app-links/server-link";
import { getServerUrl } from "@/common/vars/server-url";

/**
 * Rewrite incoming Universal / App Link paths before Expo Router matches them.
 * Without this, `https://beancount.io/ledger/...` is treated as an in-app route
 * and lands on +not-found.
 *
 * At a cold start the saved server is not loaded yet, so a link is read against
 * its own origin and the link handler decides once the server is known. In a
 * running app it is loaded, and a link to another server leaves the app where
 * it is: the link handler opens that one in the browser.
 */
export function redirectSystemPath({
  path,
  initial,
}: {
  path: string;
  initial: boolean;
}): string | null | Promise<string> {
  try {
    // A ledger link with no screen here goes to the browser, and the app stays
    // where it is (a null path is ignored; a cold start shows the default
    // route) (w21/346). It carries the marker that keeps billing off it, as
    // every beancount.io page the app opens does (ADR 001 D14). A link with no
    // host means the selected server, which may not be loaded yet, so the link
    // handler opens that one.
    const browserUrl = browserFallbackUrl(path);
    if (browserUrl) {
      if (/^https?:\/\//i.test(path)) {
        void openLinkInBrowser(browserUrl).catch(() => undefined);
      }
      return null;
    }
    if (
      !initial &&
      resolveServerLink(path, getServerUrl()).kind === "browser"
    ) {
      return null;
    }
    // Prefer the URL's own origin when the system hands us an absolute link so
    // self-hosted hosts resolve; otherwise fall back to the hosted origin.
    let serverUrl = HOSTED_APP_ORIGIN;
    if (/^https?:\/\//i.test(path)) {
      try {
        serverUrl = new URL(path).origin;
      } catch {
        serverUrl = HOSTED_APP_ORIGIN;
      }
    }
    const target = rewriteSystemPath(path, serverUrl, initial);
    // Null keeps the app where it is, so a sheet that is up stays too.
    if (initial || target === null) return target;
    return closeModalRoutes(target).then(() => target);
  } catch {
    return "/";
  }
}
