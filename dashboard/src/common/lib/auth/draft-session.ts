import { useSyncExternalStore } from "react";
import type { RouterContext } from "@/common/types/router-context";

type GoesTo = (pathname: string) => boolean;

/** The drafts on this page, each with the pages that hold it. */
const drafts = new Map<symbol, GoesTo>();
const listeners = new Set<() => void>();
let signInRequired = false;
let userId: string | undefined;
let signedOutUserId: string | undefined;
type ShownUser = Pick<
  RouterContext,
  "userProfile" | "authStatus" | "authErrorKey"
>;
let shownUser: ShownUser = {};

function notify() {
  listeners.forEach((listener) => listener());
}

function setSignInRequired(next: boolean) {
  if (signInRequired === next) return;
  signInRequired = next;
  notify();
}

/** The browser and the router do not encode the same characters of a path. */
function decoded(pathname: string) {
  try {
    return decodeURIComponent(pathname);
  } catch {
    return pathname;
  }
}

function toPageThatIsOpen(): GoesTo {
  const page = decoded(window.location.pathname);
  return (pathname) => decoded(pathname) === page;
}

/**
 * Track dirty, mounted drafts in this document without storing their contents.
 * The request to sign in again ends when its user is back, or when no draft is
 * left. A draft stays on the page where it began. One that goes along to other
 * pages (`goesTo`) leaves the one and is on the other in the same commit, so
 * what is left is counted after it.
 */
export function registerProtectedDraft(goesTo: GoesTo = toPageThatIsOpen()) {
  const draft = Symbol();
  drafts.set(draft, goesTo);
  return () => {
    drafts.delete(draft);
    queueMicrotask(() => {
      if (drafts.size) return;
      signInRequired = false;
      signedOutUserId = undefined;
      notify();
    });
  };
}

/**
 * Whether a draft on this page is still there on the page at `pathname`: the
 * same page, chosen again, or in Files the next file or folder. That page is
 * shown whatever cannot be read (`rethrowEntityRouteError`, `__root.tsx`).
 */
export function draftGoesTo(pathname: string): boolean {
  return [...drafts.values()].some((goesTo) => goesTo(pathname));
}

/** Remembers who is signed in: a Refresh clears the cached user first. */
export function rememberSignedInUser(id: string) {
  userId = id;
}

/**
 * Remembers whose page is on screen. The router has emptied that page's
 * context by the time the next `beforeLoad` runs.
 */
export function rememberShownUser(user: ShownUser) {
  shownUser = user;
}

export function getShownUser(): ShownUser {
  return shownUser;
}

/**
 * Whose session ended under the drafts on this page. When somebody else signs
 * in, the page and its drafts go (`leavePage` in `signed-in-user.ts`).
 */
export function getSignedOutUserId() {
  return signedOutUserId;
}

export function notifySignedOutDraft(): boolean {
  if (!drafts.size) return false;
  signedOutUserId ??= userId;
  setSignInRequired(true);
  return true;
}

export function getDraftSignInRequired(): boolean {
  return signInRequired;
}

export function clearDraftSignInRequirement() {
  setSignInRequired(false);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useDraftSignInRequired() {
  return useSyncExternalStore(subscribe, getDraftSignInRequired, () => false);
}

/**
 * Whether there is a draft on this page, for as long as that `matters`. While
 * it does not, a draft that begins or ends renders nothing.
 */
export function useHasProtectedDraft(matters: boolean) {
  return useSyncExternalStore(
    subscribe,
    () => matters && drafts.size > 0,
    () => false,
  );
}
