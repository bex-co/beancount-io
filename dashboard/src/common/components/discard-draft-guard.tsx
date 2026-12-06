import { useCallback, useEffect, useRef, useState } from "react";
import { DiscardDraftDialog } from "@/common/components/discard-draft-dialog";
import { DraftNavigationGuard } from "@/common/components/draft-navigation-guard";
import { DraftSessionNotice } from "@/common/components/draft-session-notice";

/**
 * Leaving a dialog that holds a typed draft asks first; an untouched one
 * leaves at once. `requestLeave` takes the leave action from Close, Escape,
 * an outside click or a Cancel button; render `confirmation` inside the
 * dialog it guards. Pass `navigation` while a dialog is open to guard browser
 * exits too. Keep editing returns focus to the specified field or to the
 * control that had focus when leaving was requested.
 * Entry Context asks the same way (w3-routine/565); New Entry and Add Budget closed
 * on one stray click (w2/123).
 */
export function useDiscardDraftGuard(
  dirty: boolean,
  navigation?: { writing: boolean },
) {
  const writing = navigation?.writing;
  const [pending, setPending] = useState<{
    leave: () => void;
    stay?: () => void;
    returnFocusTo?: HTMLElement | null;
  } | null>(null);
  const cancelNavigation = useRef<(() => void) | null>(null);
  useEffect(() => () => cancelNavigation.current?.(), []);

  const requestLeave = (
    leave: () => void,
    returnFocusTo?: HTMLElement | null,
  ) => {
    if (writing || cancelNavigation.current) return;
    if (!dirty) {
      leave();
      return;
    }
    setPending({ leave, returnFocusTo });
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
      {dirty && <DraftSessionNotice />}
      {writing !== undefined && (dirty || writing) && (
        <DraftNavigationGuard writing={writing} confirm={confirmNavigation} />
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

  return { requestLeave, confirmation };
}
