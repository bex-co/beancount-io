import { useEffect, useRef } from "react";
import { useBlocker } from "@tanstack/react-router";
import {
  DiscardDraftDialog,
  type LeaveQuestion,
} from "@/common/components/discard-draft-dialog";
import { MAIN_CONTENT_ID } from "@/common/lib/main-content";
import { isDialogAsking } from "@/common/lib/router/dialog-drafts";
import { isLanguageOnlyTransition } from "@/common/lib/router/language-only-transition";

/**
 * A page holding input it has not saved, run or sent asks before Back, a
 * link or another exit inside the app throws it away, with the question the
 * draft dialogs ask (w5/1166), and lets the browser warn before a reload or a
 * document exit. Pass `dirty` only while the input differs from what the page
 * would show again after a reload, so a page with nothing typed leaves at once
 * (w3-routine/197). The page's own exit after a save passes `ignoreBlocker`. A
 * language change keeps the page and its input, so it does not ask (w4/1088).
 * A dialog in front that holds a draft asks for both (w31-routine/730).
 *
 * Pass `writing` while a write whose refusal the reader must see is in
 * flight: departures are held without asking until it settles, as New
 * Entry's are (w5/1311).
 *
 * Pass `question` where nothing was typed and "Discard what you typed?" would
 * not say what is lost, as while AI reads a file (`AiReadingGuard`).
 */
export function PageDraftGuard({
  dirty,
  writing = false,
  question,
}: {
  dirty: boolean;
  writing?: boolean;
  question?: LeaveQuestion;
}) {
  const lastPageFocus = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const main = document.getElementById(MAIN_CONTENT_ID);
    if (!main) return;
    const remember = (target: EventTarget | null) => {
      if (target instanceof HTMLElement && main.contains(target)) {
        lastPageFocus.current = target;
      }
    };
    remember(document.activeElement);
    const onFocus = (event: FocusEvent) => remember(event.target);
    main.addEventListener("focusin", onFocus);
    return () => main.removeEventListener("focusin", onFocus);
  }, []);

  const blocker = useBlocker({
    shouldBlockFn: ({ current, next }) =>
      dirty && !isDialogAsking() && !isLanguageOnlyTransition(current, next),
    enableBeforeUnload: () => dirty,
    disabled: writing,
    withResolver: true,
  });
  // No resolver: a departure during the write is refused, never asked about.
  useBlocker({
    shouldBlockFn: ({ current, next }) =>
      !isLanguageOnlyTransition(current, next),
    disabled: !writing,
  });
  return (
    <DiscardDraftDialog
      open={blocker.status === "blocked"}
      question={question}
      fallbackFocusTo={() =>
        lastPageFocus.current?.isConnected
          ? lastPageFocus.current
          : document.getElementById(MAIN_CONTENT_ID)
      }
      onKeep={() => blocker.reset?.()}
      onDiscard={() => blocker.proceed?.()}
    />
  );
}
