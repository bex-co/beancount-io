import { Linking } from "react-native";
import {
  browserFallbackUrl,
  rewriteSystemPath,
} from "@/common/app-links/rewrite-system-path";
import { HOSTED_APP_ORIGIN } from "@/common/app-links/resolve-app-link";
import { closeModalRoutes } from "@/common/app-links/modal-routes";
import { withAppMarker } from "@/common/site-url";

/**
 * Rewrite incoming Universal / App Link paths before Expo Router matches them.
 * Without this, `https://beancount.io/ledger/...` is treated as an in-app route
 * and lands on +not-found.
 *
 * Uses the hosted origin as the server hint here: +native-intent runs before
 * app providers, so reactive server-url overrides are not reliably available.
 * Self-hosted https hosts still resolve when the incoming URL's host matches
 * (resolveAppLink always accepts the URL's own host when passed as serverUrl).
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
        void Linking.openURL(withAppMarker(browserUrl)).catch(() => undefined);
      }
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
