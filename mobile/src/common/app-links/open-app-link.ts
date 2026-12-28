import type { ApolloClient, ApolloError } from "@apollo/client";
import { router, type Href } from "expo-router";
import { InteractionManager, Linking } from "react-native";
import {
  GetLedgerDocument,
  type GetLedgerQuery,
} from "@/generated-graphql/graphql";
import { withAppMarker } from "@/common/site-url";
import { ledgerVar } from "@/common/vars";
import { closeOpenOverlays } from "@/common/hooks/use-close-on-link";
import { setTransactionFiltersForLedger } from "@/screens/transactions-screen/filters/var";
import {
  confirmDiscardUnsavedEdits,
  hasUnsavedEdits,
  navigateDiscardingUnsavedEdits,
} from "@/common/unsaved-edits-guard";
import type { AppLinkTarget } from "./resolve-app-link";
export { isOAuthCallbackUrl } from "./oauth-callback-url";

export type OpenAppLinkResult =
  | { ok: true }
  | { ok: false; reason: "unreadable" | "unreachable" | "aborted" };

/**
 * Wait until the root navigators (esp. iOS NativeTabs) have finished their
 * cold-start mount. An immediate replace from a Universal Link races the
 * Stack/Tabs initialRoute and loses — landing on Home instead of Reports.
 */
export function afterNavigatorReady(): Promise<void> {
  return new Promise((resolve) => {
    InteractionManager.runAfterInteractions(() => {
      // NativeTabs needs a beat after cold start before replace sticks.
      setTimeout(resolve, 100);
    });
  });
}

/**
 * The link's target under the ledger id the server returned. The owner part of
 * a link is matched case-insensitively, so `Alice/books` opens `alice/books`;
 * kept as typed, the selection matched no ledger the app knows, which read as
 * no write access and no "Current" in Browse ledgers (w21/131).
 */
function canonicalAppLinkTarget(
  target: AppLinkTarget,
  ledgerId: string | null | undefined,
): AppLinkTarget {
  if (!ledgerId || ledgerId === target.ledgerFullName) return target;
  const { href } = target;
  return {
    ...target,
    ledgerFullName: ledgerId,
    href:
      typeof href === "object" && href.params?.ledger === target.ledgerFullName
        ? { ...href, params: { ...href.params, ledger: ledgerId } }
        : href,
  };
}

/**
 * Links just handed to the browser. On Android an `https` link the app claims
 * (`app.json` verifies `/ledger/…`) opens the app again, which handled it,
 * failed the same probe and handed it to the browser again, so a ledger the
 * user cannot read looped without reaching one (w21/980). A URL handed over
 * recently is not probed or handed over a second time.
 */
const HANDED_TO_BROWSER_MS = 15_000;
const handedToBrowser = new Map<string, number>();

const recentlyHandedToBrowser = (url: string): boolean => {
  const at = handedToBrowser.get(url);
  return at !== undefined && Date.now() - at < HANDED_TO_BROWSER_MS;
};

/**
 * Notes the screens open now, before a navigation. The function it returns
 * tells whether the one showing by then is new: Expo Router goes back to a
 * screen already in the stack when it can, with what the user left in it.
 */
export type NoteOpenScreens = () => () => boolean;

/**
 * Navigate once the user has agreed to discard. `dismissTo` goes back to a tab
 * or screen already in the stack, as Expo Router's own navigation does, and
 * `replace` then gives a form linked over itself a fresh start. A page that
 * `dismissTo` opened is fresh, and is not opened again. The user is not asked
 * again: the screens' guards let both through.
 */
async function replaceDiscardingEdits(
  href: Href,
  isCurrentSession: () => boolean,
  noteOpenScreens?: NoteOpenScreens,
): Promise<OpenAppLinkResult> {
  let aborted = false;
  await navigateDiscardingUnsavedEdits(async () => {
    const openedNewScreen = noteOpenScreens?.();
    router.dismissTo(href);
    await afterNavigatorReady();
    if (!isCurrentSession()) {
      aborted = true;
      return;
    }
    if (openedNewScreen?.()) return;
    router.replace(href);
    await afterNavigatorReady();
  });
  return aborted ? { ok: false, reason: "aborted" } : { ok: true };
}

/**
 * Open a link straight to a screen that `rewriteSystemPath` held because of
 * unsaved edits. Cancel keeps the screen and its draft.
 */
export async function openScreenLink(
  href: Href,
  isCurrentSession: () => boolean,
  noteOpenScreens?: NoteOpenScreens,
): Promise<OpenAppLinkResult> {
  if (!(await confirmDiscardUnsavedEdits()) || !isCurrentSession()) {
    return { ok: false, reason: "aborted" };
  }
  void closeOpenOverlays();
  return replaceDiscardingEdits(href, isCurrentSession, noteOpenScreens);
}

/**
 * Select the target ledger via the same readability probe as ledger discovery,
 * then navigate. On failure leave the current selection intact and open the
 * original URL in the browser. A `push` whose check got no answer stays put
 * instead, for its caller to say so: that says nothing about the ledger, and
 * the browser would be as offline. So does an incoming link the user has moved
 * on from: that check can take minutes, and the browser came up over whatever
 * they were doing by then (w23-routine/559).
 */
