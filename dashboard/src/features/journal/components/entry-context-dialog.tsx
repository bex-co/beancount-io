import { useCallback, useId, useRef, useState, type RefObject } from "react";
import { VisuallyHidden } from "@radix-ui/react-visually-hidden";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/common/components/ui/dialog";
import { Button } from "@/common/components/ui/button";
import { Alert, AlertDescription } from "@/common/components/ui/alert";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/common/components/ui/table";
import { isJournalTransaction } from "@/common/types/journal";
import type {
  JournalDirectiveType,
  JournalTransaction,
} from "@/common/types/journal";
import { useTranslations } from "@/common/hooks/use-translations";
import { restoreFocusOnDialogClose } from "@/common/lib/focus/restore-focus-on-dialog-close";
import { Link, useBlocker, useRouter } from "@tanstack/react-router";
import { EntryContextPanel } from "@/features/journal/components/entry-context-panel";
import { hasActiveMonacoWidget } from "@/features/journal/components/entry-editor-escape";
import { LedgerAmount } from "@/common/components/ledger-amount";
import { useIsMobile } from "@/common/hooks/use-mobile";
import { JournalPostings } from "./journal-postings";
import { formatLedgerDate } from "@/common/lib/format/ledger-date";
import { directiveTypeLabel } from "@/common/lib/beancount/directive-type-label";
import { decodeLedgerId } from "@/common/lib/utils/encode";

interface EntryContextDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  entry: JournalDirectiveType | null;
  ledgerId: string;
  onSuccess?: () => void;
  /** Originating row/control that opened this dialog. */
  returnFocusRef?: RefObject<HTMLElement | null>;
  /** Used when the opener unmounts after a successful edit/delete. */
  fallbackFocusRef?: RefObject<HTMLElement | null>;
}

/**
 * Flags a report gives the entries it generates rather than reads from a
 * source directive. `P` comes from a `pad`; `S` and `C` are produced when an
 * account journal is clamped to a time range — the opening balance carried in,
 * and the conversion that clears the residual cost balance. None of those
 * exists in the ledger text, so its context read finds no source.
 *
 * The flag alone decides nothing: the API accepts any capital letter, so a
 * reader may write an `S` entry of their own, and it has a source to edit
 * (w5/1254). The read decides; the flag picks the explanation when it finds
 * no source. Any other flag keeps the read's own error.
 */
const GENERATED_FLAGS = {
  P: "journal.generatedEntryExplanation",
  S: "journal.generatedOpeningExplanation",
  C: "journal.generatedConversionExplanation",
} as const;

type GeneratedFlag = keyof typeof GENERATED_FLAGS;

/** Narrowed to transactions — only `JournalTransaction` carries `flag`. */
function mayBeGenerated(
  entry: JournalDirectiveType | null,
): entry is JournalTransaction & { flag: GeneratedFlag } {
  return (
    entry !== null &&
    "flag" in entry &&
    typeof entry.flag === "string" &&
    entry.flag in GENERATED_FLAGS
  );
}

/**
 * Read-only panel for a generated entry, built from the journal row the caller
 * already has. No source, edit, or delete actions exist for generated entries.
 * `postings` is off where the phone preview above already lists them.
 */
