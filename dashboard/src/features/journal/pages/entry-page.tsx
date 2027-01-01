import "../english";
import { useRef, useState } from "react";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { LedgerPage, LedgerPageHeading } from "@/common/components/ledger-page";
import { PageDraftGuard } from "@/common/components/page-draft-guard";
import { Button } from "@/common/components/ui/button";
import { useLedger } from "@/common/providers/ledger-provider";
import { useTranslations } from "@/common/hooks/use-translations";
import { createLedgerId } from "@/common/lib/utils/encode";
import { EntryContextPanel } from "@/features/journal/components/entry-context-panel";
import { useEntryLeaveQuestion } from "@/features/journal/hooks/use-entry-leave-question";

/**
 * Canonical destination for native Share/Copy entry URLs
 * (`/ledger/<owner>/<ledger>/entry/<hash>`). Reuses journal entry-context
 * presentation without paging the whole journal.
 */
export default function EntryPage() {
  const { t } = useTranslations();
  const navigate = useNavigate();
  const { ledgerOwner, ledgerName, entryHash } = useParams({
    from: "/ledger/$ledgerOwner/$ledgerName/entry/$entryHash",
  });
  const ledgerId = createLedgerId(ledgerOwner, ledgerName);
  const { ledgerName: ledgerDisplayName } = useLedger();

  // Unsaved source edits guard every exit from this page, as the panel over
  // the Journal does (w4/250). A save or delete in flight holds the page without
  // asking: its own exit (the saved entry's address, or the Journal after a
  // delete) is the one that leaves, so it never lands on a page or draft opened
  // after it (w4/m49).
  const [dirty, setDirty] = useState(false);
  const [writing, setWriting] = useState(false);
  const question = useEntryLeaveQuestion();
  const editorRegionRef = useRef<HTMLDivElement | null>(null);

  const journalHref = {
    to: "/ledger/$ledgerOwner/$ledgerName/journal" as const,
    params: { ledgerOwner, ledgerName },
  };

  return (
    <LedgerPage className="space-y-5 sm:space-y-6">
      <LedgerPageHeading
        title={t("journal.entryPageTitle")}
        description={t("journal.entryPageDescription", {
          ledgerName: ledgerDisplayName ?? ledgerName,
        })}
        actions={
          <Button
            variant="outline"
            size="sm"
            className="self-start sm:self-end"
            asChild
          >
            <Link {...journalHref}>
              <ArrowLeft className="me-2 h-4 w-4 rtl:rotate-180" />
              {t("journal.backToJournal")}
            </Link>
          </Button>
        }
      />

      <div
        ref={editorRegionRef}
        className="overflow-hidden rounded-xl border bg-card p-4 shadow-sm sm:p-6"
      >
        <EntryContextPanel
          key={`${ledgerId}:${entryHash}`}
          entryHash={entryHash}
          ledgerId={ledgerId}
          onDirtyChange={setDirty}
          onPendingChange={setWriting}
          // The saved source has a new hash; the old address no longer
          // names it. Move there as the save's own exit (w4/251).
          onSaved={async (savedHash) => {
            if (savedHash === entryHash) return;
            await navigate({
              to: "/ledger/$ledgerOwner/$ledgerName/entry/$entryHash",
              params: { ledgerOwner, ledgerName, entryHash: savedHash },
              replace: true,
              ignoreBlocker: true,
            });
          }}
          onDeleted={() =>
            void navigate({ ...journalHref, ignoreBlocker: true })
          }
        />
      </div>

      <PageDraftGuard
        dirty={dirty}
        writing={writing}
        question={question}
        editor={() =>
          editorRegionRef.current?.querySelector<HTMLElement>(
            "textarea, [role='textbox']",
          )
        }
      />
    </LedgerPage>
  );
}
