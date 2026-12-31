import { useSyncExternalStore } from "react";

const drafts = new Set<symbol>();
const listeners = new Set<() => void>();
let signInRequired = false;
let userId: string | undefined;
let signedOutUserId: string | undefined;

function notify() {
  listeners.forEach((listener) => listener());
}

function setSignInRequired(next: boolean) {
  if (signInRequired === next) return;
  signInRequired = next;
  notify();
}

/** Track dirty, mounted drafts in this document without storing their contents. */
export function registerProtectedDraft() {
  const draft = Symbol();
  drafts.add(draft);
  return () => {
    drafts.delete(draft);
    if (drafts.size) return;
    signInRequired = false;
    signedOutUserId = undefined;
    notify();
  };
}

/** Remembers who is signed in: a Refresh clears the cached user first. */
export function rememberSignedInUser(id: string) {
  userId = id;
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
