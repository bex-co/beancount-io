import { useTranslations } from "@/common/hooks/use-translations";

/**
 * How the keyboard leaves the editor beside it (`useEditorKeyboardExit`): read
 * with the editor by a screen reader, and shown and announced once Escape has
 * handed Tab back. Place it in the editor's positioned box.
 */
export function EditorKeyboardHint({
  id,
  shown,
}: {
  id: string;
  shown: boolean;
}) {
  const { t } = useTranslations();
  return (
    <>
      <span id={id} className="sr-only">
        {t("ledgerEditor.leaveEditorHint")}
      </span>
      <div
        role="status"
        className="pointer-events-none absolute inset-x-0 bottom-3 z-20 flex justify-center px-3"
      >
        {shown && (
          <span className="rounded-md border bg-popover px-3 py-1.5 text-base text-popover-foreground shadow-md md:text-xs">
            {t("ledgerEditor.tabLeavesEditor")}
          </span>
        )}
      </div>
    </>
  );
}

export function EditorSaveShortcutHint({ isMac }: { isMac: boolean }) {
  return (
    <span
      aria-hidden="true"
      className="hidden text-xs tracking-widest text-primary-foreground lg:inline pointer-coarse:hidden"
    >
      {isMac ? "⌘S" : "Ctrl+S"}
    </span>
  );
}
