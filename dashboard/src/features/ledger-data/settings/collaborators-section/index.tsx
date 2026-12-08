import { useId } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useQuery, useMutation } from "@apollo/client/react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/common/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/common/components/ui/table";
import { Skeleton } from "@/common/components/ui/skeleton";
import { Button } from "@/common/components/ui/button";
import { Users, AlertCircle } from "lucide-react";
import {
  ListLedgersDocument,
  AddLedgerCollaboratorDocument,
  DeleteLedgerCollaboratorDocument,
  LeaveLedgerDocument,
  GetCurrentUserDocument,
  type SearchUser,
} from "@/graphql/definitions";
import { toast } from "sonner";
import { useTranslations } from "@/common/hooks/use-translations";
import {
  getErrorMessageKey,
  isOwnerLimitError,
  useErrorMessage,
} from "@/common/lib/errors/error-message";
import { useUserLimits } from "@/common/hooks/use-user-limits";
import { collaboratorAccessByUsername } from "@/common/lib/beancount/collaborator-access";
import { isLedgerOwnerName } from "@/common/hooks/use-is-ledger-owner";
import { useQueryRetry } from "@/common/hooks/use-query-retry";
import { LedgerAdminPermission } from "@/common/components/ledger-permission/admin";
import { LimitIndicator } from "@/common/components/limit-indicator";
import { CollaboratorRow } from "@/features/collaboration/components/collaborator-row";
import { InviteCollaboratorsDialog } from "@/features/collaboration/components/invite-collaborators-dialog";
import type {
  CollaboratorPermissionType,
  InviteFailure,
} from "@/features/collaboration/components/types";
import { useLedgerCollaborators } from "./use-ledger-collaborators";

