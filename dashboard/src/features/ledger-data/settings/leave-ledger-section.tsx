import { useEffect, useState } from "react";
import { useNavigate, useRouter } from "@tanstack/react-router";
import { useApolloClient, useMutation, useQuery } from "@apollo/client/react";
import { LogOut } from "lucide-react";
import { toast } from "sonner";
import { Alert, AlertDescription } from "@/common/components/ui/alert";
import { Button } from "@/common/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/common/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/common/components/ui/dialog";
import { onCacheClear } from "@/common/hooks/use-apollo-cache";
import { useIsAuthenticated } from "@/common/hooks/use-is-authenticated";
import { isLedgerOwnerName } from "@/common/hooks/use-is-ledger-owner";
import { usePendingAction } from "@/common/hooks/use-pending-action";
import { useTranslations } from "@/common/hooks/use-translations";
import { useErrorMessage } from "@/common/lib/errors/error-message";
import { decodeLedgerId } from "@/common/lib/utils/encode";
import {
  GetCurrentUserDocument,
  LeaveLedgerDocument,
  PreviewLeaveLedgerDocument,
  type GetLedgerQuery,
} from "@/graphql/definitions";

function LeaveLedgerCard({ ledgerId }: { ledgerId: string }) {
  const { t } = useTranslations();
  const { ledgerName } = decodeLedgerId(ledgerId);
  const formatError = useErrorMessage();
  const client = useApolloClient();
  const router = useRouter();
  const navigate = useNavigate();
  const [leave] = useMutation(LeaveLedgerDocument);
  const [open, setOpen] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const { run, pending } = usePendingAction();

  const confirm = () => {
    void run(async () => {
      setFailure(null);
      try {
        const { data } = await leave({ variables: { ledgerId } });
        if (!data?.leaveLedger.success) {
          setFailure(
            data?.leaveLedger.message || t("collaboration.failedToLeaveLedger"),
          );
          return false;
        }
      } catch (error) {
        setFailure(formatError(error));
        return false;
      }

      // Cancel in-flight reads and discard cached data before the ledger list
      // opens. Refetching every watched query would reload the departed ledger.
      await client.clearStore();
      await navigate({ to: "/ledger", replace: true, ignoreBlocker: true });
      router.clearCache({
        filter: ({ params }) =>
          "ledgerOwner" in params &&
          "ledgerName" in params &&
          `${params.ledgerOwner}/${params.ledgerName}`.toLowerCase() ===
            ledgerId.toLowerCase(),
      });
      toast.success(t("collaboration.leftLedgerSuccess"));
      setOpen(false);
      return true;
    });
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>{t("collaboration.leaveLedger")}</h2>
        </CardTitle>
      </CardHeader>
      <CardContent>
        <Dialog
          open={open}
          onOpenChange={(next) => {
            if (pending) return;
            if (next) setFailure(null);
            setOpen(next);
          }}
        >
          <DialogTrigger asChild>
            <Button
              variant="outline"
              aria-label={t("collaboration.leaveLedgerNamed", {
                ledger: `\u2068${ledgerName}\u2069`,
              })}
            >
              <LogOut className="size-4" aria-hidden="true" />
              {t("collaboration.leaveLedger")}
            </Button>
          </DialogTrigger>
          <DialogContent busy={pending}>
            <DialogHeader>
              <DialogTitle>{t("collaboration.leaveLedger")}</DialogTitle>
              <DialogDescription>
                {t("collaboration.leaveLedgerConfirmation")}
              </DialogDescription>
            </DialogHeader>
            {failure && (
              <Alert variant="destructive">
                <AlertDescription>{failure}</AlertDescription>
              </Alert>
            )}
            <DialogFooter>
              <Button
                variant="outline"
                onClick={() => setOpen(false)}
                disabled={pending}
              >
                {t("common.cancel")}
              </Button>
              <Button variant="destructive" onClick={confirm} loading={pending}>
                {t("collaboration.confirmLeave")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </CardContent>
    </Card>
  );
}

function PublicReaderLeaveSection({ ledgerId }: { ledgerId: string }) {
  const [preview] = useMutation(PreviewLeaveLedgerDocument);
  const [canLeave, setCanLeave] = useState(false);

  useEffect(() => {
    let current = true;
    // Public pull access alone says nothing about membership. The server
    // authorizes this read-only preview under the same rule as a real leave.
    const ask = () =>
      void preview({ variables: { ledgerId } })
        .then(({ data }) => {
          if (current) {
            setCanLeave(
              data?.leaveLedger.success === true &&
                data.leaveLedger.dryRun === true,
            );
          }
        })
        .catch(() => undefined);
    ask();
    const stopRefreshing = onCacheClear(ask);
    return () => {
      current = false;
      stopRefreshing();
    };
  }, [ledgerId, preview]);

  return canLeave ? <LeaveLedgerCard ledgerId={ledgerId} /> : null;
}

export function LeaveLedgerSection({
  ledger,
  ledgerId,
}: {
  ledger: NonNullable<GetLedgerQuery["getLedger"]>;
  ledgerId: string;
}) {
  const signedIn = useIsAuthenticated();
  const { data } = useQuery(GetCurrentUserDocument, { skip: !signedIn });
  const username = data?.userProfile?.username;
  const { ledgerOwner } = decodeLedgerId(ledgerId);
  if (!signedIn || !username || isLedgerOwnerName(ledgerOwner, username))
    return null;

  const viewerLedger = `${username.toLowerCase()}:${ledgerId}`;
  if (
    ledger.permissions?.admin ||
    ledger.permissions?.push ||
    (ledger.private && ledger.permissions?.pull)
  ) {
    return <LeaveLedgerCard key={viewerLedger} ledgerId={ledgerId} />;
  }
  return ledger.private ? null : (
    <PublicReaderLeaveSection key={viewerLedger} ledgerId={ledgerId} />
  );
}
