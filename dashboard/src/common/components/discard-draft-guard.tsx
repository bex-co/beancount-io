import { useCallback, useEffect, useRef, useState } from "react";
import { DiscardDraftDialog } from "@/common/components/discard-draft-dialog";
import { DraftNavigationGuard } from "@/common/components/draft-navigation-guard";
import { DraftSessionNotice } from "@/common/components/draft-session-notice";

interface DiscardDraftGuardOptions {
  /** The draft is being saved: every exit waits for it, without a question. */
  writing?: boolean;
  /**
   * Closes a dialog that its page or shell keeps open while the address
   * changes. Leave it out when the address opens the dialog.
   */
  onLeft?: () => void;
  /**
   * For a draft that is part of the page and not in a dialog: the page's own
   * `PageDraftGuard` asks before Back, a link or a reload.
   */
  pageAsks?: boolean;
  /**
   * The caller renders `DraftSessionNotice` itself, as in a form so long that
   * one in `confirmation` could be out of view.
   */
  ownNotice?: boolean;
}

/**
 * Leaving a dialog that holds a typed draft asks first; an untouched one
 * leaves at once. `requestLeave` takes the leave action from Close, Escape,
 * an outside click or a Cancel button; render `confirmation` inside the
 * dialog it guards, which also asks before Back, a link or a reload
 * (w31-routine/730). Keep editing returns focus to the specified field or to
 * the control that had focus when leaving was requested. When a save itself
 * goes to another page, call `release` first: nothing is held from then on.
 * Entry Context asks the same way (w3-routine/565); New Entry and Add Budget closed
 * on one stray click (w2/123).
 */
export function useDiscardDraftGuard(
  dirty: boolean,
  {
    writing = false,
    onLeft,
    pageAsks = false,
    ownNotice = false,
  }: DiscardDraftGuardOptions = {},
) {
  const [pending, setPending] = useState<{
    leave: () => void;
    stay?: () => void;
    returnFocusTo?: HTMLElement | null;
  } | null>(null);
  const cancelNavigation = useRef<(() => void) | null>(null);
  useEffect(() => () => cancelNavigation.current?.(), []);
  const releasedRef = useRef(false);
  const release = () => {
    releasedRef.current = true;
  };

  const requestLeave = (
    leave: () => void,
    returnFocusTo?: HTMLElement | null,
  ) => {
    if (writing || cancelNavigation.current) return;
    if (!dirty) {
      leave();
      return;
    }
    setPending({
      leave: () => {
        // The dialog is on screen, and its draft with it, until it has faded.
        release();
        leave();
      },
      returnFocusTo,
    });
  };

  const confirmNavigation = useCallback(() => {
    // Keep the first pending destination until the reader answers.
    if (cancelNavigation.current) return true;
    return new Promise<boolean>((resolve) => {
      const answer = (blocked: boolean) => {
        cancelNavigation.current = null;
        resolve(blocked);
      };
      const stay = () => answer(true);
      cancelNavigation.current = stay;
      setPending({ leave: () => answer(false), stay });
    });
  }, []);

  const keep = () => {
    pending?.stay?.();
    setPending(null);
  };

  const confirmation = (
    <>
      {dirty && !ownNotice && <DraftSessionNotice />}
      {!pageAsks && (
        <DraftNavigationGuard
          dirty={dirty}
          writing={writing}
          releasedRef={releasedRef}
          confirm={confirmNavigation}
          onLeft={onLeft}
        />
      )}
      <DiscardDraftDialog
        open={pending !== null}
        returnFocusTo={pending?.returnFocusTo}
        onKeep={keep}
        onDiscard={() => {
          const leave = pending?.leave;
          setPending(null);
          leave?.();
        }}
      />
    </>
  );

  return { requestLeave, release, confirmation };
}