function GeneratedEntryPanel({
  entry,
  postings: showPostings,
}: {
  entry: JournalTransaction & { flag: GeneratedFlag };
  postings: boolean;
}) {
  const { t } = useTranslations();
  const postingsHeadingId = useId();
  const postings = entry.postings ?? [];
  return (
    <div className="space-y-4">
      <Alert>
        <AlertDescription>{t(GENERATED_FLAGS[entry.flag])}</AlertDescription>
      </Alert>
      <div className="space-y-1">
        <h3 className="text-sm font-semibold">
          {t("journal.generatedEntryTitle")}
        </h3>
        <div className="flex items-center gap-2 text-sm">
          <span className="text-muted-foreground">{t("journal.date")}</span>
          <span className="font-mono">{entry.date}</span>
        </div>
        <div className="flex items-center gap-2 text-sm">
          <span className="text-muted-foreground">
            {t("journal.narration")}
          </span>
          <span>{entry.narration || "—"}</span>
        </div>
      </div>
      {showPostings && (
        <div className="space-y-1">
          <h3 id={postingsHeadingId} className="text-sm font-semibold">
            {t("journal.postings")}
          </h3>
          <Table aria-labelledby={postingsHeadingId}>
            <TableHeader>
              <TableRow>
                <TableHead scope="col">{t("common.accountColumn")}</TableHead>
                <TableHead scope="col" className="text-end">
                  {t("journal.unitsHeader")}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {postings.map((posting, index) => (
                <TableRow
                  key={`${posting.account}-${index}`}
                  className="border-border"
                >
                  <TableCell className="font-mono text-sm py-2">
                    {posting.account}
                  </TableCell>
                  <TableCell className="font-mono text-sm text-end py-2">
                    {posting.units && (
                      <LedgerAmount
                        number={posting.units.number}
                        currency={posting.units.currency}
                      />
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}

/** Who or what the entry was, or its kind: the dialog's heading. */
function entryHeadline(
  entry: JournalDirectiveType | null,
  t: (key: string) => string,
): string {
  if (!entry) return "";
  const parts: string[] = [];
  if ("payee" in entry && entry.payee) parts.push(entry.payee);
  if ("narration" in entry && entry.narration) parts.push(entry.narration);
  return parts.length
    ? parts.join(" · ")
    : directiveTypeLabel(entry.directive_type, t);
}

/** The date, payee and narration a reader would recognise the entry by. */
function describeEntry(entry: JournalDirectiveType | null): string {
  if (!entry) return "";
  const parts = [entry.date];
  if ("payee" in entry && entry.payee) parts.push(entry.payee);
  if ("narration" in entry && entry.narration) parts.push(entry.narration);
  return parts.filter(Boolean).join(" · ");
}

function EntryPageActions({
  ledgerId,
  entryHash,
}: {
  ledgerId: string;
  entryHash: string;
}) {
  const { t } = useTranslations();
  const link = useRef<HTMLAnchorElement>(null);
  const [status, setStatus] = useState<{
    copied: boolean;
    count: number;
  }>();
  const { ledgerOwner, ledgerName } = decodeLedgerId(ledgerId);

  const copyLink = async () => {
    const url = link.current?.href;
    if (!url) return;
    let copied: boolean;
    try {
      await navigator.clipboard.writeText(url);
      copied = true;
    } catch {
      copied = false;
    }
    setStatus((previous) => ({ copied, count: (previous?.count ?? 0) + 1 }));
  };

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        asChild
        variant="outline"
        size="sm"
        className="pointer-coarse:min-h-11"
      >
        <Link
          ref={link}
          to="/ledger/$ledgerOwner/$ledgerName/entry/$entryHash"
          params={{ ledgerOwner, ledgerName, entryHash }}
          search={{ account: undefined, filter: undefined, time: undefined }}
        >
          {t("journal.openEntryPage")}
        </Link>
      </Button>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="pointer-coarse:min-h-11"
        onClick={() => void copyLink()}
      >
        {t("journal.copyLink")}
      </Button>
      <div role="status" className="text-sm text-muted-foreground">
        {status && (
          <span key={status.count}>
            {t(
              status.copied ? "common.copiedToClipboard" : "common.copyFailed",
            )}
          </span>
        )}
      </div>
    </div>
  );
}

/**
 * Dialog component for viewing and editing entry context
 * Shows location, content, and allows editing of entry source
 */
export function EntryContextDialog({
  open,
  onOpenChange,
  entry,
  ledgerId,
  onSuccess,
  returnFocusRef,
  fallbackFocusRef,
}: EntryContextDialogProps) {
  const { t, i18n } = useTranslations();
  // Below `md` the entry reads as postings first, its source behind a tap.
  const phonePreview = useIsMobile();
  const generatedEntry = mayBeGenerated(entry) ? entry : null;
  const entryHash = entry?.entry_hash ?? "";
  const skipFocusRestoreRef = useRef(false);
  const entryLabel = describeEntry(entry);
  // Unsaved source edits, and the exit waiting on "Discard" while they exist.
  // Clear the draft flag before an approved exit reaches the history guard.
  const dirtyRef = useRef(false);
  const setDirty = useCallback((value: boolean) => {
    dirtyRef.current = value;
  }, []);
  const [pendingLeave, setPendingLeave] = useState<(() => void) | null>(null);
  // A save or delete in flight holds the dialog: its completion closes the
  // draft it was sent from, never one opened after it (w4/m49).
  const [writing, setWriting] = useState(false);

  const requestLeave = (leave: () => void) => {
    if (writing) return;
    if (open && dirtyRef.current) setPendingLeave(() => leave);
    else leave();
  };

  // Router exits (Back, sidebar links) unmount this dialog's owner without
  // reaching requestLeave; EntryHistoryGuard below covers them (w4/1063).
  const router = useRouter({ warn: false });

  return (
    <Dialog
      open={open}
      // Close, Escape and an outside click all arrive here.
      onOpenChange={(next) =>
        next ? onOpenChange(true) : requestLeave(() => onOpenChange(false))
      }
    >
      <DialogContent
        // An active Monaco Find / Go to Line widget owns Escape: preventing
        // the dialog dismissal lets Monaco close the widget, and a later
        // bare Escape leaves through requestLeave as usual (w4/1062).
        onEscapeKeyDown={(event) => {
          const content = event.currentTarget as unknown as ParentNode | null;
          if (content && hasActiveMonacoWidget(content)) {
            event.preventDefault();
          }
        }}
        className="w-[95vw] sm:w-[90vw] md:min-w-[600px] md:max-w-2xl lg:min-w-[800px] lg:max-w-4xl max-h-[80vh] overflow-hidden flex flex-col"
        onCloseAutoFocus={(event) => {
          if (skipFocusRestoreRef.current) {
            skipFocusRestoreRef.current = false;
            event.preventDefault();
            return;
          }
          restoreFocusOnDialogClose(
            event,
            returnFocusRef?.current,
            fallbackFocusRef?.current,
          );
        }}
        // Without an entry there is nothing to describe; say so explicitly
        // rather than leave Radix pointing at a missing description.
        {...(entryLabel ? {} : { "aria-describedby": undefined })}
      >
        <EntryContextPanel
          key={`${ledgerId}:${entryHash}`}
          entryHash={entryHash}
          ledgerId={ledgerId}
          entry={entry}
          collapseSource={phonePreview}
          skip={!open || !entryHash}
          notFound={
            generatedEntry && (
              <GeneratedEntryPanel
                entry={generatedEntry}
                postings={!phonePreview}
              />
            )
          }
          onSourceNavigate={() => {
            skipFocusRestoreRef.current = true;
          }}
          onDirtyChange={setDirty}
          onPendingChange={setWriting}
          confirmLeave={requestLeave}
          onSuccess={() => {
            onOpenChange(false);
            onSuccess?.();
          }}
          renderLayout={(panel, hasEntryPage) => (
            <>
              <DialogHeader className="text-start">
                <DialogTitle className="text-lg leading-snug [overflow-wrap:anywhere]">
                  {entryHeadline(entry, t) || t("journal.entryContext")}
                </DialogTitle>
                {entry?.date && (
                  <p className="text-sm text-muted-foreground tabular-nums">
                    {formatLedgerDate(entry.date, i18n.language, {
                      dateStyle: "full",
                    }) ?? entry.date}
                  </p>
                )}
                {entryLabel && (
                  <VisuallyHidden>
                    <DialogDescription>
                      {t("journal.entryContextDescription", {
                        entry: entryLabel,
                      })}
                    </DialogDescription>
                  </VisuallyHidden>
                )}
                {router && hasEntryPage && (
                  <EntryPageActions ledgerId={ledgerId} entryHash={entryHash} />
                )}
              </DialogHeader>
              <div className="flex-1 overflow-y-auto">
                {phonePreview && entry && isJournalTransaction(entry) && (
                  // The phone preview shows the postings before the source.
                  <div className="mb-4 overflow-hidden rounded-lg border">
                    <JournalPostings
                      directive={entry}
                      showPostings
                      showMetadata
                      compact
                      card
                    />
                  </div>
                )}
                {panel}
              </div>
            </>
          )}
        />
        <Dialog
          open={pendingLeave !== null}
          onOpenChange={(next) => !next && setPendingLeave(null)}
        >
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>{t("journal.discardEntryEditTitle")}</DialogTitle>
              <DialogDescription>
                {t("journal.discardEntryEditDescription")}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter className="flex-col gap-2 sm:flex-row">
              <Button variant="outline" onClick={() => setPendingLeave(null)}>
                {t("journal.keepEditing")}
              </Button>
              <Button
                variant="destructive"
                onClick={() => {
                  const leave = pendingLeave;
                  setPendingLeave(null);
                  setDirty(false);
                  leave?.();
                }}
              >
                {t("journal.discardEntryEdit")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
        {router ? (
          <EntryHistoryGuard
            open={open}
            dirtyRef={dirtyRef}
            writing={writing}
            onDiscard={() => setDirty(false)}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

/**
 * Guards router exits from a dirty Entry Context draft the way the
 * standalone entry page does (w4/1063): a write in flight blocks silently,
 * a dirty draft asks Keep editing / Discard, and Discard completes exactly
 * the blocked navigation. Mounted only inside a router.
 */
function EntryHistoryGuard({
  open,
  dirtyRef,
  writing,
  onDiscard,
}: {
  open: boolean;
  dirtyRef: RefObject<boolean>;
  writing: boolean;
  onDiscard: () => void;
}) {
  const { t } = useTranslations();
  useBlocker({
    shouldBlockFn: () => open && writing,
    enableBeforeUnload: () => open && writing,
  });
  const blocker = useBlocker({
    shouldBlockFn: () => open && dirtyRef.current && !writing,
    enableBeforeUnload: () => open && dirtyRef.current && !writing,
    withResolver: true,
  });
  if (blocker.status !== "blocked") return null;
  return (
    <Dialog open onOpenChange={(next) => !next && blocker.reset?.()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("journal.discardEntryEditTitle")}</DialogTitle>
          <DialogDescription>
            {t("journal.discardEntryEditDescription")}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter className="flex-col gap-2 sm:flex-row">
          <Button variant="outline" onClick={() => blocker.reset?.()}>
            {t("journal.keepEditing")}
          </Button>
          <Button
            variant="destructive"
            onClick={() => {
              onDiscard();
              blocker.proceed?.();
            }}
          >
            {t("journal.discardEntryEdit")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
