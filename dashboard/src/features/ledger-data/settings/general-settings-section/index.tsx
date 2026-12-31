import { useMemo, useState } from "react";
import { useHydrated, useNavigate } from "@tanstack/react-router";
import { useMutation } from "@apollo/client/react";
import { useAllLedgers } from "@/common/hooks/use-all-ledgers";
import { CombinedGraphQLErrors } from "@apollo/client/errors";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/common/components/ui/card";
import { Button } from "@/common/components/ui/button";
import { Input } from "@/common/components/ui/input";
import { Label } from "@/common/components/ui/label";
import { Textarea } from "@/common/components/ui/textarea";
import { Save, Loader2 } from "lucide-react";
import {
  UpdateLedgerDocument,
  type GetLedgerQuery,
  type UpdateLedgerMutation,
  type UpdateLedgerMutationVariables,
} from "@/graphql/definitions";
import { toast } from "sonner";
import { decodeLedgerId } from "@/common/lib/utils/encode";
import { useTranslations } from "@/common/hooks/use-translations";
import { useErrorMessage } from "@/common/lib/errors/error-message";
import { LedgerAdminPermission } from "@/common/components/ledger-permission/admin";
import { useLedgerPermission } from "@/common/hooks/use-ledger-permission";
import {
  LEDGER_DESCRIPTION_MAX,
  ledgerDescriptionLength,
  ledgerNameIssue,
  slugifyLedgerName,
} from "@/common/lib/beancount/ledger-name";
import { LengthCounter } from "@/common/components/length-counter";
import { PageDraftGuard } from "@/common/components/page-draft-guard";
import { DraftSessionNotice } from "@/common/components/draft-session-notice";
import { isDraftSessionError } from "@/common/apollo/links/auth-error-link";

/**
 * The ledger service's two rename refusals worth naming, recognized by its
 * fixed wording (`backend-cluster/ledger/src/shared/ledger-name.ts`, `api/ledgers.ts`).
 */
const NAME_TAKEN_ERROR = /already exists/i;
const NAME_TOO_LONG_ERROR = /too long/i;

const isNameChanged = (text: string, saved: string) =>
  text.trim() !== saved && slugifyLedgerName(text.trim()) !== saved;
const isDescriptionChanged = (text: string, saved: string) =>
  text.trim() !== saved.trim();

/**
 * What a field shows, and the saved value it is compared with. A value that
 * is `read` anew, by a Refresh, takes the place of the text only if the user
 * has not changed it. A field left alone therefore never counts as a change,
 * and Save does not put back what someone else has replaced (w31-routine/698).
 */
function useSettingField(
  read: string,
  isChanged: (text: string, saved: string) => boolean,
) {
  const [field, setField] = useState({ text: read, saved: read, read });
  if (field.read !== read) {
    const kept = isChanged(field.text, field.saved);
    setField({ text: kept ? field.text : read, saved: read, read });
  }
  return {
    ...field,
    type: (text: string) => setField((current) => ({ ...current, text })),
    /** A save's answer, which the ledger's own read may not show yet. */
    settle: (saved: string) =>
      setField((current) => ({ ...current, text: saved, saved })),
  };
}

