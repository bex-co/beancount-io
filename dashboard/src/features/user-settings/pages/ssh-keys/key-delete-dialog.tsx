import { useRef, useState, type RefObject } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/common/components/ui/dialog";
import { Alert, AlertDescription } from "@/common/components/ui/alert";
import { Button } from "@/common/components/ui/button";
import { Trash2 } from "lucide-react";
import type { Reference } from "@apollo/client";
import { useMutation } from "@apollo/client/react";
import {
  DeletePublicKeyDocument,
  ListPublicKeysDocument,
} from "@/graphql/definitions";
import type { PublicKey } from "@/graphql/definitions";
import { useTranslations } from "@/common/hooks/use-translations";
import { useErrorMessage } from "@/common/lib/errors/error-message";
import { usePendingAction } from "@/common/hooks/use-pending-action";
import { toast } from "sonner";
import { useCredentialRemovalFocus } from "../use-credential-removal-focus";

interface KeyDeleteDialogProps {
  keyData: PublicKey;
  children?: React.ReactNode;
  showFingerprint?: boolean;
  newButton?: RefObject<HTMLButtonElement | null>;
}

/**
 * Dialog component for confirming key deletion
 */
export function KeyDeleteDialog({
  keyData,
  children,
  showFingerprint,
  newButton,
}: KeyDeleteDialogProps) {
  const { t } = useTranslations();
  const formatError = useErrorMessage();
  const [open, setOpen] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const { run, pending } = usePendingAction();
  const trigger = useRef<HTMLButtonElement>(null);
  const focus = useCredentialRemovalFocus(trigger, newButton);
  const [deleteKeyMutation] = useMutation(DeletePublicKeyDocument, {
    refetchQueries: [ListPublicKeysDocument],
    update(cache, { data }) {
      const deletedId = data?.deletePublicKey?.id;
      if (deletedId !== keyData.id) return;
      cache.modify({
        fields: {
          listPublicKeys(keys: readonly Reference[], { readField }) {
            return keys.filter(
              (key) => readField<number>("id", key) !== deletedId,
            );
          },
        },
      });
    },
  });

  const handleOpenChange = (nextOpen: boolean) => {
    if (pending) return;
    if (nextOpen) {
      setFailure(null);
      focus.rememberNeighbors();
    }
    setOpen(nextOpen);
  };

  const handleDelete = () => {
    void run(async () => {
      setFailure(null);
      try {
        const { data } = await deleteKeyMutation({
          variables: { keyId: keyData.id },
        });
        if (data?.deletePublicKey?.id !== keyData.id) {
          setFailure(t("common.errors.generic"));
          return false;
        }
        focus.markRemoved();
        setOpen(false);
        toast.success(t("userSettings.sshKeyDeleted"));
        return true;
      } catch (error) {
        setFailure(formatError(error));
        return false;
      }
    });
  };

  const name = `\u2068${keyData.title}\u2069`;
  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger
        asChild
        ref={trigger}
        data-credential-action
        aria-label={
          showFingerprint
            ? t("userSettings.deleteSshKeyNamedWithFingerprint", {
                name,
                fingerprint: `\u2066${keyData.fingerprint}\u2069`,
              })
            : t("userSettings.deleteSshKeyNamed", { name })
        }
      >
        {children || (
          <Button
            variant="outline"
            size="sm"
            className="text-red-600 hover:text-red-700"
          >
            <Trash2 className="h-4 w-4 mr-2" />
            {t("common.delete")}
          </Button>
        )}
      </DialogTrigger>
      <DialogContent
        busy={pending}
        onCloseAutoFocus={(event) => focus.restore(event)}
      >
        <DialogHeader>
          <DialogTitle>{t("userSettings.deleteSshKey")}</DialogTitle>
          <DialogDescription className="[overflow-wrap:anywhere]">
            {t("userSettings.deleteSshKeyConfirmation", { title: name })}{" "}
            {t("userSettings.cannotBeUndone")}
            {showFingerprint && (
              <span className="mt-2 block [overflow-wrap:anywhere]">
                {t("userSettings.fingerprint")}{" "}
                <bdi dir="ltr">{keyData.fingerprint}</bdi>
              </span>
            )}
          </DialogDescription>
        </DialogHeader>
        {failure && (
          <Alert variant="destructive">
            <AlertDescription>{failure}</AlertDescription>
          </Alert>
        )}
        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => handleOpenChange(false)}
            disabled={pending}
          >
            {t("common.cancel")}
          </Button>
          <Button
            variant="destructive"
            onClick={handleDelete}
            loading={pending}
          >
            {pending
              ? t("userSettings.deletingKey")
              : t("userSettings.deleteKey")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
