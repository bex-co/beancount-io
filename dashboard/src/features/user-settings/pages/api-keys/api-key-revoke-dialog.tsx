import { useRef, useState, type RefObject } from "react";
import { useMutation } from "@apollo/client/react";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/common/components/ui/alert-dialog";
import { Alert, AlertDescription } from "@/common/components/ui/alert";
import { Button } from "@/common/components/ui/button";
import { usePendingAction } from "@/common/hooks/use-pending-action";
import { useTranslations } from "@/common/hooks/use-translations";
import { useErrorMessage } from "@/common/lib/errors/error-message";
import { RevokeApiKeyDocument } from "@/graphql/definitions";
import type { ApiKeyListItem } from "./api-key-utils";
import { useCredentialRemovalFocus } from "../use-credential-removal-focus";

interface ApiKeyRevokeDialogProps {
  apiKey: ApiKeyListItem;
  revokeIdentifier?: string;
  newButton?: RefObject<HTMLButtonElement | null>;
}

export function ApiKeyRevokeDialog({
  apiKey,
  revokeIdentifier,
  newButton,
}: ApiKeyRevokeDialogProps) {
  const { t } = useTranslations();
  const formatError = useErrorMessage();
  const [open, setOpen] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const { run, pending } = usePendingAction();
  const trigger = useRef<HTMLButtonElement>(null);
  const focus = useCredentialRemovalFocus(trigger, newButton);
  const [revokeApiKey] = useMutation(RevokeApiKeyDocument);

  const handleOpenChange = (nextOpen: boolean) => {
    if (pending) return;
    if (nextOpen) {
      setFailure(null);
      focus.rememberNeighbors();
    }
    setOpen(nextOpen);
  };

  const handleRevoke = () => {
    void run(async () => {
      setFailure(null);
      try {
        const { data } = await revokeApiKey({ variables: { id: apiKey.id } });
        const revoked = data?.revokeApiKey;
        if (revoked?.id !== apiKey.id || !revoked.revokedAt) {
          setFailure(t("common.errors.generic"));
          return false;
        }
        focus.markRemoved();
        setOpen(false);
        toast.success(t("userSettings.apiKeyRevokedSuccess"));
        return true;
      } catch (error) {
        setFailure(formatError(error));
        return false;
      }
    });
  };

  return (
    <AlertDialog open={open} onOpenChange={handleOpenChange}>
      <AlertDialogTrigger asChild ref={trigger}>
        <Button
          data-credential-action
          variant="destructive"
          size="sm"
          aria-label={
            revokeIdentifier !== undefined
              ? t("userSettings.apiKeyRevokeNamedWithId", {
                  name: apiKey.name,
                  id: revokeIdentifier,
                })
              : t("userSettings.apiKeyRevokeNamed", { name: apiKey.name })
          }
        >
          {t("userSettings.apiKeyRevoke")}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent onCloseAutoFocus={(event) => focus.restore(event)}>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {t("userSettings.apiKeyRevokeTitle")}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {t("userSettings.apiKeyRevokeDescription", { name: apiKey.name })}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {failure && (
          <Alert variant="destructive">
            <AlertDescription>{failure}</AlertDescription>
          </Alert>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>
            {t("common.cancel")}
          </AlertDialogCancel>
          <Button
            variant="destructive"
            onClick={handleRevoke}
            loading={pending}
          >
            {pending
              ? t("userSettings.apiKeyRevoking")
              : t("userSettings.apiKeyRevoke")}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
