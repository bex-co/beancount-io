import { TableCell, TableRow } from "@/common/components/ui/table";
import { Button } from "@/common/components/ui/button";
import { Badge } from "@/common/components/ui/badge";
import { User, UserMinus, Shield } from "lucide-react";
import type { ListLedgerCollaboratorsQuery } from "@/graphql/definitions";
import { formatDateISO } from "@/common/lib/format/format-date-iso";
import { useTranslations } from "@/common/hooks/use-translations";
import { LedgerAdminPermission } from "@/common/components/ledger-permission/admin";

/**
 * Collaborator row component
 */
export function CollaboratorRow({
  collaborator,
  onRemove,
}: {
  collaborator: ListLedgerCollaboratorsQuery["listLedgerCollaborators"][0];
  onRemove: (login: string, name: string, trigger: HTMLButtonElement) => void;
}) {
  const { t } = useTranslations();
  const { fullName, login } = collaborator;
  const name = fullName || login || t("collaboration.unknownUser");
  const nameWithLogin =
    fullName && login && fullName !== login ? `${fullName} (${login})` : name;
  const joined = collaborator.created && formatDateISO(collaborator.created);

  const getPermissionLabel = (permission: string | null) => {
    if (!permission) return t("collaboration.read");
    switch (permission) {
      case "read":
        return t("collaboration.read");
      case "write":
        return t("collaboration.write");
      case "admin":
        return t("collaboration.admin");
      default:
        return permission;
    }
  };
  const permissionBadge = (
    <Badge
      variant={
        collaborator.permission === "admin"
          ? "default"
          : collaborator.permission === "write"
            ? "secondary"
            : "outline"
      }
      className="text-xs"
    >
      {getPermissionLabel(collaborator.permission)}
    </Badge>
  );

  return (
    <TableRow>
      <TableCell>
        <div className="flex items-center gap-3">
          <div className="hidden size-8 shrink-0 items-center justify-center rounded-full bg-muted @sm/collaborators:flex">
            <User className="size-4 text-muted-foreground" aria-hidden="true" />
          </div>
          <div className="flex min-w-0 flex-col gap-1">
            <div className="flex flex-wrap items-center gap-2">
              <bdi className="min-w-0 wrap-anywhere font-medium text-muted-foreground">
                {name}
              </bdi>
              {collaborator.isAdmin && (
                <Badge variant="secondary" className="text-xs">
                  <Shield className="size-3" aria-hidden="true" />
                  {t("collaboration.admin")}
                </Badge>
              )}
            </div>
            {collaborator.email && (
              <bdi className="block wrap-anywhere text-sm text-muted-foreground @2xl/collaborators:hidden">
                {collaborator.email}
              </bdi>
            )}
            <div className="@min-[300px]/collaborators:hidden">
              {permissionBadge}
            </div>
          </div>
        </div>
      </TableCell>
      <TableCell className="hidden @2xl/collaborators:table-cell">
        <bdi className="block wrap-anywhere text-muted-foreground">
          {collaborator.email || t("collaboration.noEmail")}
        </bdi>
      </TableCell>
      <TableCell className="hidden whitespace-nowrap text-muted-foreground @2xl/collaborators:table-cell">
        <bdi dir={joined ? "ltr" : "auto"}>{joined || t("common.unknown")}</bdi>
      </TableCell>
      <TableCell className="@max-[300px]/collaborators:hidden">
        {permissionBadge}
      </TableCell>
      <TableCell className="text-end">
        {login && (
          <LedgerAdminPermission>
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-haspopup="dialog"
              aria-label={t("collaboration.removeCollaboratorNamed", {
                name: `\u2068${nameWithLogin}\u2069`,
              })}
              data-remove-collaborator
              onClick={(event) =>
                onRemove(login, nameWithLogin, event.currentTarget)
              }
              className="h-8 w-8 p-0 text-destructive hover:text-destructive"
            >
              <UserMinus className="h-4 w-4" aria-hidden="true" />
            </Button>
          </LedgerAdminPermission>
        )}
      </TableCell>
    </TableRow>
  );
}
