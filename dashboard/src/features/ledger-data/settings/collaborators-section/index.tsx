import { useEffect, useId, useRef, useState } from "react";
import { useQuery, useMutation } from "@apollo/client/react";
import { isDraftSessionError } from "@/common/apollo/links/auth-error-link";
import { useDraftSignInRequired } from "@/common/lib/auth/draft-session";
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
  AddLedgerCollaboratorDocument,
  DeleteLedgerCollaboratorDocument,
  GetCurrentUserDocument,
  type SearchUser,
} from "@/graphql/definitions";
import { toast } from "sonner";
import { useTranslations } from "@/common/hooks/use-translations";
import { partSeparator } from "@/common/lib/format/part-separator";
import {
  getErrorMessageKey,
  isOwnerLimitError,
  useErrorMessage,
} from "@/common/lib/errors/error-message";
import { useUserLimits } from "@/common/hooks/use-user-limits";
import { collaboratorAccessByUsername } from "@/common/lib/beancount/collaborator-access";
import { isLedgerOwnerName } from "@/common/hooks/use-is-ledger-owner";
import { useQueryRetry } from "@/common/hooks/use-query-retry";
import { useRefreshFailedToast } from "@/common/hooks/use-refresh-failed-toast";
import { restoreFocusOnDialogClose } from "@/common/lib/focus/restore-focus-on-dialog-close";
import { LedgerAdminPermission } from "@/common/components/ledger-permission/admin";
import { LimitIndicator } from "@/common/components/limit-indicator";
import { CollaboratorRow } from "@/features/collaboration/components/collaborator-row";
import { InviteCollaboratorsDialog } from "@/features/collaboration/components/invite-collaborators-dialog";
import type {
  CollaboratorPermissionType,
  InviteFailure,
} from "@/features/collaboration/components/types";
import { useLedgerCollaborators } from "./use-ledger-collaborators";
import { RemoveCollaboratorDialog } from "./remove-collaborator-dialog";

const tableClassName = "wrap-normal @max-sm/collaborators:[&_:is(th,td)]:px-1";

type Removal = {
  ledgerId: string;
  login: string;
  name: string;
  trigger: HTMLButtonElement;
  neighbors: HTMLButtonElement[];
  invite: HTMLButtonElement | null;
};

