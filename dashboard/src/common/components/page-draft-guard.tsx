import { useBlocker } from "@tanstack/react-router";
import { DiscardDraftDialog } from "@/common/components/discard-draft-dialog";
import { isLanguageOnlyTransition } from "@/common/lib/router/language-only-transition";

/**
 * A page holding input it has not saved, run or sent asks before Back, a
 * link or another exit inside the app throws it away, with the question the
 * draft dialogs ask (w5/1166), and lets the browser warn before a reload or a
 * document exit. Pass `dirty` only while the input differs from what the page
 * would show again after a reload, so a page with nothing typed leaves at once
 * (w3-routine/197). The page's own exit after a save passes `ignoreBlocker`. A
 * language change keeps the page and its input, so it does not ask (w4/1088).
 */
export function PageDraftGuard({ dirty }: { dirty: boolean }) {
  const blocker = useBlocker({
    shouldBlockFn: ({ current, next }) =>
      dirty && !isLanguageOnlyTransition(current, next),
    enableBeforeUnload: () => dirty,
    withResolver: true,
  });
  return (
    <DiscardDraftDialog
      open={blocker.status === "blocked"}
      onKeep={() => blocker.reset?.()}
      onDiscard={() => blocker.proceed?.()}
    />
  );
}
