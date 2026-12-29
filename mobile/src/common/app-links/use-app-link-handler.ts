import { useEffect, useRef } from "react";
import { Linking as RnLinking } from "react-native";
import {
  router,
  useGlobalSearchParams,
  useNavigationContainerRef,
  usePathname,
  type Href,
} from "expo-router";
import * as ExpoLinking from "expo-linking";
import { useApolloClient, useReactiveVar } from "@apollo/client";
import { sessionVar } from "@/common/vars";
import { openingLedgerVar } from "@/common/opening-ledger";
import { getServerUrl } from "@/common/vars/server-url";
import {
  clearGuestVisit,
  startGuestVisit,
  updateGuestVisit,
} from "@/common/guest/guest-state";
import { exampleRoutes } from "@/screens/examples/example-routes";
import { guestLinkVisit } from "./guest-link-visit";
import {
  afterNavigatorReady,
  isOAuthCallbackUrl,
  openAppLinkTarget,
  openScreenLink,
  type NoteOpenScreens,
} from "./open-app-link";
import {
  clearPendingAppLink,
  routeIncomingAppLink,
  takePendingAppLink,
} from "./pending-app-link";
import { setLinkNavigation } from "./modal-routes";
import type { AppLinkTarget } from "./resolve-app-link";
import { openLinkInBrowser } from "./open-in-browser";
import { resolveServerLink } from "./server-link";
import {
  browserFallbackUrl,
  isHrefShowing,
  screenLinkPath,
  type ShownRoute,
} from "./rewrite-system-path";
import { hasUnsavedEdits } from "@/common/unsaved-edits-guard";
import { closeOpenOverlays } from "@/common/hooks/use-close-on-link";

/** A link to open: a ledger's, or one straight to a screen. */
type LinkToOpen =
  | {
      target: AppLinkTarget;
      sourceUrl: string;
      isLinkPageShowing?: () => boolean;
      openedNewScreen?: () => boolean;
    }
  | { screen: Href };

type NavigationState = {
  routes: { key?: string; state?: NavigationState }[];
};

/** The key of every screen in the navigation state, however deep. */
function screenKeys(state?: NavigationState): (string | undefined)[] {
  return (state?.routes ?? []).flatMap((route) => [
    route.key,
    ...screenKeys(route.state),
  ]);
}

/**
 * Mount once under Providers. Routes https ledger URLs through the resolver,
 * stashes a pending target while signed out, and replays it after sign-in.
 *
 * Prefer `expo-linking`'s `getLinkingURL` on iOS — Expo Router already uses it
 * for cold start, and React Native's `Linking.getInitialURL` often returns
 * null for Universal Links even when the native linking URL is present.
 */
