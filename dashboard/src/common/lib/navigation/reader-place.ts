import {
  useElementScrollRestoration,
  useRouterState,
} from "@tanstack/react-router";
import { useEffectEvent, useLayoutEffect } from "react";
import { getScrollRestorationKey } from "./list-scroll-restoration";

/**
 * The router scrolls a page back to where it was left once, when it draws it.
 * A list that still waits for its rows is too short for that, so Back ended
 * far from the rows the reader had left (w31-routine/748). `--reader-place` is
 * how far down the page was left, 0 on a first visit: the list's loading view
 * is that much taller (`JournalLoadingState`).
 *
 * A route with such a list renders it before its page. On the server it does
 * nothing: the router would add a script that scrolls.
 */
export const ReaderPlace =
  typeof window === "undefined" ? () => null : NotePlace;

function NotePlace() {
  const place = useElementScrollRestoration({
    id: "ledger-content",
    getKey: getScrollRestorationKey,
  });
  const entry = useRouterState({
    select: ({ location }) => getScrollRestorationKey(location),
  });
  // Once for each entry, before the router notes where the pane is now.
  const note = useEffectEvent(() =>
    document.documentElement.style.setProperty(
      "--reader-place",
      `${place?.scrollY ?? 0}px`,
    ),
  );
  useLayoutEffect(() => note(), [entry]);
  return null;
}