export async function openAppLinkTarget(args: {
  client: ApolloClient<object>;
  target: AppLinkTarget;
  sourceUrl: string;
  /**
   * Whether to go on, asked after every wait. False once the session or the
   * link is no longer the current one, or, for a link tapped inside the app,
   * once the user has moved on. Nothing opens and no ledger is selected then.
   */
  isCurrentSession: () => boolean;
  /**
   * `push` for a link tapped inside the app, so Back returns to where it was;
   * the ledger's own home is then the screen already showing. Incoming links
   * replace.
   */
  navigation?: "replace" | "push";
  /**
   * Whether the link's page is still the one showing. Given only for a link
   * Expo Router has itself opened in a running app; without it the link is
   * navigated to here, as at a cold start, where Expo Router's own navigation
   * can lose to the tabs' first route.
   */
  isLinkPageShowing?: () => boolean;
  /** Whether that page is a new screen (`NoteOpenScreens`). */
  openedNewScreen?: () => boolean;
  noteOpenScreens?: NoteOpenScreens;
}): Promise<OpenAppLinkResult> {
  const { client, sourceUrl, isCurrentSession, isLinkPageShowing } = args;
  let target = args.target;
  const incoming = args.navigation !== "push";
  // An incoming link that found a screen with unsaved edits was left by
  // `rewriteSystemPath` for this function to navigate.
  let discarding = incoming && !isLinkPageShowing && hasUnsavedEdits();
  // The link's page opened before the ledger check below. Whoever has since gone
  // to another screen, or typed in the form the link opened, stays there: the
  // late replace took them back to the link's page (w23-routine/456).
  const hasMovedOn = () =>
    !!isLinkPageShowing && (!isLinkPageShowing() || hasUnsavedEdits());
  if (recentlyHandedToBrowser(sourceUrl)) {
    return { ok: false, reason: "unreadable" };
  }
  try {
    const { data } = await client.query<GetLedgerQuery>({
      query: GetLedgerDocument,
      variables: { ledgerId: target.ledgerFullName },
      fetchPolicy: "network-only",
    });
    target = canonicalAppLinkTarget(target, data?.getLedger?.id);
  } catch (error) {
    if (!isCurrentSession()) return { ok: false, reason: "aborted" };
    if ((error as ApolloError).networkError && (!incoming || hasMovedOn())) {
      return { ok: false, reason: "unreachable" };
    }
    if (handedToBrowser.size > 50) handedToBrowser.clear();
    // The marked URL is the one Android hands back, so both are remembered.
    const browserUrl = withAppMarker(sourceUrl);
    handedToBrowser.set(sourceUrl, Date.now());
    handedToBrowser.set(browserUrl, Date.now());
    await Linking.openURL(browserUrl);
    return { ok: false, reason: "unreadable" };
  }

  if (!isCurrentSession()) {
    return { ok: false, reason: "aborted" };
  }

  // Ask before a link throws away unsaved edits. Switching ledgers remounts
  // the file editor clean before any navigation could ask about its draft
  // (w21/090), and an incoming link replaces the screen showing, whichever
  // ledger it names, by a navigation that skips the screen's own guard
  // (w23-routine/446). Cancel keeps the screen, its draft and the ledger. A
  // link tapped inside the app to the same ledger pushes over the screen, and
  // one the user has moved on from replaces nothing.
  if (ledgerVar() !== target.ledgerFullName || (incoming && !hasMovedOn())) {
    discarding ||= incoming && hasUnsavedEdits();
    if (!(await confirmDiscardUnsavedEdits())) {
      return { ok: false, reason: "aborted" };
    }
  }
  if (!isCurrentSession()) {
    return { ok: false, reason: "aborted" };
  }

  // What was up when the link's page opened has closed already
  // (`useAppLinkHandler`). A dialog opened since then stays, unless the ledger
  // it was opened on is about to change under it.
  if (!isLinkPageShowing || ledgerVar() !== target.ledgerFullName) {
    void closeOpenOverlays();
  }
  ledgerVar(target.ledgerFullName);
  // A journal link replaces the filter left in the app with its own (w21/344).
  if (target.filters) {
    setTransactionFiltersForLedger(target.ledgerFullName, target.filters);
  }
  if (args.navigation === "push") {
    if (target.href !== "/") router.push(target.href as Href);
    return { ok: true };
  }
  if (discarding) {
    // The user chose the link over the edits, wherever they were made.
    return replaceDiscardingEdits(
      target.href,
      isCurrentSession,
      args.noteOpenScreens,
    );
  }
  await afterNavigatorReady();
  if (!isCurrentSession()) {
    return { ok: false, reason: "aborted" };
  }

  if (hasMovedOn()) return { ok: true };

  // Expo Router opened the page, and the page reads the ledger selected above.
  // Navigating to it again slid it in a second time (w23-routine/463). Only its
  // `ledger` param can still be wrong: it is as the link spelled it
  // (`canonicalAppLinkTarget`).
  if (args.openedNewScreen?.()) {
    if (target.href !== args.target.href) {
      router.setParams({ ledger: target.ledgerFullName });
    }
    return { ok: true };
  }

  // Otherwise the page is not open yet, or is a screen the user already had
  // open, which starts fresh. Replace, never push: a second copy of the page
  // took a second Back.
  router.replace(target.href as Href);
  return { ok: true };
}