export function useAppLinkHandler(): void {
  const client = useApolloClient();
  const session = useReactiveVar(sessionVar);
  const handlingRef = useRef(false);
  // The newest link that arrived while another was opening. Last link wins:
  // the earlier one stops at its next checkpoint and this one runs after it,
  // where the second used to be dropped and the user landed on the first
  // link's ledger (w21/298).
  const queuedRef = useRef<LinkToOpen | null>(null);
  const generationRef = useRef(0);
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const shownRef = useRef<ShownRoute>({ pathname: "/", params: {} });
  shownRef.current = {
    pathname: usePathname(),
    params: useGlobalSearchParams(),
  };

  const navigation = useNavigationContainerRef();
  const noteOpenScreens: NoteOpenScreens = () => {
    const before = screenKeys(navigation.current?.getRootState());
    return () => {
      const showing = navigation.current?.getCurrentRoute() as
        { key: string } | undefined;
      return !!showing && !before.includes(showing.key);
    };
  };

  const open = async (link: LinkToOpen) => {
    if (!sessionRef.current) return;
    // Before Expo Router navigates, so the link's page starts out loading. A
    // link held because of unsaved edits has no page until the user agrees.
    openingLedgerVar(
      "target" in link && !hasUnsavedEdits()
        ? link.target.ledgerFullName
        : null,
    );
    if (handlingRef.current) {
      queuedRef.current = link;
      generationRef.current += 1;
      return;
    }
    handlingRef.current = true;
    let next: LinkToOpen | null = link;
    try {
      while (next) {
        queuedRef.current = null;
        const account = sessionRef.current;
        if (!account) break;
        const generation = generationRef.current;
        const isCurrentSession = () => {
          const latest = sessionRef.current;
          return (
            !!latest &&
            latest.userId === account.userId &&
            latest.serverUrl === account.serverUrl &&
            generationRef.current === generation
          );
        };
        if ("screen" in next) {
          await openScreenLink(next.screen, isCurrentSession, noteOpenScreens);
        } else {
          await openAppLinkTarget({
            client,
            ...next,
            isCurrentSession,
            noteOpenScreens,
          });
        }
        next = queuedRef.current;
      }
    } finally {
      handlingRef.current = false;
      openingLedgerVar(null);
    }
  };

  useEffect(() => {
    setLinkNavigation(navigation);
    let cancelled = false;

    /**
     * `opened`: Expo Router opens the link's page itself, in a running app and
     * unless `rewriteSystemPath` held the link because of unsaved edits.
     */
    const handleUrl = async (url: string | null, opened = false) => {
      if (!url || cancelled) return;
      if (isOAuthCallbackUrl(url)) return;

      const link = resolveServerLink(url, getServerUrl());
      // Expo Router is opening the link's page, which a sheet, a dialog or the
      // drawer would cover (w23-routine/457). It stays where it is for a link
      // that only opens the browser, and so do they.
      if (opened && link.kind !== "browser" && !browserFallbackUrl(url)) {
        void closeOpenOverlays();
      }

      // Another server's link goes to the browser; nothing to replay either. A
      // link the app has no screen for was never stashed, and leaves the one
      // waiting for sign-in alone.
      if (link.kind === "browser") {
        if (!browserFallbackUrl(url)) clearPendingAppLink();
        await openLinkInBrowser(link.url).catch(() => undefined);
        return;
      }
      if (link.kind === "ignore") {
        // Expo Router opens a link straight to a screen itself, unless
        // `rewriteSystemPath` held it because of unsaved edits.
        const screen = hasUnsavedEdits() ? screenLinkPath(url) : null;
        if (screen) await open({ screen: screen as Href });
        return;
      }
      const { target, url: candidate } = link;

      if (routeIncomingAppLink(target, candidate, !!sessionRef.current)) {
        await open({
          target,
          sourceUrl: candidate,
          isLinkPageShowing: opened
            ? () => isHrefShowing(target.href, shownRef.current)
            : undefined,
          // Noted before Expo Router navigates, which it does after this event.
          openedNewScreen: opened ? noteOpenScreens() : undefined,
        });
        return;
      }
      // Signed out, a link to a public example opens it as a guest instead of
      // waiting behind the sign-in screen (w21/345).
      const serverUrl = getServerUrl();
      const guest = guestLinkVisit(target, serverUrl);
      if (!guest) return;
      clearPendingAppLink();
      startGuestVisit(serverUrl);
      const { detail, ...visit } = guest;
      updateGuestVisit(visit);
      await afterNavigatorReady();
      if (cancelled || sessionRef.current) {
        // Signed in while waiting: the visit is stale.
        clearGuestVisit();
        return;
      }
      router.replace(exampleRoutes[guest.view]);
      // An entry or account link opens its page over the tab it came from.
      if (detail) router.push(detail as Href);
    };

    void handleUrl(ExpoLinking.getLinkingURL());

    void RnLinking.getInitialURL().then((url) => {
      const linkingUrl = ExpoLinking.getLinkingURL();
      // Avoid double-open when expo-linking already delivered the same URL.
      if (url && url !== linkingUrl) {
        void handleUrl(url);
      }
    });

    const subscription = ExpoLinking.addEventListener("url", ({ url }) => {
      void handleUrl(url, !hasUnsavedEdits());
    });

    return () => {
      cancelled = true;
      subscription.remove();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- open closes over client/session refs
  }, [client]);

  useEffect(() => {
    if (!session) {
      // The next account does not wait for this one's link.
      openingLedgerVar(null);
      return;
    }
    const pending = takePendingAppLink();
    if (!pending) return;
    void open(pending);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, client]);
}
