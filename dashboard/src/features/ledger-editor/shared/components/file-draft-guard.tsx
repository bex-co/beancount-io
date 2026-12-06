import { useEffect, useRef } from "react";
import { Link, useBlocker, useRouter } from "@tanstack/react-router";
import { ChevronRight, FileText } from "lucide-react";
import { Button } from "@/common/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/common/components/ui/dialog";
import { useTranslations } from "@/common/hooks/use-translations";
import { filesWorkspaceLedger } from "@/common/lib/router/files-workspace-path";
import { decodeLedgerId } from "@/common/lib/utils/encode";
import {
  discardFileDrafts,
  unsavedFiles,
  useUnsavedFiles,
} from "../hooks/use-file-drafts";
import { getFilename } from "../lib/utils";

/** Whether a navigation stays on this page, or in this ledger's Files. */
function staysInWorkspace(current: string, next: string): boolean {
  if (current === next) return true;
  const ledger = filesWorkspaceLedger(next)?.toLowerCase();
  return (
    ledger !== undefined &&
    ledger === filesWorkspaceLedger(current)?.toLowerCase()
  );
}

/**
 * Asks before the Files workspace is left with unsaved edits, and before the
 * tab closes. Moving between the ledger's files never asks: their drafts stay
 * (`useFileDraft`). Leaving drops them, so the question names each file and
 * links to it, where Save is.
 */
export function FileDraftGuard({ ledgerId }: { ledgerId: string }) {
  const { t } = useTranslations();
  const unsaved = useUnsavedFiles(ledgerId);
  const { ledgerOwner, ledgerName } = decodeLedgerId(ledgerId);

  // Leave Without Saving drops the drafts once the reader has left and this
  // ledger's workspace is gone, not before: the open editor never flashes back
  // to the saved text. Another page's own question can still keep the reader
  // here after this one agreed, so the leave counts only when the router
  // really sets off for where it was going; any other move forgets it, and
  // the next leave asks again.
  const router = useRouter();
  const leavingTo = useRef<string | null>(null);
  const left = useRef(false);
  useEffect(
    () =>
      router.subscribe("onBeforeNavigate", ({ toLocation }) => {
        if (leavingTo.current === null) return;
        left.current = toLocation.pathname === leavingTo.current;
        leavingTo.current = null;
      }),
    [router],
  );
  useEffect(
    () => () => {
      if (!left.current) return;
      left.current = false;
      discardFileDrafts(ledgerId);
    },
    [ledgerId],
  );

  const blocker = useBlocker({
    shouldBlockFn: ({ current, next }) =>
      !left.current &&
      !staysInWorkspace(current.pathname, next.pathname) &&
      unsavedFiles(ledgerId).length > 0,
    enableBeforeUnload: () => unsavedFiles(ledgerId).length > 0,
    withResolver: true,
  });
  const blocked = blocker.status === "blocked";

  // A save already under way can land while the question is open; nothing is
  // left to lose, so the reader goes where they were going.
  const { proceed } = blocker;
  const leaving = useRef(false);
  useEffect(() => {
    if (!blocked || unsaved.length > 0) return;
    leaving.current = true;
    proceed?.();
  }, [blocked, unsaved.length, proceed]);

  // Leaving, or opening one of the files, hands focus to where that lands.
  // Stay, Escape and an outside click resume editing (w4/964): the editor, or
  // whatever asked to leave when no editor is open.
  const opener = useRef<HTMLElement | null>(null);

  return (
    <Dialog
      open={blocked && unsaved.length > 0}
      onOpenChange={(open) => !open && blocker.reset?.()}
    >
      <DialogContent
        className="sm:max-w-md"
        onOpenAutoFocus={() => {
          leaving.current = false;
          const active = document.activeElement;
          opener.current = active instanceof HTMLElement ? active : null;
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (leaving.current) return;
          const editor = document.querySelector<HTMLElement>(
            '[data-slot="editor-frame"]:not([data-read-only]) :is(textarea, .native-edit-context)',
          );
          (editor ?? opener.current)?.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle>{t("ledgerEditor.unsavedChanges")}</DialogTitle>
          <DialogDescription>
            {unsaved.length === 1
              ? t("ledgerEditor.unsavedChangesInFile", {
                  filename: getFilename(unsaved[0]!),
                })
              : t("ledgerEditor.unsavedChangesInFiles", {
                  count: unsaved.length,
                })}
          </DialogDescription>
        </DialogHeader>
        <ul className="max-h-48 divide-y overflow-y-auto rounded-md border">
          {unsaved.map((path) => (
            <li key={path}>
              <Link
                to="/ledger/$ledgerOwner/$ledgerName/files/blob/$branch/$"
                params={{
                  ledgerOwner,
                  ledgerName,
                  branch: "main",
                  _splat: path,
                }}
                search={{ editMode: true }}
                onClick={() => {
                  leaving.current = true;
                  blocker.reset?.();
                }}
                className="flex min-h-10 items-center gap-2 px-3 py-2 text-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset pointer-coarse:min-h-11"
              >
                <FileText
                  aria-hidden="true"
                  className="size-4 shrink-0 text-muted-foreground"
                />
                <span dir="auto" className="min-w-0 flex-1 wrap-anywhere">
                  {path}
                </span>
                <ChevronRight
                  aria-hidden="true"
                  className="size-4 shrink-0 text-muted-foreground rtl:rotate-180"
                />
              </Link>
            </li>
          ))}
        </ul>
        {/* Keeping the drafts is the safe, likely choice and leads; losing
            them stays one deliberate, quieter step away. */}
        <DialogFooter className="flex-col gap-2 sm:flex-row">
          <Button
            variant="default"
            onClick={() => blocker.reset?.()}
            className="w-full sm:w-auto"
          >
            {t("ledgerEditor.stay")}
          </Button>
          <Button
            variant="outline"
            onClick={() => {
              leaving.current = true;
              leavingTo.current = blocker.next?.pathname ?? null;
              blocker.proceed?.();
            }}
            className="w-full border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive sm:w-auto"
          >
            {t("ledgerEditor.leaveWithoutSaving")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
