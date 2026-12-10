import { useId, useRef, useState, type Ref } from "react";
import { Button } from "@/common/components/ui/button";
import { Label } from "@/common/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/common/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/common/components/ui/select";
import { UserPlus } from "lucide-react";
import {
  Alert,
  AlertDescription,
  AlertTitle,
} from "@/common/components/ui/alert";
import { useDiscardDraftGuard } from "@/common/components/discard-draft-guard";
import { isDraftSessionError } from "@/common/apollo/links/auth-error-link";
import { usePendingAction } from "@/common/hooks/use-pending-action";
import { useTranslations } from "@/common/hooks/use-translations";
import { useErrorMessage } from "@/common/lib/errors/error-message";
import type { CollaboratorAccess } from "@/common/lib/beancount/collaborator-access";
import type { SearchUser } from "@/graphql/definitions";
import type {
  HandleInviteFunc,
  CollaboratorPermissionType,
  InviteFailure,
} from "./types";
import {
  MultiUserSearch,
  type MultiUserSearchHandle,
} from "./multi-user-search";

/**
 * Invite collaborators dialog component
 */
export function InviteCollaboratorsDialog({
  onInvite,
  existingAccess,
  accessRetry,
  triggerRef,
}: {
  onInvite: HandleInviteFunc;
  existingAccess?: CollaboratorAccess | null;
  accessRetry?: { retry: () => void; retrying: boolean };
  triggerRef?: Ref<HTMLButtonElement>;
}) {
  const { t } = useTranslations();
  const accessPreviewId = useId();
  const searchRef = useRef<MultiUserSearchHandle>(null);
  const formatError = useErrorMessage();
  const [open, setOpen] = useState(false);
  const [selectedUsers, setSelectedUsers] = useState<SearchUser[]>([]);
  const [addedUsernames, setAddedUsernames] = useState<string[]>([]);
  const [failures, setFailures] = useState<InviteFailure[]>([]);
  const [selectedPermission, setSelectedPermission] =
    useState<CollaboratorPermissionType>("read");
  const existingSelections: Array<{
    username: string;
    permission: CollaboratorPermissionType | null;
  }> = [];
  const actionableUsers: SearchUser[] = [];
  for (const user of selectedUsers) {
    const permission = existingAccess?.get(user.username.toLowerCase());
    if (permission !== undefined) {
      existingSelections.push({ username: user.username, permission });
    }
    if (
      existingAccess !== null &&
      permission !== null &&
      permission !== selectedPermission
    ) {
      actionableUsers.push(user);
    }
  }
  const { run, pending } = usePendingAction();
  const { requestLeave, confirmation } = useDiscardDraftGuard(
    selectedUsers.length > 0,
    open ? { writing: pending } : undefined,
  );

  const close = () => {
    setSelectedUsers([]);
    setAddedUsernames([]);
    setFailures([]);
    setSelectedPermission("read");
    setOpen(false);
  };

  const handleInvite = () => {
    if (!actionableUsers.length) return;
    void run(async () => {
      setFailures([]);
      let refused: InviteFailure[];
      try {
        refused = await onInvite(actionableUsers, selectedPermission);
      } catch (error) {
        if (isDraftSessionError(error)) return false;
        const reason = formatError(error);
        refused = actionableUsers.map(({ username }) => ({ username, reason }));
      }
      if (refused.length === 0) {
        close();
        return true;
      }
      const failedUsernames = new Set(refused.map(({ username }) => username));
      setSelectedUsers(
        actionableUsers.filter(({ username }) => failedUsernames.has(username)),
      );
      setAddedUsernames((added) => [
        ...added,
        ...actionableUsers
          .map(({ username }) => username)
          .filter((username) => !failedUsernames.has(username)),
      ]);
      setFailures(refused.filter(({ reason }) => reason !== null));
      return false;
    });
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => (next ? setOpen(true) : requestLeave(close))}
    >
      <DialogTrigger asChild>
        <Button ref={triggerRef}>
          <UserPlus className="h-4 w-4 mr-2" />
          {t("collaboration.inviteCollaborator")}
        </Button>
      </DialogTrigger>
      <DialogContent
        className="sm:max-w-md"
        busy={pending}
        onEscapeKeyDown={(event) => {
          if (searchRef.current?.dismissResults()) event.preventDefault();
        }}
      >
        <DialogHeader>
          <DialogTitle>{t("collaboration.inviteCollaborators")}</DialogTitle>
          <DialogDescription>
            {t("collaboration.inviteCollaboratorsDescription")}
          </DialogDescription>
        </DialogHeader>

        <fieldset
          className="min-w-0 py-4 space-y-4"
          disabled={pending || existingAccess === null}
        >
          <MultiUserSearch
            ref={searchRef}
            addedUsernames={addedUsernames}
            existingAccess={existingAccess ?? undefined}
            selectedUsers={selectedUsers}
            onUsersChange={(users) => {
              setSelectedUsers(users);
              setFailures((current) =>
                current.filter(({ username }) =>
                  users.some((user) => user.username === username),
                ),
              );
            }}
          />
          <div className="space-y-2">
            <Label htmlFor="permission-select">
              {t("collaboration.permission")}
            </Label>
            <Select
              value={selectedPermission}
              disabled={pending}
              onValueChange={(value) =>
                setSelectedPermission(value as CollaboratorPermissionType)
              }
            >
              <SelectTrigger id="permission-select" className="w-full">
                <SelectValue placeholder={t("collaboration.permission")} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="read">{t("collaboration.read")}</SelectItem>
                <SelectItem value="write">
                  {t("collaboration.write")}
                </SelectItem>
                {/* <SelectItem value="admin">{t("collaboration.admin")}</SelectItem> */}
              </SelectContent>
            </Select>
          </div>
        </fieldset>

        {existingSelections.length > 0 && (
          <ul
            id={accessPreviewId}
            aria-live="polite"
            className="space-y-1 rounded-md bg-muted px-3 py-2 text-sm"
          >
            {existingSelections.map(({ username, permission }) => {
              let description = t("collaboration.accessNeedsVerification");
              if (permission !== null) {
                description =
                  permission === selectedPermission
                    ? t("collaboration.accessAlreadyMatches")
                    : t("collaboration.accessWillChange", {
                        current: t(`collaboration.${permission}`),
                        requested: t(`collaboration.${selectedPermission}`),
                      });
              }
              return (
                <li key={username}>
                  <bdi className="font-medium">{username}</bdi> {"·"}{" "}
                  <span>{description}</span>
                </li>
              );
            })}
          </ul>
        )}
        {accessRetry && (
          <Alert variant="destructive">
            <AlertTitle>
              {t("collaboration.errorLoadingCollaborators")}
            </AlertTitle>
            <AlertDescription>
              <Button
                variant="outline"
                size="sm"
                onClick={accessRetry.retry}
                loading={accessRetry.retrying}
                disabled={pending}
              >
                {t("common.tryAgain")}
              </Button>
            </AlertDescription>
          </Alert>
        )}
        {failures.length > 0 && (
          <Alert variant="destructive">
            <AlertTitle>
              {t("collaboration.failedToAddCollaborator")}
            </AlertTitle>
            <AlertDescription>
              <ul className="list-disc ps-4">
                {failures.map(({ username, reason }) => (
                  <li key={username}>
                    <bdi className="font-medium">{username}</bdi> {"·"} {reason}
                  </li>
                ))}
              </ul>
            </AlertDescription>
          </Alert>
        )}
        {confirmation}
        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => requestLeave(close)}
            disabled={pending}
          >
            {t("common.cancel")}
          </Button>
          <Button
            onClick={handleInvite}
            disabled={actionableUsers.length === 0}
            loading={pending}
            aria-describedby={
              existingSelections.length ? accessPreviewId : undefined
            }
          >
            {t("userSettings.invite")}{" "}
            {actionableUsers.length > 0 && `(${actionableUsers.length})`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
