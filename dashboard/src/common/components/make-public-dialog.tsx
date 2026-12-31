import type { ComponentProps } from "react";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/common/components/ui/alert-dialog";
import { Button } from "@/common/components/ui/button";
import { useTranslations } from "@/common/hooks/use-translations";

/**
 * The question before a private ledger becomes public, which exposes every
 * transaction, balance, file and its history. Making a ledger private needs
 * none.
 */
export function MakePublicDialog({
  open,
  onAnswer,
  onCloseAutoFocus,
}: {
  open: boolean;
  onAnswer: (makePublic: boolean) => void;
  /** Gives focus back to the control that asked. */
  onCloseAutoFocus: ComponentProps<
    typeof AlertDialogContent
  >["onCloseAutoFocus"];
}) {
  const { t } = useTranslations();
  return (
    <AlertDialog open={open} onOpenChange={(next) => !next && onAnswer(false)}>
      <AlertDialogContent onCloseAutoFocus={onCloseAutoFocus}>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {t("page.settings.makePublicTitle")}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {t("page.settings.makePublicDescription")}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
          <Button variant="destructive" onClick={() => onAnswer(true)}>
            {t("page.settings.makePublic")}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