export function CollaboratorsSection({ ledgerId }: { ledgerId: string }) {
  const { t, i18n } = useTranslations();
  const formatError = useErrorMessage();
  const navigate = useNavigate();
  const { limits, tier } = useUserLimits();

  const {
    collaborators,
    loading: collaboratorsLoading,
    error: collaboratorsError,
    refetch: refetchCollaborators,
  } = useLedgerCollaborators(ledgerId);
  // Try Again re-reads this list in place: the error and its busy button stay
  // while it runs, and another failure hands focus back (w4/1050).
  const {
    failure: collaboratorsFailure,
    retrying: collaboratorsRetrying,
    retry: retryCollaborators,
  } = useQueryRetry(collaboratorsError, refetchCollaborators, ledgerId);
  const showInvite = !collaboratorsLoading && !collaboratorsFailure;
  const existingAccess = collaboratorAccessByUsername(collaborators);

  const { data: currentUserData } = useQuery(GetCurrentUserDocument);
  const currentUserLogin = currentUserData?.userProfile?.username || null;
  const isOwner = isLedgerOwnerName(ledgerId.split("/")[0], currentUserLogin);

  const [addLedgerCollaborator] = useMutation(AddLedgerCollaboratorDocument);
  const [deleteLedgerCollaborator] = useMutation(
    DeleteLedgerCollaboratorDocument,
  );
  const [leaveLedger] = useMutation(LeaveLedgerDocument);

  const handleInvite = async (
    users: SearchUser[],
    permission: CollaboratorPermissionType,
  ) => {
    if (!showInvite) {
      return users.map(({ username }) => ({
        username,
        reason: t("collaboration.errorLoadingCollaborators"),
      }));
    }
    const failed: InviteFailure[] = [];
    const completed: string[] = [];
    let added = 0;
    let updated = 0;
    // Each add checks the ledger owner's collaborator limit. Finish one
    // before starting the next so each request sees the previous result.
    for (const { username } of users) {
      const currentAccess = existingAccess.get(username.toLowerCase());
      if (currentAccess === permission) continue;
      if (currentAccess === null) {
        failed.push({
          username,
          reason: t("collaboration.accessNeedsVerification"),
        });
        continue;
      }
      try {
        const { data } = await addLedgerCollaborator({
          variables: { ledgerId, collaborator: username, permission },
        });
        const result = data?.addOrUpdateLedgerCollaborator;
        if (result?.success) {
          completed.push(username);
          if (currentAccess === undefined) added += 1;
          else updated += 1;
        } else {
          failed.push({
            username,
            reason:
              result?.message || t("collaboration.failedToAddCollaborator"),
          });
        }
      } catch (error) {
        // The owner's plan sets the limit (w1/181).
        const reason = isOwnerLimitError(error)
          ? isOwner
            ? t("common.errors.resourceLimitReached")
            : t("collaboration.ownerPlanLimitReached")
          : formatError(error);
        failed.push({ username, reason });
      }
    }
    // Refresh once. A failed list read has its own Try Again in this card.
    await refetchCollaborators().catch(() => undefined);
    if (completed.length) {
      const messages = [];
      if (added)
        messages.push(
          t("collaboration.collaboratorAddedSuccess", { count: added }),
        );
      if (updated)
        messages.push(
          t("collaboration.collaboratorUpdatedSuccess", { count: updated }),
        );
      const message = messages.join(" · ");
      if (failed.length) {
        toast.success(message, {
          description: new Intl.ListFormat(i18n.language).format(completed),
        });
      } else {
        toast.success(message);
      }
    }
    return failed;
  };

  const handleRemove = async (collaborator: string) => {
    try {
      await deleteLedgerCollaborator({
        variables: { ledgerId, collaborator },
      });
      await refetchCollaborators().catch(() => undefined);
      toast.success(t("collaboration.collaboratorRemovedSuccess"));
    } catch (error) {
      toast.error(t("collaboration.failedToRemoveCollaborator"), {
        description: formatError(error),
      });
    }
  };

  const handleExit = async () => {
    try {
      await leaveLedger({
        variables: { ledgerId },
        refetchQueries: [
          { query: ListLedgersDocument, variables: { ledgerId } },
        ],
        awaitRefetchQueries: true,
      });
      toast.success(t("collaboration.leftLedgerSuccess"));
      // No longer this ledger's member: an unsaved settings edit is moot.
      void navigate({ to: "/ledger", ignoreBlocker: true });
    } catch (error) {
      toast.error(t("collaboration.failedToLeaveLedger"), {
        description: formatError(error),
      });
    }
  };

  // Both the loading and the member tables carry the card's own title.
  const titleId = useId();

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2 id={titleId}>{t("collaboration.collaborators")}</h2>
        </CardTitle>
        <CardDescription>
          {t("page.settings.collaboratorsDescription")}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <LedgerAdminPermission>
          {limits && collaborators.length > 0 && (
            <LimitIndicator
              used={collaborators.length}
              max={limits.collaboratorsPerLedgerMax}
              limitType="collaborators"
              tier={tier}
              ownedByOther={!isOwner}
              variant="alert"
            />
          )}
        </LedgerAdminPermission>

        {collaboratorsLoading && !collaboratorsFailure && (
          <div className="space-y-4">
            <div className="flex items-center justify-end">
              <Skeleton className="h-10 w-45" />
            </div>
            <div className="rounded-md border">
              <Table aria-labelledby={titleId}>
                <TableBody>
                  {Array.from({ length: 3 }).map((_, i) => (
                    <TableRow key={i}>
                      <TableCell className="flex items-center space-x-3">
                        <Skeleton className="h-8 w-8 rounded-full" />
                        <div className="space-y-2">
                          <Skeleton className="h-4 w-37.5" />
                        </div>
                      </TableCell>
                      <TableCell className="hidden md:table-cell">
                        <Skeleton className="h-4 w-45" />
                      </TableCell>
                      <TableCell className="hidden md:table-cell">
                        <Skeleton className="h-4 w-25" />
                      </TableCell>
                      <TableCell>
                        <Skeleton className="h-5 w-15" />
                      </TableCell>
                      <TableCell className="text-end">
                        <Skeleton className="h-8 w-8 ml-auto" />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </div>
        )}

        {collaboratorsFailure && (
          <div className="flex flex-col items-center justify-center py-8 text-center">
            <AlertCircle className="h-12 w-12 text-destructive mb-4" />
            <h3 className="text-lg font-semibold mb-2 text-destructive">
              {t("collaboration.errorLoadingCollaborators")}
            </h3>
            <p className="text-sm text-muted-foreground">
              {t(getErrorMessageKey(collaboratorsFailure))}
            </p>
            <Button
              variant="outline"
              size="sm"
              className="mt-4"
              onClick={retryCollaborators}
              loading={collaboratorsRetrying}
            >
              {t("common.tryAgain")}
            </Button>
          </div>
        )}

        {!collaboratorsLoading &&
          !collaboratorsFailure &&
          collaborators.length === 0 && (
            <div className="flex flex-col items-center justify-center pt-8 text-center">
              <Users className="h-12 w-12 text-muted-foreground mb-4" />
              <h3 className="text-lg font-semibold mb-2">
                {t("collaboration.noCollaborators")}
              </h3>
              <p className="text-sm text-muted-foreground">
                {t("collaboration.noCollaboratorsDescription")}
              </p>
            </div>
          )}

        {/* Keep the dialog mounted when a refresh moves this card from empty
            to populated or a read fails while there are failed invites. */}
        <LedgerAdminPermission>
          <div
            hidden={!showInvite}
            className={
              showInvite
                ? collaborators.length
                  ? "flex justify-end"
                  : "flex justify-center pb-8"
                : undefined
            }
          >
            <InviteCollaboratorsDialog
              key={ledgerId}
              onInvite={handleInvite}
              existingAccess={showInvite ? existingAccess : null}
              accessRetry={
                collaboratorsFailure
                  ? {
                      retry: retryCollaborators,
                      retrying: collaboratorsRetrying,
                    }
                  : undefined
              }
            />
          </div>
        </LedgerAdminPermission>

        {!collaboratorsLoading &&
          !collaboratorsFailure &&
          collaborators.length > 0 && (
            <div className="space-y-4">
              <div className="rounded-md border">
                <Table aria-labelledby={titleId}>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t("collaboration.user")}</TableHead>
                      <TableHead className="hidden md:table-cell">
                        {t("auth.email")}
                      </TableHead>
                      <TableHead className="hidden md:table-cell">
                        {t("collaboration.joined")}
                      </TableHead>
                      <TableHead>{t("collaboration.permission")}</TableHead>
                      <TableHead className="w-20 text-end">
                        {t("common.actions")}
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {collaborators.map((collaborator) => (
                      <CollaboratorRow
                        key={collaborator.id}
                        collaborator={collaborator}
                        onRemove={handleRemove}
                        currentUserLogin={currentUserLogin}
                        onExit={handleExit}
                      />
                    ))}
                  </TableBody>
                </Table>
              </div>
            </div>
          )}
      </CardContent>
    </Card>
  );
}
