import { useRef, type RefObject } from "react";
import { restoreFocusOnDialogClose } from "@/common/lib/focus/restore-focus-on-dialog-close";

export function useCredentialRemovalFocus(
  trigger: RefObject<HTMLButtonElement | null>,
  newButton?: RefObject<HTMLButtonElement | null>,
) {
  const neighbors = useRef<HTMLButtonElement[]>([]);
  const removed = useRef(false);

  return {
    rememberNeighbors() {
      removed.current = false;
      neighbors.current = [];
      const opener = trigger.current;
      if (!opener || !newButton) return;
      const list = opener.closest("[data-credential-list]");
      if (!list) return;

      // Capture these while the opener is still in the list. A confirmed
      // mutation can remove the opener before the dialog fully closes.
      const controls = Array.from(
        list.querySelectorAll<HTMLButtonElement>("[data-credential-action]"),
      );
      const index = controls.indexOf(opener);
      if (index === -1) return;
      neighbors.current = [
        ...controls.slice(index + 1),
        ...controls.slice(0, index).reverse(),
      ];
    },
    markRemoved() {
      removed.current = true;
    },
    restore(event: Event) {
      if (!newButton) return;
      event.preventDefault();
      if (document.activeElement !== document.body) return;

      const opener = trigger.current;
      const target =
        removed.current || !opener?.isConnected
          ? neighbors.current.find(
              (button) => button.isConnected && !button.disabled,
            )
          : opener;
      restoreFocusOnDialogClose(event, target, newButton.current);
    },
  };
}
