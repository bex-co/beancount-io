import { useRef, useState } from "react";
import { Alert, AlertDescription } from "@/common/components/ui/alert";
import { Button } from "@/common/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/common/components/ui/dialog";
import { usePendingAction } from "@/common/hooks/use-pending-action";
import { useTranslations } from "@/common/hooks/use-translations";
import { MessageWithSlots } from "@/common/components/message-with-slots";

export function RemoveCollaboratorDialog({
  name,
  onConfirm,
  onClose,
  onRestoreFocus,
}: {
  name: string;
  onConfirm: () => Promise<string | null>;
  onClose: () => void;
  onRestoreFocus: (event: Event, removed: boolean) => void;
}) {
  const { t } = useTranslations();
  const { run, pending } = usePendingAction();
  const [failure, setFailure] = useState<string | null>(null);
  const removed = useRef(false);

  const confirm = () => {
    void run(async () => {
      setFailure(null);
      const reason = await onConfirm();
      if (reason !== null) {
        setFailure(reason);
        return false;
      }
      removed.current = true;
      onClose();
      return true;
    });
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !pending) onClose();
      }}
    >
      <DialogContent
        className="sm:max-w-md"
        busy={pending}
        onCloseAutoFocus={(event) => onRestoreFocus(event, removed.current)}
      >
        <DialogHeader>
          <DialogTitle>{t("collaboration.removeCollaborator")}</DialogTitle>
          <DialogDescription>
            <MessageWithSlots
              message={t("collaboration.removeCollaboratorConfirmation", {
                name: "{name}",
              })}
              slots={{
                "{name}": (
                  <strong>
                    <bdi>{name}</bdi>
                  </strong>
                ),
              }}
            />
          </DialogDescription>
        </DialogHeader>
        {failure && (
          <Alert variant="destructive">
            <AlertDescription>{failure}</AlertDescription>
          </Alert>
        )}
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            disabled={pending}
          >
            {t("common.cancel")}
          </Button>
          <Button
            type="button"
            variant="destructive"
            onClick={confirm}
            loading={pending}
          >
            {t("collaboration.removeCollaborator")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
