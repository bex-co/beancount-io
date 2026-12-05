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

/**
 * The "Discard what you typed?" question. Keep editing, Escape and an outside
 * click return focus to `returnFocusTo`, else to whatever had focus when the
 * question opened; Discard leaves focus to the departure.
 */
export function DiscardDraftDialog({
  open,
  returnFocusTo,
  onKeep,
  onDiscard,
}: {
  open: boolean;
  returnFocusTo?: HTMLElement | null;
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
            returnFocusTo ?? (active instanceof HTMLElement ? active : null);
        }}
        onCloseAutoFocus={(event) => {
          if (!keeping.current) return;
          keeping.current = false;
          if (origin.current?.isConnected) {
            event.preventDefault();
            origin.current.focus();
          }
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
