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

  const formatCreated = (created: string | null) => {
    if (!created) return t("common.unknown");
    return formatDateISO(created) || t("common.unknown");
  };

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

  return (
    <TableRow>
      <TableCell className="flex items-center space-x-3">
        <div className="flex h-8 w-8 items-center justify-center rounded-full bg-muted">
          <User className="h-4 w-4 text-muted-foreground" />
        </div>
        <div className="flex flex-col">
          <div className="flex items-center gap-2">
            <bdi className="font-medium text-muted-foreground">{name}</bdi>
            {collaborator.isAdmin && (
              <Badge variant="secondary" className="text-xs">
                <Shield className="h-3 w-3 mr-1" />
                {t("collaboration.admin")}
              </Badge>
            )}
          </div>
        </div>
      </TableCell>
      <TableCell className="hidden md:table-cell">
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          {collaborator.email || t("collaboration.noEmail")}
        </div>
      </TableCell>
      <TableCell className="hidden md:table-cell">
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          {formatCreated(collaborator.created)}
        </div>
      </TableCell>
      <TableCell>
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
