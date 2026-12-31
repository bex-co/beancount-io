import "../../english";
import { useCallback, useState } from "react";
import { Building2, ChevronLeft, Loader2, Plus } from "lucide-react";
import { Link, useParams } from "@tanstack/react-router";
import { Button } from "@/common/components/ui/button";
import { Card, CardContent } from "@/common/components/ui/card";
import { PageDraftGuard } from "@/common/components/page-draft-guard";
import { Separator } from "@/common/components/ui/separator";
import { useTranslations } from "@/common/hooks/use-translations";
import { usePlaidConnection } from "../plaid-settings/hooks/use-plaid-connection";
import type { MappingDraft } from "./components/account-mapping-form";
import { BankItem } from "./components/bank-item";
import { PlaidItemsView, PlaidPage } from "../../components/plaid-states";
import type { PlaidItem } from "../../types";
import { createLedgerId, decodeLedgerId } from "@/common/lib/utils/encode";

function ConnectBankButton({
  ledgerId,
  hasConnections,
  reading,
}: {
  ledgerId: string;
  hasConnections: boolean;
  /** The list is being read, and may hold the bank connected a moment ago. */
  reading: boolean;
}) {
  const { t } = useTranslations();
  const { connect, isLoading, isSuccess, loadingMessage } = usePlaidConnection({
    ledgerId,
  });

  return (
    <Button
      onClick={connect}
      disabled={isLoading || isSuccess || reading}
      variant={isSuccess ? "default" : "outline"}
      size="default"
    >
      {isLoading ? (
        <>
          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          {loadingMessage}
        </>
      ) : isSuccess ? (
        <>{t("plaid.connectedSuccessfully")}</>
      ) : (
        <>
          <Plus className="mr-2 h-4 w-4" />
          {hasConnections
            ? t("plaid.management.connectAnother")
            : t("plaid.management.connectBank")}
        </>
      )}
    </Button>
  );
}

function NoConnectionsState() {
  const { t } = useTranslations();

  return (
    <Card>
      <CardContent className="pt-6">
        <div className="flex flex-col items-center justify-center py-12 text-center">
          <Building2 className="h-12 w-12 text-muted-foreground mb-4" />
          <h3 className="text-lg font-semibold mb-2">
            {t("plaid.management.noConnectionsTitle")}
          </h3>
          <p className="text-sm text-muted-foreground">
            {t("plaid.management.noConnectionsDescription")}
          </p>
        </div>
      </CardContent>
    </Card>
  );
}

export function PlaidConnectionsPage() {
  const { ledgerOwner, ledgerName } = useParams({
    from: "/ledger/$ledgerOwner/$ledgerName/plaid-connections",
  });
  const ledgerId = createLedgerId(ledgerOwner, ledgerName);

  return (
    <PlaidPage ledgerId={ledgerId}>
      <div className="container mx-auto">
        <PlaidItemsView ledgerId={ledgerId}>
          {(items, reading) => (
            <BankConnections
              ledgerId={ledgerId}
              items={items}
              reading={reading}
            />
          )}
        </PlaidItemsView>
      </div>
    </PlaidPage>
  );
}

function BankConnections({
  ledgerId,
  items,
  reading,
}: {
  ledgerId: string;
  items: PlaidItem[];
  reading: boolean;
}) {
  const { t } = useTranslations();
  const { ledgerOwner, ledgerName } = decodeLedgerId(ledgerId);
  // Here and not in each bank's form, so that leaving asks once.
  const [drafts, setDrafts] = useState<Record<string, MappingDraft>>({});
  const onDraftChange = useCallback(
    (itemId: string, draft: MappingDraft) =>
      setDrafts((all) => ({ ...all, [itemId]: draft })),
    [],
  );
  const held = Object.values(drafts);

  return (
    <div className="space-y-8">
      <PageDraftGuard
        dirty={held.includes("changed")}
        writing={held.includes("saving")}
      />
      <div className="flex flex-wrap items-start justify-between gap-4">
        <Button asChild variant="ghost" size="sm" className="-ms-2 mb-2">
          <Link
            to="/ledger/$ledgerOwner/$ledgerName/link"
            params={{ ledgerOwner, ledgerName }}
          >
            <ChevronLeft className="me-1 h-4 w-4 rtl:rotate-180" aria-hidden />
            {t("plaid.pageTitle")}
          </Link>
        </Button>
        <ConnectBankButton
          ledgerId={ledgerId}
          hasConnections={items.length > 0}
          reading={reading}
        />
      </div>

      <Separator />

      <h2 className="text-xl font-semibold">
        {t("plaid.management.connectionsTitle")}
      </h2>
      {items.length === 0 ? (
        <NoConnectionsState />
      ) : (
        <div className="space-y-8">
          {items.map((item) => (
            <BankItem
              key={item.id}
              item={item}
              ledgerId={ledgerId}
              onDraftChange={onDraftChange}
            />
          ))}
        </div>
      )}
    </div>
  );
}
