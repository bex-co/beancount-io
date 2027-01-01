import "../../english";
import { useCallback, useEffect, useRef, useState } from "react";
import { Building2, ChevronLeft, Loader2, Plus } from "lucide-react";
import { Link, useParams } from "@tanstack/react-router";
import { Button } from "@/common/components/ui/button";
import { isDraftSessionError } from "@/common/apollo/links/auth-error-link";
import { Card, CardContent } from "@/common/components/ui/card";
import { DraftSessionNotice } from "@/common/components/draft-session-notice";
import { PageDraftGuard } from "@/common/components/page-draft-guard";
import { Separator } from "@/common/components/ui/separator";
import { useTranslations } from "@/common/hooks/use-translations";
import { useDraftSignInRequired } from "@/common/lib/auth/draft-session";
import { usePlaidConnection } from "../plaid-settings/hooks/use-plaid-connection";
import type { MappingDraft } from "./components/account-mapping-form";
import { BankItem } from "./components/bank-item";
import { PlaidItemsView, PlaidPage } from "../../components/plaid-states";
import { wasBankDisconnected } from "../../hooks/use-plaid-accounts";
import { useReturnedFocus } from "@/common/hooks/use-returned-focus";
import { useRevealedNotice } from "../../hooks/use-revealed-notice";
import type { PlaidItem } from "../../types";
import { createLedgerId, decodeLedgerId } from "@/common/lib/utils/encode";

function ConnectBankButton({
  ledgerId,
  hasConnections,
  reading,
  onSignInAsked,
}: {
  ledgerId: string;
  hasConnections: boolean;
  /** The list is being read, and may hold the bank connected a moment ago. */
  reading: boolean;
  /** The session had ended. Shows the request to sign in beside this button. */
  onSignInAsked: (button: Element) => void;
}) {
  const { t } = useTranslations();
  const button = useRef<HTMLButtonElement>(null);
  const connected = useRef<string>(undefined);
  const { connect, isLoading, isSuccess, loadingMessage } = usePlaidConnection({
    ledgerId,
    onSuccess: (itemId) => {
      connected.current = itemId;
    },
    askToSignIn: (failure) => {
      // Once the page was left, the toast says that the bank was not connected.
      if (!button.current || !isDraftSessionError(failure)) return false;
      onSignInAsked(button.current);
      return true;
    },
  });
  const locked = isLoading || isSuccess || reading;
  useReturnedFocus(button, isLoading, locked);

  // Leads to the new bank, which may be far below the screen, once the list
  // holds it. Like the focus above, which it takes on from there, it leaves a
  // reader alone who has moved on (w31-routine/745).
  useEffect(() => {
    if (locked || !connected.current) return;
    const bank = document.getElementById(`bank-${connected.current}`);
    if (!bank) return;
    connected.current = undefined;
    if (!document.activeElement?.contains(button.current)) return;
    bank.focus({ preventScroll: true });
    bank.closest("[role=group]")?.scrollIntoView({ block: "nearest" });
  }, [locked]);

  return (
    <Button
      ref={button}
      onClick={connect}
      disabled={locked}
      variant="outline"
      size="default"
    >
      {isLoading ? (
        <>
          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          {loadingMessage}
        </>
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
        <PlaidItemsView ledgerId={ledgerId} showsSyncs>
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
  const signInRequired = useDraftSignInRequired();
  const { noticeRef, asked, reveal } = useRevealedNotice();

  // A bank that was disconnected takes the focus with it, unless the reader
  // has moved on. It goes to the name of the next bank, or of the one before
  // when that was the last (w31-routine/715).
  const heading = useRef<HTMLHeadingElement>(null);
  const shown = useRef(items);
  useEffect(() => {
    const gone = shown.current.findIndex(({ id }) => wasBankDisconnected(id));
    shown.current = items;
    if (gone === -1 || document.activeElement !== document.body) return;
    const next = items.at(Math.min(gone, items.length - 1));
    const target = next && document.getElementById(`bank-${next.id}`);
    (target ?? heading.current)?.focus();
  }, [items]);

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
          onSignInAsked={reveal}
        />
      </div>
      {/* For Connect, which is far from the draft and its own notice. */}
      {asked && signInRequired && (
        <div ref={noticeRef}>
          <DraftSessionNotice />
        </div>
      )}

      <Separator />

      <h2 ref={heading} tabIndex={-1} className="text-xl font-semibold">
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