export function GeneralSettingsSection({
  ledger,
  ledgerId,
  refreshing = false,
}: {
  ledger: NonNullable<GetLedgerQuery["getLedger"]>;
  ledgerId: string;
  /** The ledger is being read again. The answer may be older than a save
   * made now, and would undo it on screen, so Save waits. */
  refreshing?: boolean;
}) {
  const { t } = useTranslations();
  const formatError = useErrorMessage();
  const navigate = useNavigate();
  // Only admins can save, so only admins get editable fields — anyone else
  // would be typing into a form with no way to submit it.
  const { isAdmin } = useLedgerPermission();
  const hydrated = useHydrated();
  const nameField = useSettingField(ledger.name || "", isNameChanged);
  const descriptionField = useSettingField(
    ledger.description ?? "",
    isDescriptionChanged,
  );
  const ledgerName = nameField.text;
  const ledgerDescription = descriptionField.text;

  const [updateLedger, { loading: updatingLedger }] = useMutation<
    UpdateLedgerMutation,
    UpdateLedgerMutationVariables
  >(UpdateLedgerDocument);

  // The name the server will actually give the ledger, and why it may not.
  const slug = slugifyLedgerName(ledgerName.trim());
  const { ledgerOwner } = decodeLedgerId(ledgerId);
  const { data: ledgersData } = useAllLedgers();
  const takenNames = useMemo(
    () =>
      new Set(
        (ledgersData?.listLedgers ?? [])
          .filter(
            (other) =>
              other.fullName === `${ledgerOwner}/${other.name}` &&
              other.name !== nameField.saved,
          )
          .map((other) => other.name),
      ),
    [ledgersData, ledgerOwner, nameField.saved],
  );
  const nameIssue = ledgerNameIssue(ledgerName.trim());
  const nameError = !ledgerName.trim()
    ? null
    : nameIssue === "tooLong"
      ? t("page.dashboard.nameMaxLength")
      : nameIssue
        ? t("page.dashboard.nameInvalid")
        : takenNames.has(slug)
          ? t("page.settings.ledgerNameTaken", { name: slug })
          : null;
  const descriptionLength = ledgerDescriptionLength(ledgerDescription);
  const descriptionError =
    descriptionLength > LEDGER_DESCRIPTION_MAX
      ? t("page.dashboard.descriptionMaxLength")
      : null;
  const descriptionToSave = ledgerDescription.trim();
  const hasNameChanges =
    slug !== "" && isNameChanged(ledgerName, nameField.saved);
  const hasDescriptionChanges = isDescriptionChanged(
    ledgerDescription,
    descriptionField.saved,
  );
  const hasChanges = hasNameChanges || hasDescriptionChanges;

  const handleUpdateGeneral = async () => {
    if (!ledgerId || !hasChanges || nameError || descriptionError) return;

    const variables: {
      ledgerId: string;
      name?: string;
      description?: string;
    } = { ledgerId };

    if (hasNameChanges) {
      variables.name = slug;
    }

    if (hasDescriptionChanges) {
      variables.description = descriptionToSave;
    }

    try {
      const result = await updateLedger({ variables });
      const saved = result.data?.updateLedger;

      if (saved) {
        nameField.settle(saved.name);
        descriptionField.settle(saved.description ?? "");
      }

      if (hasNameChanges && saved) {
        const { ledgerOwner, ledgerName: newLedgerName } = decodeLedgerId(
          saved.id,
        );
        void navigate({
          to: `/ledger/$ledgerOwner/$ledgerName/settings`,
          params: { ledgerOwner, ledgerName: newLedgerName },
          replace: true,
          // The saved name's own address, not a departure from the edits.
          ignoreBlocker: true,
        });
      } else {
        toast.success(t("page.settings.settingsUpdated"));
      }
    } catch (error) {
      // An ended session keeps the edits, and says so above Save.
      if (isDraftSessionError(error)) return;
      toast.error(renameErrorMessage(error));
    }
  };

  /** Name the refusals a user can act on; anything else stays generic. */
  const renameErrorMessage = (error: unknown) => {
    const refusal = CombinedGraphQLErrors.is(error)
      ? error.errors.find(
          (gqlError) => gqlError.extensions?.code === "BAD_USER_INPUT",
        )?.message
      : undefined;
    if (refusal && NAME_TAKEN_ERROR.test(refusal)) {
      return t("page.settings.ledgerNameTaken", { name: slug });
    }
    if (refusal && NAME_TOO_LONG_ERROR.test(refusal)) {
      return t("page.dashboard.nameMaxLength");
    }
    return formatError(error);
  };

  return (
    <Card>
      {/* A save in flight is not unsaved input: its edits are on their way. */}
      <PageDraftGuard dirty={isAdmin && hasChanges && !updatingLedger} />
      <CardHeader>
        <CardTitle>
          <h2>{t("page.settings.generalSettings")}</h2>
        </CardTitle>
        <CardDescription>
          {isAdmin
            ? t("page.settings.generalSettingsDescription")
            : t("page.settings.generalSettingsDescriptionReadOnly")}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        <div className="space-y-2">
          <Label htmlFor="ledger-name">{t("page.dashboard.ledgerName")}</Label>
          <Input
            id="ledger-name"
            value={ledgerName}
            onChange={(e) => nameField.type(e.target.value)}
            readOnly={!isAdmin || updatingLedger}
            disabled={isAdmin && !hydrated}
            placeholder={
              isAdmin ? t("page.dashboard.enterLedgerName") : undefined
            }
            aria-invalid={nameError ? true : undefined}
            aria-describedby={nameError ? "ledger-name-error" : undefined}
          />
          {isAdmin && slug && slug !== ledgerName.trim() && (
            <p className="text-sm text-muted-foreground">
              {t("page.dashboard.repositoryName")}:{" "}
              <code className="rounded bg-muted px-1.5 py-0.5 text-xs">
                {slug}
              </code>
            </p>
          )}
          {nameError && (
            <p id="ledger-name-error" className="text-sm text-destructive">
              {nameError}
            </p>
          )}
          <p className="text-sm text-muted-foreground">
            {t("page.settings.ledgerNameDescription")}
          </p>
        </div>

        <div className="space-y-2">
          <Label htmlFor="ledger-description">
            {t("page.settings.description")}
          </Label>
          <Textarea
            id="ledger-description"
            placeholder={
              isAdmin
                ? t("page.settings.ledgerDescriptionPlaceholder")
                : undefined
            }
            value={ledgerDescription}
            onChange={(e) => descriptionField.type(e.target.value)}
            readOnly={!isAdmin || updatingLedger}
            disabled={isAdmin && !hydrated}
            rows={3}
            className="resize-none"
            aria-invalid={descriptionError ? true : undefined}
            aria-describedby={
              descriptionError ? "ledger-description-error" : undefined
            }
          />
          {isAdmin && (
            <LengthCounter
              length={descriptionLength}
              max={LEDGER_DESCRIPTION_MAX}
            />
          )}
          {descriptionError && (
            <p
              id="ledger-description-error"
              className="text-sm text-destructive"
            >
              {descriptionError}
            </p>
          )}
          {isAdmin && (
            <p className="text-sm text-muted-foreground">
              {t("page.settings.ledgerDescriptionDescription")}
            </p>
          )}
        </div>

        <LedgerAdminPermission>
          {/* Edits keep the page when the session ends, through a save in
              flight too: it says so here instead of going to sign-in and
              losing them (w5/1441). */}
          {hasChanges && <DraftSessionNotice />}
          <div className="flex justify-end">
            <Button
              onClick={handleUpdateGeneral}
              className="pointer-coarse:min-h-11 pointer-coarse:px-5"
              disabled={
                !hasChanges ||
                refreshing ||
                updatingLedger ||
                !ledgerName.trim() ||
                nameError !== null ||
                descriptionError !== null
              }
            >
              {updatingLedger ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  {t("common.saving")}
                </>
              ) : (
                <>
                  <Save className="mr-2 h-4 w-4" />
                  {t("common.save")}
                </>
              )}
            </Button>
          </div>
        </LedgerAdminPermission>
      </CardContent>
    </Card>
  );
}
