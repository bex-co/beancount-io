import {
  type Ref,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  Building2,
  CheckCircle2,
  AlertCircle,
  Trash2,
  Loader2,
  Clock,
  Calendar,
  PlugZap,
  SlidersHorizontal,
} from "lucide-react";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/common/components/ui/card";
import { Badge } from "@/common/components/ui/badge";
import { Button } from "@/common/components/ui/button";
import { Separator } from "@/common/components/ui/separator";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/common/components/ui/alert-dialog";
import { BanksElsewhere } from "@/common/components/banks-elsewhere";
import { isDraftSessionError } from "@/common/apollo/links/auth-error-link";
import { usePendingAction } from "@/common/hooks/use-pending-action";
import { useToast } from "@/common/hooks/use-toast";
import { useTranslations } from "@/common/hooks/use-translations";
import { cn } from "@/common/lib/utils/utils";
import {
  useFormatRelativeTime,
  useHydratedTime,
} from "@/common/hooks/use-date-locale";
import {
  useDisconnectImpact,
  useRefreshBankLists,
  useUnlinkItem,
} from "../../../hooks/use-plaid-accounts";
import { useReturnedFocus } from "@/common/hooks/use-returned-focus";
import { usePlaidReauth } from "../../plaid-settings/hooks/use-plaid-reauth";
import { usePlaidManageAccounts } from "../../plaid-settings/hooks/use-plaid-manage-accounts";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/common/components/ui/tooltip";
import {
  AccountMappingForm,
  type MappingDraft,
  type MappingFormHandle,
} from "./account-mapping-form";
import { isBankConnectionEnded } from "../../../utils/bank-refusal-reason";
import type { PlaidItem } from "../../../types";

/** A label longer than the card takes a second line, as on a phone in German. */
const WRAPS = "h-auto min-h-8 max-w-full py-1 whitespace-normal";

export interface BankItemHandle {
  /** Brings the card into view and does what its Reconnect does. */
  reconnect: () => void;
}

interface BankItemProps {
  ref?: Ref<BankItemHandle>;
  item: PlaidItem;
  ledgerId: string;
  onDraftChange?: (itemId: string, draft: MappingDraft) => void;
}

/** What a disconnect deletes, what stays, and where else the bank may stop. */
function DisconnectDescription({
  item: { id, institutionName },
}: Pick<BankItemProps, "item">) {
  const { t } = useTranslations();
  const impact = useDisconnectImpact(id);
  const count = impact?.waitingTransactions;
  const alsoConnectedTo = impact?.alsoConnectedTo;
  return (
    <AlertDialogDescription asChild>
      <div aria-live="polite" className="space-y-2">
        <p>
          {count == null
            ? t("plaid.institutionDetail.disconnectDescription", {
                institutionName,
              })
            : count === 0
              ? t("plaid.institutionDetail.disconnectDescriptionNoneWaiting", {
                  institutionName,
                })
              : t("plaid.institutionDetail.disconnectDescriptionWaiting", {
                  institutionName,
                  count,
                })}
        </p>
        {alsoConnectedTo?.length ? (
          <BanksElsewhere banks={[{ institutionName, alsoConnectedTo }]} />
        ) : null}
      </div>
    </AlertDialogDescription>
  );
}

