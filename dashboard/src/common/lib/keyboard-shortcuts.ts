import { matchesShortcutLetter } from "./keyboard/matches-shortcut-letter";

export function usesCommandKey(): boolean {
  return (
    typeof navigator !== "undefined" &&
    /Mac|iPhone|iPad|iPod/.test(navigator.platform)
  );
}

export function isPlatformShortcut(
  event: KeyboardEvent,
  letter: string,
): boolean {
  if (
    event.defaultPrevented ||
    event.altKey ||
    event.shiftKey ||
    !matchesShortcutLetter(event, letter)
  ) {
    return false;
  }

  return usesCommandKey()
    ? event.metaKey && !event.ctrlKey
    : event.ctrlKey && !event.metaKey;
}

export function shortcutOverlay(target: EventTarget | null): Element | null {
  return target instanceof Element
    ? target.closest(
        'dialog[open], [role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [data-radix-popper-content-wrapper]',
      )
    : null;
}
