import { useEffect, useRef } from "react";
import * as WebBrowser from "expo-web-browser";

// Every overlay showing, the newest last.
const open: (() => void)[] = [];

const listeners = new Set<() => void>();
const tellListeners = () => {
  for (const listener of [...listeners]) listener();
};

/**
 * Run `listener` whenever an overlay opens or a link is followed: the user has
 * turned to something else, and the screen under an overlay hears no "blur".
 * Returns the function that stops it.
 */
export function onOverlayOrLink(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Close an overlay when the app follows a link. A native `Modal` and the ledger
 * drawer are drawn over every screen for as long as the screen that opened them
 * stays mounted, and a tab or a screen in the stack stays mounted under the
 * link's page. The page then opened underneath, and New Ledger File, left up,
 * created its file in the ledger the link had switched to (w23-routine/457).
 */
export function useCloseOnLink(visible: boolean, onClose: () => void): void {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    if (!visible) return undefined;
    const close = () => onCloseRef.current();
    open.push(close);
    tellListeners();
    return () => {
      open.splice(open.indexOf(close), 1);
    };
  }, [visible]);
}

/** Close the in-app browser and every overlay. Called as a link is followed. */
export async function closeOpenOverlays(): Promise<void> {
  tellListeners();
  // The browser first, and only then the sheet it was opened from: iOS answers
  // a `Modal` that closes under it by dismissing the browser alone, and the
  // Modal's empty view stayed over the app and took every tap.
  try {
    await WebBrowser.dismissBrowser();
  } catch {
    // None was open.
  }
  for (const close of [...open].reverse()) close();
}
