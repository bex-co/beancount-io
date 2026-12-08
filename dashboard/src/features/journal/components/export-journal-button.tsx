import { Button } from "@/common/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/common/components/ui/dialog";
import { Download } from "lucide-react";
import { useState } from "react";
import { useLazyQuery } from "@apollo/client/react";
import {
  GetLedgerPlaintextJournalDocument,
  type GetLedgerPlaintextJournalQuery,
  type GetLedgerPlaintextJournalQueryVariables,
} from "@/graphql/definitions";
import { toast } from "sonner";
import { useTranslations } from "@/common/hooks/use-translations";
import { usePendingAction } from "@/common/hooks/use-pending-action";

interface ExportJournalButtonProps {
  ledgerId: string;
  account?: string | null;
  filter?: string | null;
  time?: string | null;
}

/**
 * Export journal button component
 * Downloads the journal as a beancount file
 */
export function ExportJournalButton({
  ledgerId,
  account,
  filter,
  time,
}: ExportJournalButtonProps) {
  const { t } = useTranslations();
  // The pending-action handback returns focus to Export after a failed
  // read, unless the reader deliberately moved elsewhere (w4/1082).
  const { run, pending: isExporting } = usePendingAction();
  const [isDialogOpen, setIsDialogOpen] = useState(false);

  // Every export reads the ledger as it is now: a cached copy would save
  // the first export's text again after another client changed the ledger
  // (w5/1292). `no-cache` rather than `network-only`, so the text is never
  // stored and a cache clear does not download it again unasked.
  const [getPlaintextJournal] = useLazyQuery<
    GetLedgerPlaintextJournalQuery,
    GetLedgerPlaintextJournalQueryVariables
  >(GetLedgerPlaintextJournalDocument, { fetchPolicy: "no-cache" });

  const doExport = async (): Promise<boolean | void> => {
    try {
      const { data } = await getPlaintextJournal({
        variables: {
          ledgerId,
          query: {
            account: account || undefined,
            filter: filter || undefined,
            time: time || undefined,
          },
        },
      });

      if (!data?.getLedgerPlaintextJournal?.content) {
        toast.error(t("journal.failedToExportJournal"));
        return;
      }

      // Create filename with timestamp
      const now = new Date();
      const timestamp = now.toISOString().replace(/[:.]/g, "-").slice(0, -1);
      const filename = `journal_${timestamp}.beancount`;

      // Create blob and download
      const blob = new Blob([data.getLedgerPlaintextJournal.content], {
        type: "text/plain",
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);

      toast.success(t("journal.journalExportedSuccess"));
      setIsDialogOpen(false);
      return true;
    } catch (error) {
      console.error("Failed to export journal:", error);
      toast.error(t("journal.failedToExportJournal"));
      return undefined;
    }
  };

  const handleExport = () => {
    void run(doExport);
  };

  return (
    <Dialog open={isDialogOpen} onOpenChange={setIsDialogOpen}>
      <DialogTrigger asChild>
        <Button
          variant="outline"
          className="flex items-center gap-2 pointer-coarse:h-11"
          disabled={isExporting}
          aria-label={
            isExporting ? t("journal.exporting") : t("journal.export")
          }
        >
          <Download className="h-4 w-4" />
          {/* Named at every width: a bare download arrow says less. */}
          <span>
            {isExporting ? t("journal.exporting") : t("journal.export")}
          </span>
        </Button>
      </DialogTrigger>

      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("journal.exportJournal")}</DialogTitle>
          <DialogDescription>
            {t("journal.downloadFilteredEntries")}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => setIsDialogOpen(false)}
            className="pointer-coarse:h-11"
            disabled={isExporting}
          >
            {t("common.cancel")}
          </Button>
          <Button
            onClick={handleExport}
            loading={isExporting}
            className="pointer-coarse:h-11"
          >
            {t("journal.export")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
