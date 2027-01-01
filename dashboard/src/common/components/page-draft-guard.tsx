import { useEffect, useRef } from "react";
import { useBlocker } from "@tanstack/react-router";
import {
  DiscardDraftDialog,
  type LeaveQuestion,
} from "@/common/components/discard-draft-dialog";
import { MAIN_CONTENT_ID } from "@/common/lib/main-content";
import { isDialogAsking } from "@/common/lib/router/dialog-drafts";
import { isLanguageOnlyTransition } from "@/common/lib/router/language-only-transition";
import { openLeaveQuestion } from "@/common/lib/router/leave-question";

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
 *
 * Pass `onStepAnswer` while a step inside the page that loses the same, as Back
 * in Smart Import, waits for the question: it is called once, with whether to
 * take the step (w31-routine/746).
 *
 * Keep editing returns the focus to where it was. Pass `editor` for a page whose
 * editor should take it when it was nowhere.
 */
export function PageDraftGuard({
  dirty,
  writing = false,
  question,
  onStepAnswer,
  editor,
}: {
  dirty: boolean;
  writing?: boolean;
  question?: LeaveQuestion;
  onStepAnswer?: (taken: boolean) => void;
  editor?: () => HTMLElement | null | undefined;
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
  const asking = blocker.status === "blocked" || onStepAnswer !== undefined;
  // Work under way on the page waits for the answer (`useStaysOnPage`).
  const answer = useRef<(leaves: boolean) => void>(undefined);
  useEffect(() => {
    if (asking) answer.current = openLeaveQuestion();
  }, [asking]);
  const settle = (leaves: boolean) => {
    answer.current?.(leaves);
    onStepAnswer?.(leaves);
    if (leaves) blocker.proceed?.();
    else blocker.reset?.();
  };

  return (
    <DiscardDraftDialog
      open={asking}
      question={question}
      fallbackFocusTo={() =>
        // AI Fill's button is off while it runs, and takes no focus then.
        lastPageFocus.current?.isConnected &&
        !lastPageFocus.current.matches(":disabled")
          ? lastPageFocus.current
          : (editor?.() ?? document.getElementById(MAIN_CONTENT_ID))
      }
      onKeep={() => settle(false)}
      onDiscard={() => settle(true)}
    />
  );
}