export function BankItem({
  ref,
  item,
  ledgerId,
  onDraftChange,
}: BankItemProps) {
  const { t } = useTranslations();
  const { exactTime } = useHydratedTime();
  const formatRelativeTime = useFormatRelativeTime();
  const { toast } = useToast();
  const { unlinkItem } = useUnlinkItem();
  const { run: runUnlink, pending: unlinking } = usePendingAction();
  const card = useRef<HTMLDivElement>(null);
  const name = useRef<HTMLDivElement>(null);
  const reconnectButton = useRef<HTMLButtonElement>(null);
  const manageButton = useRef<HTMLButtonElement>(null);
  const disconnectButton = useRef<HTMLButtonElement>(null);
  const form = useRef<MappingFormHandle>(null);
  const refreshBankLists = useRefreshBankLists();

  /** Shows the request to sign in again when that is why an action on this bank
   * failed. Once the page was left there is none that is about this bank. */
  const askToSignIn = (failure: unknown) => {
    // The server has marked the bank, and its card says what to do.
    if (isBankConnectionEnded(failure)) void refreshBankLists();
    if (!card.current || !isDraftSessionError(failure)) return false;
    form.current?.askToSignIn(card.current);
    return true;
  };

  // Until the page is opened again, Reconnect is not offered any more: Plaid has
  // said that it no longer supports the bank (w31-routine/774).
  const [isUnsupported, setIsUnsupported] = useState(false);

  // Reauthentication hook
  const { reconnect, isLoading: isReconnecting } = usePlaidReauth({
    itemId: item.id,
    ledgerId,
    askToSignIn,
    onUnsupported: () => setIsUnsupported(true),
    onSuccess: () => {
      // Reconnect goes away with the new status, and the focus with it. After a
      // warning that is later, when the list has been read.
      const focused = document.activeElement;
      if (
        focused === reconnectButton.current ||
        focused?.contains(card.current)
      )
        name.current?.focus({ preventScroll: true });
      // Refresh items to get updated status
      return refreshBankLists();
    },
  });
  useReturnedFocus(reconnectButton, isReconnecting);

  // Add/remove accounts via Plaid's Account Select pane
  const { manageAccounts, isLoading: isManagingAccounts } =
    usePlaidManageAccounts({
      itemId: item.id,
      ledgerId,
      askToSignIn,
      onSuccess: () => refreshBankLists(),
    });
  useReturnedFocus(manageButton, isManagingAccounts);

  // The link token is created fine on a broken item, but the /accounts/get that
  // follows would fail. Reconnect sits right next to this button.
  const canManageAccounts = item.status === "active";

  // The list is also read again without a press of the reader's. When that takes
  // Reconnect away or locks Manage accounts, the bank's name takes the focus.
  const reconnectRef = useCallback((button: HTMLButtonElement | null) => {
    reconnectButton.current = button;
    return () => {
      if (document.activeElement === button)
        name.current?.focus({ preventScroll: true });
      reconnectButton.current = null;
    };
  }, []);
  useLayoutEffect(() => {
    if (!canManageAccounts && document.activeElement === manageButton.current)
      name.current?.focus({ preventScroll: true });
  }, [canManageAccounts]);

  // An active bank has a message only when Plaid has warned that its access
  // will end. Until then it syncs (w31-routine/755).
  const accessEndsSoon = item.status === "active" && Boolean(item.errorMessage);
  const needsSignIn = item.status === "requires_reauth" || accessEndsSoon;
  const cannotSignIn = needsSignIn && isUnsupported;
  // Shown like the banks that the server knows no sign-in to help.
  const status = cannotSignIn && !accessEndsSoon ? "disabled" : item.status;

  // Reconnect has gone away with the focus, as after one that worked.
  useEffect(() => {
    if (isUnsupported && document.activeElement?.contains(card.current))
      name.current?.focus({ preventScroll: true });
  }, [isUnsupported]);

  useImperativeHandle(ref, () => ({
    reconnect: () => {
      (reconnectButton.current ?? name.current)?.focus({ preventScroll: true });
      card.current?.scrollIntoView({ block: "nearest" });
      void reconnect();
    },
  }));

  const handleUnlink = async () => {
    try {
      await unlinkItem(ledgerId, item.id);
      toast({
        title: t("plaid.institutionDetail.toast.bankDisconnected"),
        description: t(
          "plaid.institutionDetail.toast.bankDisconnectedDescription",
          {
            institutionName: item.institutionName,
          },
        ),
      });
      return true;
    } catch (error) {
      if (askToSignIn(error)) return;
      toast({
        title: t("plaid.institutionDetail.toast.error"),
        description: t("plaid.institutionDetail.toast.disconnectError"),
        variant: "destructive",
      });
    }
  };

  return (
    <Card
      ref={card}
      role="group"
      aria-labelledby={`bank-${item.id}`}
      tabIndex={-1}
      className="outline-none"
    >
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <CardTitle
            ref={name}
            id={`bank-${item.id}`}
            tabIndex={-1}
            className="flex items-center gap-2"
          >
            <Building2 className="h-5 w-5 shrink-0" />
            {item.institutionName}
          </CardTitle>
          <div className="max-w-full shrink-0">
            {status === "active" && (
              <Badge variant="secondary">
                <CheckCircle2 className="h-3 w-3 mr-1" />
                {t("plaid.bankAccount.status.active")}
              </Badge>
            )}
            {status === "requires_reauth" && (
              <Badge
                variant="destructive"
                className="max-w-full whitespace-normal"
              >
                <AlertCircle className="h-3 w-3 mr-1" />
                {t("plaid.bankAccount.status.reauthRequired")}
              </Badge>
            )}
            {status === "disabled" && (
              <Badge
                variant="outline"
                className="bg-muted text-muted-foreground"
              >
                {t("plaid.bankAccount.status.disabled")}
              </Badge>
            )}
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        <div className="space-y-2">
          <div className="flex flex-wrap justify-between gap-x-4 gap-y-3">
            <div className="flex flex-col gap-1.5 text-xs text-muted-foreground">
              <div className="flex items-start gap-2">
                <Calendar className="mt-0.5 h-3 w-3 shrink-0" />
                <span>
                  {t("plaid.bankAccount.linkedOn", {
                    // Localized: a fixed "MMM d, yyyy" read "Feb 13, 2026"
                    // in every language (w0/048).
                    date: exactTime(new Date(item.createdAt), {
                      dateStyle: "medium",
                    }),
                  })}
                </span>
              </div>
              {item.lastSync && (
                <div className="flex items-start gap-2">
                  <Clock className="mt-0.5 h-3 w-3 shrink-0" />
                  <div className="flex flex-wrap gap-x-2">
                    <span>
                      {t("plaid.institutionDetail.lastSynced")}{" "}
                      {formatRelativeTime(new Date(item.lastSync.timestamp))}
                    </span>
                    {item.lastSync.status === "success" && (
                      <span className="font-medium">
                        •{" "}
                        {t("plaid.institutionDetail.transactionsCount", {
                          count: item.lastSync.transactionsAdded || 0,
                        })}
                      </span>
                    )}
                    {item.lastSync.status === "failed" && (
                      <span className="text-destructive font-medium">
                        • {t("plaid.institutionDetail.syncFailed")}
                      </span>
                    )}
                  </div>
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {needsSignIn && !cannotSignIn && (
                <Button
                  ref={reconnectRef}
                  size="sm"
                  variant="default"
                  className={WRAPS}
                  onClick={() => void reconnect()}
                  disabled={isReconnecting}
                >
                  {isReconnecting ? (
                    <>
                      <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />
                      {t("plaid.institutionDetail.reconnecting")}
                    </>
                  ) : (
                    <>
                      <PlugZap className="mr-2 h-3.5 w-3.5" />
                      {t("plaid.institutionDetail.reconnectBank")}
                    </>
                  )}
                </Button>
              )}

              <Tooltip>
                <TooltipTrigger asChild>
                  {/* Wrapper keeps the tooltip reachable while the button is disabled */}
                  <span className="inline-flex max-w-full">
                    <Button
                      ref={manageButton}
                      size="sm"
                      variant="outline"
                      className={WRAPS}
                      onClick={() => void manageAccounts()}
                      disabled={isManagingAccounts || !canManageAccounts}
                    >
                      {isManagingAccounts ? (
                        <>
                          <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />
                          {t("plaid.accountMapping.manageAccountsLoading")}
                        </>
                      ) : (
                        <>
                          <SlidersHorizontal className="mr-2 h-3.5 w-3.5" />
                          {t("plaid.accountMapping.manageAccounts")}
                        </>
                      )}
                    </Button>
                  </span>
                </TooltipTrigger>
                {/* Nothing reconnects a disabled bank; its message says so. */}
                {status !== "disabled" && (
                  <TooltipContent>
                    {canManageAccounts
                      ? t("plaid.accountMapping.manageAccountsHint")
                      : t("plaid.accountMapping.manageAccountsRequiresReauth")}
                  </TooltipContent>
                )}
              </Tooltip>

              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button
                    ref={disconnectButton}
                    size="sm"
                    variant="outline"
                    className={WRAPS}
                    disabled={unlinking}
                  >
                    {unlinking ? (
                      <>
                        <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />
                        {t("plaid.institutionDetail.disconnecting")}
                      </>
                    ) : (
                      <>
                        <Trash2 className="mr-2 h-3.5 w-3.5" />
                        {t("plaid.institutionDetail.disconnect")}
                      </>
                    )}
                  </Button>
                </AlertDialogTrigger>
                <AlertDialogContent
                  onCloseAutoFocus={(event) => {
                    // Locked until the server has answered: the bank holds the focus.
                    if (!disconnectButton.current?.disabled) return;
                    event.preventDefault();
                    card.current?.focus({ preventScroll: true });
                  }}
                >
                  <AlertDialogHeader>
                    <AlertDialogTitle>
                      {t("plaid.institutionDetail.disconnectTitle")}
                    </AlertDialogTitle>
                    <DisconnectDescription item={item} />
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel disabled={unlinking}>
                      {t("plaid.institutionDetail.cancel")}
                    </AlertDialogCancel>
                    <AlertDialogAction
                      onClick={() =>
                        void runUnlink(handleUnlink, disconnectButton.current)
                      }
                      disabled={unlinking}
                      className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                    >
                      {unlinking ? (
                        <>
                          <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />
                          {t("plaid.institutionDetail.disconnecting")}
                        </>
                      ) : (
                        t("plaid.institutionDetail.disconnect")
                      )}
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            </div>
          </div>

          {(item.errorMessage || cannotSignIn) && (
            <div
              className={cn(
                "flex items-start gap-2 text-sm",
                accessEndsSoon
                  ? "text-amber-700 dark:text-amber-400"
                  : "text-destructive",
              )}
            >
              <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" />
              <span>
                {cannotSignIn
                  ? t("plaid.institutionDetail.reconnectUnsupported")
                  : accessEndsSoon
                    ? t("plaid.institutionDetail.accessEndsSoon")
                    : item.errorMessage}
              </span>
            </div>
          )}
        </div>

        <Separator />

        <AccountMappingForm
          ref={form}
          itemId={item.id}
          ledgerId={ledgerId}
          onManageAccounts={
            canManageAccounts ? () => void manageAccounts() : undefined
          }
          onDraftChange={onDraftChange}
        />
      </CardContent>
    </Card>
  );
}
