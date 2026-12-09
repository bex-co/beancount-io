import { useRef } from "react";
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
import { restoreFocusOnDialogClose } from "@/common/lib/focus/restore-focus-on-dialog-close";

/**
 * The "Discard what you typed?" question. Keep editing, Escape and an outside
 * click restore the specified focus target or the opener. A fallback can
 * resume editing when the opener unmounts. Discard leaves focus to the departure.
 */
export function DiscardDraftDialog({
  open,
  returnFocusTo,
  fallbackFocusTo,
  onKeep,
  onDiscard,
}: {
  open: boolean;
  returnFocusTo?: HTMLElement | null;
  fallbackFocusTo?: () => HTMLElement | null;
  onKeep: () => void;
  onDiscard: () => void;
}) {
  const { t } = useTranslations();
  // Where focus was when leaving was asked for, for Keep editing to return to.
  const origin = useRef<HTMLElement | null>(null);
  const keeping = useRef(false);
  const keep = () => {
    keeping.current = true;
    onKeep();
  };
  return (
    <Dialog open={open} onOpenChange={(next) => !next && keep()}>
      <DialogContent
        className="sm:max-w-md"
        onOpenAutoFocus={() => {
          const active = document.activeElement;
          origin.current =
            returnFocusTo ??
            (active instanceof HTMLElement && active !== document.body
              ? active
              : null);
        }}
        onCloseAutoFocus={(event) => {
          if (!keeping.current) return;
          keeping.current = false;
          restoreFocusOnDialogClose(event, origin.current, fallbackFocusTo?.());
        }}
      >
        <DialogHeader>
          <DialogTitle>{t("common.discardDraftTitle")}</DialogTitle>
          <DialogDescription>
            {t("common.discardDraftDescription")}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter className="flex-col gap-2 sm:flex-row">
          <Button variant="outline" onClick={keep}>
            {t("common.keepEditing")}
          </Button>
          <Button variant="destructive" onClick={onDiscard}>
            {t("common.discardDraft")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