export function CollaboratorsSection({ ledgerId }: { ledgerId: string }) {
  const { t, i18n } = useTranslations();
  const formatError = useErrorMessage();
  const { limits, tier } = useUserLimits();
  const inviteTrigger = useRef<HTMLButtonElement>(null);
  const inviteRefreshLedger = useRef<string | null>(null);
  const signInRequired = useDraftSignInRequired();
  const [removal, setRemoval] = useState<Removal | null>(null);
  if (removal && removal.ledgerId !== ledgerId) setRemoval(null);

  const {
    collaborators,
    hasData: collaboratorsLoaded,
    loading: collaboratorsLoading,
    error: collaboratorsError,
    refetch: refetchCollaborators,
    forgetRemovedCollaborator,
  } = useLedgerCollaborators(ledgerId);
  useEffect(() => {
    if (signInRequired || inviteRefreshLedger.current !== ledgerId) return;
    inviteRefreshLedger.current = null;
    void refetchCollaborators().catch(() => undefined);
  }, [signInRequired, ledgerId, refetchCollaborators]);
  // Try Again re-reads this list in place: the error and its busy button stay
  // while it runs, and another failure hands focus back (w4/1050).
  const {
    failure: collaboratorsFailure,
    retrying: collaboratorsRetrying,
    retry: retryCollaborators,
  } = useQueryRetry(collaboratorsError, refetchCollaborators, ledgerId);
  useRefreshFailedToast(
    collaboratorsLoaded ? collaboratorsError : null,
    retryCollaborators,
  );
  const canInvite = collaboratorsLoaded && !collaboratorsFailure;
  const existingAccess = collaboratorAccessByUsername(collaborators);

  const { data: currentUserData } = useQuery(GetCurrentUserDocument);
  const currentUserLogin = currentUserData?.userProfile?.username || null;
  const isOwner = isLedgerOwnerName(ledgerId.split("/")[0], currentUserLogin);

  const [addLedgerCollaborator] = useMutation(AddLedgerCollaboratorDocument);
  const [deleteLedgerCollaborator] = useMutation(
    DeleteLedgerCollaboratorDocument,
  );

  const handleInvite = async (
    users: SearchUser[],
    permission: CollaboratorPermissionType,
  ) => {
    if (!canInvite) {
      return users.map(({ username }) => ({
        username,
        reason: t("collaboration.errorLoadingCollaborators"),
      }));
    }
    const failed: InviteFailure[] = [];
    const completed: string[] = [];
    let added = 0;
    let updated = 0;
    let interrupted = false;
    // Each add checks the ledger owner's collaborator limit. Finish one
    // before starting the next so each request sees the previous result.
    for (const [index, { username }] of users.entries()) {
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
        if (isDraftSessionError(error)) {
          // Keep this and the unsent invitations available after sign-in.
          failed.push(
            ...users
              .slice(index)
              .map(({ username }) => ({ username, reason: null })),
          );
          interrupted = true;
          break;
        }
        // The owner's plan sets the limit (w1/181).
        const reason = isOwnerLimitError(error)
          ? isOwner
            ? t("common.errors.resourceLimitReached")
            : t("collaboration.ownerPlanLimitReached")
          : formatError(error);
        failed.push({ username, reason });
      }
    }
    // Refresh once. A batch interrupted after a successful write can do so
    // when the session is back, without blocking the kept invitation draft.
    if (interrupted) {
      if (completed.length) inviteRefreshLedger.current = ledgerId;
    } else {
      await refetchCollaborators().catch(() => undefined);
    }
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
      // Two counts on one line: Persian's "، " between them (w23-routine/391).
      const message = messages.join(partSeparator(i18n.language));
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

  const openRemoval = (
    login: string,
    name: string,
    trigger: HTMLButtonElement,
  ) => {
    const buttons = Array.from(
      trigger
        .closest("tbody")
        ?.querySelectorAll<HTMLButtonElement>("[data-remove-collaborator]") ??
        [],
    );
    const index = buttons.indexOf(trigger);
    setRemoval({
      ledgerId,
      login,
      name,
      trigger,
      neighbors: [
        ...buttons.slice(index + 1),
        ...buttons.slice(0, index).reverse(),
      ],
      invite: inviteTrigger.current,
    });
  };

  const handleRemove = async (collaborator: string): Promise<string | null> => {
    try {
      const { data } = await deleteLedgerCollaborator({
        variables: { ledgerId, collaborator },
      });
      const result = data?.deleteLedgerCollaborator;
      if (!result?.success) {
        return result?.message || t("collaboration.failedToRemoveCollaborator");
      }
    } catch (error) {
      return formatError(error);
    }

    // The write has landed. If its follow-up read fails, use what we know
    // about the removal and let the list's read retry recover the rest.
    await refetchCollaborators().catch(() =>
      forgetRemovedCollaborator(collaborator),
    );
    toast.success(t("collaboration.collaboratorRemovedSuccess"));
    return null;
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
      <CardContent className="@container/collaborators space-y-4">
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
              <Table aria-labelledby={titleId} className={tableClassName}>
                <TableBody>
                  {Array.from({ length: 3 }).map((_, i) => (
                    <TableRow key={i}>
                      <TableCell className="@2xl/collaborators:min-w-44">
                        <div className="flex items-center gap-3">
                          <Skeleton className="hidden size-8 shrink-0 rounded-full @sm/collaborators:block" />
                          <div className="flex min-w-0 flex-1 flex-col gap-2">
                            <Skeleton className="h-4 w-full max-w-37.5" />
                            <Skeleton className="h-3 w-full max-w-32 @2xl/collaborators:hidden" />
                            <Skeleton className="h-5 w-15 @min-[300px]/collaborators:hidden" />
                          </div>
                        </div>
                      </TableCell>
                      <TableCell className="hidden w-1/3 @2xl/collaborators:table-cell">
                        <Skeleton className="h-4 w-full max-w-45" />
                      </TableCell>
                      <TableCell className="hidden w-px @2xl/collaborators:table-cell">
                        <Skeleton className="h-4 w-25" />
                      </TableCell>
                      <TableCell className="w-px @max-[300px]/collaborators:hidden">
                        <Skeleton className="h-5 w-15" />
                      </TableCell>
                      <TableCell className="w-px text-end">
                        <Skeleton className="ms-auto size-8" />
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

        {collaboratorsLoaded && collaborators.length === 0 && (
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
            hidden={!collaboratorsLoaded}
            className={
              collaboratorsLoaded
                ? collaborators.length
                  ? "flex justify-end"
                  : "flex justify-center pb-8"
                : undefined
            }
          >
            <InviteCollaboratorsDialog
              key={ledgerId}
              triggerRef={inviteTrigger}
              onInvite={handleInvite}
              existingAccess={canInvite ? existingAccess : null}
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

        {collaboratorsLoaded && collaborators.length > 0 && (
          <div className="space-y-4">
            <div className="rounded-md border">
              <Table aria-labelledby={titleId} className={tableClassName}>
                <TableHeader>
                  <TableRow>
                    <TableHead className="@2xl/collaborators:min-w-44">
                      {t("collaboration.user")}
                    </TableHead>
                    <TableHead className="hidden w-1/3 @2xl/collaborators:table-cell">
                      {t("auth.email")}
                    </TableHead>
                    <TableHead className="hidden w-px whitespace-nowrap @2xl/collaborators:table-cell">
                      {t("collaboration.joined")}
                    </TableHead>
                    <TableHead className="w-px whitespace-nowrap @max-[300px]/collaborators:hidden">
                      {t("collaboration.permission")}
                    </TableHead>
                    <TableHead className="w-px whitespace-nowrap text-end">
                      <span className="@max-[300px]/collaborators:sr-only">
                        {t("common.actions")}
                      </span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {collaborators.map((collaborator) => (
                    <CollaboratorRow
                      key={collaborator.id ?? collaborator.login}
                      collaborator={collaborator}
                      onRemove={openRemoval}
                    />
                  ))}
                </TableBody>
              </Table>
            </div>
          </div>
        )}
        {removal?.ledgerId === ledgerId && (
          <RemoveCollaboratorDialog
            name={removal.name}
            onConfirm={() => handleRemove(removal.login)}
            onClose={() =>
              setRemoval((current) => (current === removal ? null : current))
            }
            onRestoreFocus={(event, removed) => {
              event.preventDefault();
              if (document.activeElement !== document.body) return;
              const target = removed
                ? removal.neighbors.find(
                    (button) => button.isConnected && !button.disabled,
                  )
                : removal.trigger;
              restoreFocusOnDialogClose(event, target, removal.invite);
            }}
          />
        )}
      </CardContent>
    </Card>
  );
}
