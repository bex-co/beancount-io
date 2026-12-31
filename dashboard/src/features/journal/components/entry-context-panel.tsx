import { useState, useEffect, useId, useRef, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery, useMutation } from "@apollo/client/react";
import { useEntrySourceWrite } from "@/common/lib/entry-write/entry-source-write";
import { CombinedGraphQLErrors } from "@apollo/client/errors";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/common/components/ui/alert-dialog";
import { Button } from "@/common/components/ui/button";
import { Card, CardContent } from "@/common/components/ui/card";
import { Alert, AlertDescription } from "@/common/components/ui/alert";
import { Amount } from "@/common/components/amount";
import { AccountPath } from "@/common/components/account-name";
import { LedgerAmount } from "@/common/components/ledger-amount";
import {
  hasLoneCarriageReturn,
  isSameEntryText,
  servedEntryText,
} from "@/common/lib/beancount/served-entry-text";
import { formatDerivedIsoDecimal } from "@/common/lib/format/format-derived-decimal";
import { useFormatLedgerNumber } from "@/common/hooks/use-format-ledger-number";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/common/components/ui/table";
import { Loader2, Trash2, Save, ChevronDown, Code2 } from "lucide-react";
import { MonacoEditor as Editor } from "@/common/components/monaco-editor";
import {
  GetLedgerEntryContextDocument,
  DeleteLedgerEntrySourceSliceDocument,
  UpdateLedgerEntrySourceSliceDocument,
  type DeleteLedgerEntrySourceSliceMutation,
  type DeleteLedgerEntrySourceSliceMutationVariables,
  type UpdateLedgerEntrySourceSliceMutation,
  type UpdateLedgerEntrySourceSliceMutationVariables,
  type GetLedgerEntryContextQuery,
} from "@/graphql/definitions";
import type { JournalDirectiveType } from "@/common/types/journal";
import { useLedgerWriteRefresh } from "@/common/hooks/use-apollo-cache";
import { registerBeancountLanguage } from "@/common/lib/editor/monaco-beancount-language-vscode";
import { useBeancountEditorTheme } from "@/common/lib/editor/beancount-editor-theme";
import { cn } from "@/common/lib/utils/utils";
import { toast } from "sonner";
import { useTranslations } from "@/common/hooks/use-translations";
import { DraftSessionNotice } from "@/common/components/draft-session-notice";
import { isDraftSessionError } from "@/common/apollo/links/auth-error-link";
import { useQueryRetry } from "@/common/hooks/use-query-retry";
import {
  getErrorMessageKey,
  useErrorMessage,
} from "@/common/lib/errors/error-message";
import { useIsMobile } from "@/common/hooks/use-mobile";
import { usePostingWrap } from "@/common/hooks/use-posting-wrap";
import { useFileNavigate } from "@/common/hooks/use-file-navigate";
import { isPlainClick } from "@/common/lib/navigation/is-plain-click";
import { useWriteOutcome } from "@/common/hooks/use-write-outcome";
import { useLedgerPermission } from "@/common/hooks/use-ledger-permission";
import { usePendingAction } from "@/common/hooks/use-pending-action";
import { useRefreshFailedToast } from "@/common/hooks/use-refresh-failed-toast";
import { restoreFocusOnDialogClose } from "@/common/lib/focus/restore-focus-on-dialog-close";
import { readEntrySourceLocation } from "@/features/journal/lib/entry-source-location";
import { decodeLedgerId } from "@/common/lib/utils/encode";
import { formatLedgerDate } from "@/common/lib/format/ledger-date";
import { getSingleEntryRefusal } from "@/features/journal/lib/single-entry-refusal";
import {
  readEntryBalances,
  type EntryBalanceAmount,
} from "@/features/journal/lib/entry-context-balances";

export interface EntryContextPanelProps {
  entryHash: string;
  ledgerId: string;
  /** Optional journal row — used only for delete confirmation labels. */
  entry?: JournalDirectiveType | null;
  /** Skip the context query (e.g. dialog closed). */
  skip?: boolean;
  onSuccess?: () => void;
  /** After a successful delete, before `onSuccess` (page navigates away). */
  onDeleted?: () => void;
  /**
   * After a successful save, with the entry's identity as saved — a changed
   * source gets a new hash. Awaited before the cache is cleared, so an owner
   * addressing the entry by hash can move to the new one first (w4/251).
   */
  onSaved?: (entryHash: string) => void | Promise<void>;
  /**
   * Fired immediately before navigating to the entry source file so the
   * owning dialog can skip opener focus restoration.
   */
  onSourceNavigate?: () => void;
  /** Told whenever the source editor gains or loses unsaved changes. */
  onDirtyChange?: (dirty: boolean) => void;
  /**
   * Told while a save or delete is in flight, so an owner can hold its
   * dismissal: the write's completion closes the draft it was sent from.
   */
  onPendingChange?: (pending: boolean) => void;
  /**
   * Asked before leaving for the source file; calls `proceed` when it may
   * go, so an owner can confirm discarding unsaved changes first.
   */
  confirmLeave?: (proceed: () => void) => void;
  /**
   * Keep the source editor behind an "Edit source" disclosure: a phone shows
   * the entry's postings above it instead, and a raw editor that narrow is
   * for editing, not reading.
   */
  collapseSource?: boolean;
  /**
   * The fallback summary when a report-generated row's source is unavailable.
   */
  notFound?: ReactNode;
  /** Lets the dialog place its header and preview around the panel's read. */
  renderLayout?: (panel: ReactNode, hasEntryPage: boolean) => ReactNode;
}

function hasErrorCode(error: unknown, codes: readonly string[]): boolean {
  return (
    CombinedGraphQLErrors.is(error) &&
    error.errors.some((item) => codes.includes(String(item.extensions?.code)))
  );
}

/** A save that missed because the entry changed or vanished since loading. */
function isStaleEntry(error: unknown): boolean {
  return hasErrorCode(error, ["NOT_FOUND", "CONFLICT"]);
}

/**
 * A read that found no source text for the entry. A ledger with a plugin
 * that rewrites entries words that as a refusal, since the entry may be one
 * the plugin made.
 */
function foundNoSource(error: unknown): boolean {
  return hasErrorCode(error, ["NOT_FOUND", "OPERATION_NOT_ALLOWED"]);
}

function EntryContextLoading() {
  const { t } = useTranslations();
  return (
    <div className="flex items-center justify-center py-8">
      <Loader2 className="h-6 w-6 animate-spin" />
      <span className="ml-2">{t("journal.loadingEntryContext")}</span>
    </div>
  );
}

function EntryContextError({
  error,
  onRetry,
  retrying,
}: {
  error: Error;
  onRetry: () => void;
  retrying: boolean;
}) {
  const { t } = useTranslations();
  return (
    <Alert variant="destructive">
      <AlertDescription className="gap-3">
        <p>{t(getErrorMessageKey(error))}</p>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={onRetry}
          loading={retrying}
        >
          {t("common.tryAgain")}
        </Button>
      </AlertDescription>
    </Alert>
  );
}

/**
 * A document the ledger's documents folder supplies has no line in its files,
 * so there is no text to edit or delete: it shows what it is and opens its
 * file (w5/m15). Asking for its text answered "not found", with a Try Again
 * that could never succeed.
 */
function DiscoveredDocument({
  entry,
  file,
  ledgerId,
  onNavigate,
}: {
  entry: Record<string, unknown>;
  file: string;
  ledgerId: string;
  onNavigate?: () => void;
}) {
  const { t, i18n } = useTranslations();
  const { ledgerOwner, ledgerName } = decodeLedgerId(ledgerId);
  const date = typeof entry.date === "string" ? entry.date : null;
  const account = typeof entry.account === "string" ? entry.account : null;
  return (
    <div className="space-y-4" data-testid="entry-discovered-document">
      <Alert>
        <AlertDescription>
          {t("journal.discoveredDocumentExplanation")}
        </AlertDescription>
      </Alert>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">
        {date && (
          <>
            <dt className="font-medium">{t("journal.date")}</dt>
            <dd className="tabular-nums">
              {formatLedgerDate(date, i18n.language, { dateStyle: "long" }) ??
                date}
            </dd>
          </>
        )}
        {account && (
          <>
            <dt className="font-medium">{t("common.accountColumn")}</dt>
            <dd translate="no" className="font-mono break-all">
              {account}
            </dd>
          </>
        )}
        <dt className="font-medium">{t("journal.discoveredDocumentFile")}</dt>
        <dd className="min-w-0">
          <Link
            to="/ledger/$ledgerOwner/$ledgerName/files/blob/$branch/$"
            params={{ ledgerOwner, ledgerName, branch: "main", _splat: file }}
            dir="auto"
            aria-label={t("journal.openDocumentInFiles", { file })}
            className="block w-fit max-w-full rounded-sm font-mono text-primary underline underline-offset-2 [overflow-wrap:anywhere] hover:text-primary/80 outline-none focus-visible:ring-2 focus-visible:ring-ring forced-colors:focus-visible:[outline-style:solid] forced-colors:focus-visible:outline-2 forced-colors:focus-visible:outline-offset-2 forced-colors:focus-visible:outline-[CanvasText]"
            onClick={() => onNavigate?.()}
          >
            {file}
          </Link>
        </dd>
      </dl>
    </div>
  );
}

/**
 * One account's balance: each currency or lot on its own line, since a lot
 * has commas of its own (`10 GLD {205.78 USD, 2016-05-05}`), in the reader's
 * separators. ISO quotients follow the Journal's display precision (w5/1631).
 */
function EntryBalanceAmounts({
  amounts,
}: {
  amounts: readonly EntryBalanceAmount[];
}) {
  const formatNumber = useFormatLedgerNumber();
  if (amounts.length === 0) return formatNumber(0);
  return amounts.map((amount, index) => {
    if ("text" in amount) {
      return (
        <Amount key={index} className="block">
          {amount.text}
        </Amount>
      );
    }
    if (!amount.cost) {
      return (
        <LedgerAmount
          key={index}
          className="block"
          number={formatDerivedIsoDecimal(amount.number, amount.currency)}
          currency={amount.currency}
        />
      );
    }
    return (
      <Amount key={index} className="block">
        <LedgerAmount
          number={formatDerivedIsoDecimal(amount.number, amount.currency)}
          currency={amount.currency}
        />
        {" {"}
        <LedgerAmount
          number={formatDerivedIsoDecimal(
            amount.cost.number,
            amount.cost.currency,
          )}
          currency={amount.cost.currency}
        />
        {`${amount.cost.rest}}`}
      </Amount>
    );
  });
}

/** Balances before or after the entry, one row per account it touches. */
function EntryBalancesTable({
  titleId,
  title,
  balances,
}: {
  titleId: string;
  title: string;
  balances: unknown;
}) {
  const { t } = useTranslations();
  return (
    <div>
      <div
        id={titleId}
        className="p-3 bg-muted/50 text-foreground font-medium text-sm"
      >
        {title}
      </div>
      <div className="bg-background">
        <Table aria-labelledby={titleId}>
          <TableHeader>
            <TableRow>
              <TableHead scope="col">{t("common.accountColumn")}</TableHead>
              <TableHead scope="col" className="text-end">
                {t("journal.balanceHeader")}
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {readEntryBalances(balances).map((balance) => (
              <TableRow key={balance.account} className="border-border">
                <TableCell className="font-mono text-sm py-2 align-top">
                  <AccountPath account={balance.account} />
                </TableCell>
                <TableCell className="font-mono text-sm text-end text-foreground py-2">
                  <EntryBalanceAmounts amounts={balance.amounts} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}

function EntryContextMain({
  data,
  onSave,
  onDelete,
  entryHash,
  entry,
  onGoToFile,
  canWrite,
  ledgerId,
  onDirtyChange,
  onPendingChange,
  collapseSource = false,
}: {
  ledgerId: string;
  collapseSource?: boolean;
  onDirtyChange?: (dirty: boolean) => void;
  onPendingChange?: (pending: boolean) => void;
  data: GetLedgerEntryContextQuery["getLedgerEntryContext"];
  entryHash: string;
  entry: JournalDirectiveType | null | undefined;
  onSave: (
    entryHash: string,
    newSource: string,
    sha256sum: string,
  ) => Promise<void>;
  onDelete: (entryHash: string, sha256sum: string) => Promise<void>;
  onGoToFile?: (filename: string, lineNumber: number) => void;
  canWrite: boolean;
}) {
  const { t } = useTranslations();
  const { ledgerOwner, ledgerName } = decodeLedgerId(ledgerId);
  const balancesRegionId = useId();
  const balancesBeforeTitleId = useId();
  const balancesAfterTitleId = useId();
  const [sourceText, setSourceText] = useState("");
  const [hasChanges, setHasChanges] = useState(false);
  const [originalSource, setOriginalSource] = useState("");
  // The version a draft was written against: a refresh does not move it, so
  // a save still refuses if the entry changed meanwhile (w4/979).
  const [baseSha, setBaseSha] = useState<string | null>(null);
  const edited = !isSameEntryText(sourceText, originalSource);
  const dirty = useRef(false);
  // Before the source effect below, so it reads this commit's state.
  useEffect(() => {
    dirty.current = edited;
  }, [edited]);
  const [isContextOpen, setIsContextOpen] = useState(false);
  // One save at a time. While it is in flight the source is read-only: the
  // request already holds its text, and an edit made now would be marked
  // saved without ever being sent (w4/m49).
  const { run: runSave, pending: isSaving } = usePendingAction();
  const { run: runDelete, pending: isDeleting } = usePendingAction();
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const deleteButtonRef = useRef<HTMLButtonElement>(null);
  const editorTheme = useBeancountEditorTheme();
  const isMobile = useIsMobile();
  const { wrapOptions, watchWidth } = usePostingWrap("beancount");
  const [editorHeight, setEditorHeight] = useState(isMobile ? 200 : 100);
  const [sourceOpen, setSourceOpen] = useState(!collapseSource);
  const location = readEntrySourceLocation(data?.entry);
  const locationLabel = location
    ? `${location.filename}:${location.lineno}`
    : null;
  // A price from a managed feed is not in the ledger's files: the ledger
  // refuses to edit or delete it, so the panel offers neither.
  const managedSource = data?.managed_source ?? null;
  // A copy a plugin or the pad pass made of another entry has no text of its
  // own: saving or deleting it acts on the source and every other copy, and a
  // Delete removed a whole amortize series (w21/874).
  const generatedFrom = data?.generated_from ?? null;
  // A plugin can copy a transaction flagged P. The source directive tells
  // us whether Beancount padded a balance, even with a legacy date spelling.
  const generatedByPad =
    generatedFrom !== null &&
    /^\d{4,}[-/]\d+[-/]\d+[ \t]+pad[ \t]+/u.test(data.slice);
  const editable = canWrite && managedSource === null && generatedFrom === null;

  // Every write clears the cache, so this entry's source can arrive again
  // while it is open. A clean editor takes it; an edited draft is kept.
  useEffect(() => {
    if (!data?.slice || dirty.current) return;
    const source = servedEntryText(data.slice);
    setSourceText(source);
    setOriginalSource(source);
    setBaseSha(data.sha256sum ?? null);
    setHasChanges(false);
  }, [data?.slice, data?.sha256sum]);

  useEffect(() => {
    setHasChanges(edited);
  }, [edited]);

  useEffect(() => {
    onDirtyChange?.(editable && hasChanges);
  }, [editable, hasChanges, onDirtyChange]);

  const pending = isSaving || isDeleting;
  const readOnly = !editable || pending;
  // The cleanup also runs when a panel unmounts mid-write, so it never
  // leaves its owner locked.
  useEffect(() => {
    if (!pending) return;
    onPendingChange?.(true);
    return () => onPendingChange?.(false);
  }, [pending, onPendingChange]);

  const handleSave = () => {
    if (!editable || !entryHash || !hasChanges) return;
    void runSave(async () => {
      try {
        await onSave(entryHash, sourceText, baseSha ?? data.sha256sum);
      } catch {
        // Error handling is done in the parent handler
        return false;
      }
      setOriginalSource(sourceText);
      return true;
    });
  };

  const handleConfirmDelete = () => {
    if (!editable || !entryHash || !data?.sha256sum) return;
    const { sha256sum } = data;
    void runDelete(async () => {
      try {
        await onDelete(entryHash, sha256sum);
      } catch (deleteError) {
        // A delete that missed because the entry changed or vanished would
        // miss again on every retry: close the confirmation, and the parent
        // says what happened (w5/1397). Any other failure keeps it open so
        // the user can retry or cancel; the parent reports the error.
        if (!isStaleEntry(deleteError)) return false;
      }
      setConfirmDeleteOpen(false);
      return true;
    });
  };

  const deleteTargetLabel = location
    ? `${location.filename}:${location.lineno}`
    : (entry?.date ?? entryHash);

  return (
    <div className="space-y-4">
      {generatedFrom && (
        <Alert data-testid="entry-generated-copy">
          <AlertDescription className="space-y-2">
            <p>
              {t(
                generatedByPad
                  ? "journal.generatedEntryExplanation"
                  : "journal.pluginCopyExplanation",
              )}
            </p>
            <Link
              className="underline"
              to="/ledger/$ledgerOwner/$ledgerName/entry/$entryHash"
              params={{
                ledgerOwner: ledgerId.split("/")[0] ?? "",
                ledgerName: ledgerId.split("/").slice(1).join("/"),
                entryHash: generatedFrom,
              }}
            >
              {t(
                generatedByPad ? "journal.openPad" : "journal.openSourceEntry",
              )}
            </Link>
          </AlertDescription>
        </Alert>
      )}
      {managedSource && (
        <Alert>
          <AlertDescription>
            {t("journal.managedPriceEntryExplanation", {
              source: managedSource,
            })}
          </AlertDescription>
        </Alert>
      )}
      <div className="flex items-center space-x-2">
        <span className="text-sm font-medium ">
          {t("journal.entryLocation")}
        </span>
        {managedSource ? (
          <code className="font-mono text-sm">{locationLabel}</code>
        ) : location && locationLabel ? (
          <Link
            to="/ledger/$ledgerOwner/$ledgerName/files/blob/$branch/$"
            params={{
              ledgerOwner,
              ledgerName,
              branch: "main",
              _splat: location.filename,
            }}
            search={{ editMode: canWrite, lineNumber: location.lineno }}
            preload={false}
            className="font-mono text-sm rounded underline cursor-pointer text-left outline-none focus-visible:ring-2 focus-visible:ring-ring forced-colors:focus-visible:[outline-style:solid] forced-colors:focus-visible:outline-2 forced-colors:focus-visible:outline-offset-2 forced-colors:focus-visible:outline-[CanvasText]"
            aria-label={t("journal.openEntrySource", {
              location: locationLabel,
            })}
            onClick={(event) => {
              if (!onGoToFile || !isPlainClick(event)) return;
              event.preventDefault();
              onGoToFile(location.filename, location.lineno);
            }}
          >
            <code className="pointer-events-none">{locationLabel}</code>
          </Link>
        ) : (
          <span className="text-sm text-muted-foreground">
            {t("journal.entryLocationUnavailable")}
          </span>
        )}
      </div>
      {data?.balances_before || data?.balances_after ? (
        <div className="w-full rounded-md overflow-hidden">
          <button
            type="button"
            className="flex w-full items-center justify-between p-2 bg-muted text-foreground cursor-pointer transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset forced-colors:focus-visible:[outline-style:solid] forced-colors:focus-visible:outline-2 forced-colors:focus-visible:-outline-offset-2 forced-colors:focus-visible:outline-[CanvasText]"
            aria-expanded={isContextOpen}
            aria-controls={balancesRegionId}
            onClick={() => setIsContextOpen(!isContextOpen)}
          >
            <span className="flex items-center gap-2">
              <ChevronDown
                className={cn(
                  "h-4 w-4 transition-transform",
                  isContextOpen ? "rotate-180" : "",
                )}
                aria-hidden="true"
              />
              <span className="font-semibold">{t("journal.entryContext")}</span>
            </span>
          </button>

          {isContextOpen ? (
            <div
              id={balancesRegionId}
              className="border border-t-0 border-border rounded-b-md overflow-hidden"
            >
              {data?.balances_before && (
                <EntryBalancesTable
                  titleId={balancesBeforeTitleId}
                  title={t("journal.balancesBeforeEntry")}
                  balances={data.balances_before}
                />
              )}
              {data?.balances_after && (
                <EntryBalancesTable
                  titleId={balancesAfterTitleId}
                  title={t("journal.balancesAfterEntry")}
                  balances={data.balances_after}
                />
              )}
            </div>
          ) : null}
        </div>
      ) : null}

      {!sourceOpen ? (
        <Button
          type="button"
          variant="outline"
          className="w-full pointer-coarse:h-11"
          aria-expanded={false}
          onClick={() => setSourceOpen(true)}
        >
          <Code2 className="h-4 w-4" aria-hidden="true" />
          {t("journal.editSource")}
        </Button>
      ) : (
        <Card>
          <CardContent className="p-0">
            <div
              style={{ height: editorHeight }}
              // Monaco's own keyboard button for iPads floated, unlabelled,
              // over the postings; tapping the editor raises the keyboard.
              className="[&_.iPadShowKeyboard]:!hidden"
            >
              <Editor
                ariaLabel={t("journal.entrySource")}
                height={editorHeight}
                // As tall as the entry, within bounds: a fixed box cut off a
                // phone's last line and scrolled a short entry's empty space.
                onMount={(editor, monaco) => {
                  watchWidth(editor, monaco);
                  // Text made narrower never makes the box shorter. Whole
                  // amounts can take more rows in a wider box; the scrollbar
                  // those rows bring to the page narrowed it, the rows went,
                  // the scrollbar went, and so on for ever.
                  const unmeasured = { width: 0, height: 0 };
                  let last = unmeasured;
                  let previous = unmeasured;
                  const fit = () => {
                    const { width } = editor.getLayoutInfo();
                    const height = Math.min(
                      Math.max(editor.getContentHeight(), 96),
                      420,
                    );
                    if (width !== last.width) previous = last;
                    last = { width, height };
                    setEditorHeight(
                      width < previous.width
                        ? Math.max(height, previous.height)
                        : height,
                    );
                  };
                  editor.onDidLayoutChange(fit);
                  editor.onDidContentSizeChange(fit);
                  editor.onDidChangeModelContent(() => {
                    last = unmeasured;
                    fit();
                  });
                  fit();
                }}
                language="beancount"
                value={sourceText}
                onChange={(value) => {
                  if (readOnly) return;
                  setSourceText(value || "");
                }}
                theme={editorTheme}
                beforeMount={(monaco) => {
                  registerBeancountLanguage(monaco);
                }}
                options={{
                  tabFocusMode: true,
                  minimap: { enabled: false },
                  scrollBeyondLastLine: false,
                  ...wrapOptions,
                  // A phone's width goes to the entry, not to the gutter.
                  lineNumbers: isMobile ? "off" : "on",
                  // No overview ruler: its cursor mark read as a stray dash at
                  // the editor's corner.
                  overviewRulerLanes: 0,
                  hideCursorInOverviewRuler: true,
                  overviewRulerBorder: false,
                  folding: !isMobile,
                  lineDecorationsWidth: isMobile ? 6 : 10,
                  // Room under the last line for the touch keyboard button
                  // Monaco places there on iOS, so it covers no text.
                  padding: { top: 8, bottom: isMobile ? 48 : 8 },
                  readOnly,
                }}
              />
            </div>
            {editable && hasLoneCarriageReturn(originalSource) && (
              <div className="p-2 text-sm text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-900/20">
                {t("journal.sourceCarriageReturn")}
              </div>
            )}
            {editable && hasChanges && (
              <div className="p-2 text-sm text-amber-600 bg-amber-50 dark:bg-amber-900/20">
                {t("journal.sourceModified")}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {editable && hasChanges && <DraftSessionNotice />}
      {editable ? (
        <div className="flex gap-2 justify-end">
          {/* Quieter than Save: deleting asks again, and should not be the
              loudest thing in the dialog. */}
          <Button
            ref={deleteButtonRef}
            variant="outline"
            className="text-destructive hover:bg-destructive/10 hover:text-destructive pointer-coarse:h-11"
            onClick={() => setConfirmDeleteOpen(true)}
            disabled={pending}
          >
            <Trash2 className="h-4 w-4 mr-2" />
            {t("common.delete")}
          </Button>
          <Button
            onClick={handleSave}
            disabled={!hasChanges || pending}
            // Grey, not a faded green: in the dark theme a faded primary
            // still read as a button to press.
            className="disabled:bg-muted disabled:text-muted-foreground disabled:opacity-100 disabled:shadow-none pointer-coarse:h-11"
          >
            {isSaving ? (
              <Loader2 className="h-4 w-4 mr-2 animate-spin" />
            ) : (
              <Save className="h-4 w-4 mr-2" />
            )}
            {t("common.save")}
          </Button>
        </div>
      ) : null}

      <AlertDialog
        open={confirmDeleteOpen}
        onOpenChange={(nextOpen) => {
          if (!nextOpen && isDeleting) return;
          setConfirmDeleteOpen(nextOpen);
        }}
      >
        <AlertDialogContent
          onCloseAutoFocus={(event) => {
            restoreFocusOnDialogClose(event, deleteButtonRef.current);
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>{t("journal.entryDeleteTitle")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("journal.entryDeleteDescription", {
                location: deleteTargetLabel,
              })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel
              disabled={isDeleting}
              className="pointer-coarse:h-11"
            >
              {t("journal.entryDeleteCancel")}
            </AlertDialogCancel>
            <Button
              variant="destructive"
              onClick={handleConfirmDelete}
              disabled={isDeleting}
              className="pointer-coarse:h-11"
            >
              {isDeleting ? (
                <Loader2 className="h-4 w-4 mr-2 animate-spin" />
              ) : (
                <Trash2 className="h-4 w-4 mr-2" />
              )}
              {t("journal.entryDeleteConfirm")}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/**
 * Authorized entry source context for a single hash. Callers should remount
 * (via `key`) when ledgerId or entryHash changes so a prior entry never
 * remains visible while the next request is in flight.
 */
export function EntryContextPanel({
  entryHash,
  ledgerId,
  entry,
  skip = false,
  onSuccess,
  onDeleted,
  onSourceNavigate,
  onDirtyChange,
  onPendingChange,
  confirmLeave,
  onSaved,
  collapseSource,
  notFound,
  renderLayout,
}: EntryContextPanelProps) {
  const { t } = useTranslations();
  const formatError = useErrorMessage();
  const fileNavigate = useFileNavigate();
  const clearCache = useLedgerWriteRefresh();
  const { canWrite } = useLedgerPermission();
  const writeOutcome = useWriteOutcome(ledgerId);
  /** The edit a save could not land because the entry changed elsewhere. */
  const [staleDraft, setStaleDraft] = useState<string | null>(null);
  /** A delete missed because the entry changed elsewhere. */
  const [staleDelete, setStaleDelete] = useState(false);
  const { data, loading, error, refetch } = useQuery(
    GetLedgerEntryContextDocument,
    {
      variables: {
        entryHash,
        ledgerId,
      },
      skip: skip || !entryHash || !ledgerId,
    },
  );
  useRefreshFailedToast(data ? error : undefined, () => void refetch(), {
    reading: loading && Boolean(data),
  });
  // A first read that failed offers Try Again in place; its error and busy
  // button stay while the retry runs, and another failure hands focus back
  // (w4/1044). A refresh over shown data keeps the toast above instead.
  const firstRead = useQueryRetry(data ? undefined : error, refetch);

  const [deleteEntrySourceSlice] = useMutation<
    DeleteLedgerEntrySourceSliceMutation,
    DeleteLedgerEntrySourceSliceMutationVariables
  >(DeleteLedgerEntrySourceSliceDocument);

  const [updateEntrySourceSlice] = useMutation<
    UpdateLedgerEntrySourceSliceMutation,
    UpdateLedgerEntrySourceSliceMutationVariables
  >(UpdateLedgerEntrySourceSliceDocument);
  const writeSource = useEntrySourceWrite();

  const handleSave = async (
    hash: string,
    newSource: string,
    sha256sum: string,
  ) => {
    if (!canWrite) return;
    const before = writeOutcome.snapshot();
    try {
      const { data: saved } = await writeSource(
        {
          ledgerId,
          input: {
            entryHash: hash,
            sha256sum,
            newContent: newSource,
          },
        },
        (variables) => updateEntrySourceSlice({ variables }),
      );
      // An edit can break the ledger where creating would be refused
      // (an unbalanced transaction); say so instead of "saved". Finding out
      // revalidates the whole ledger, so only the message waits for it: the
      // edit lands and the panel moves on now (w1/184).
      void writeOutcome.report(before).then((leftErrors) => {
        if (!leftErrors) toast.success(t("journal.entrySavedSuccess"));
      });
      await onSaved?.(saved?.updateLedgerEntrySourceSlice?.entryHash || hash);
      clearCache();
      onSuccess?.();
    } catch (saveError) {
      if (isDraftSessionError(saveError)) throw saveError;
      console.error("Failed to update entry:", saveError);
      // The slice is addressed by the hash this panel loaded; an edit made
      // elsewhere gives the entry a new one, so this save can only miss.
      if (isStaleEntry(saveError)) {
        setStaleDraft(newSource);
      } else {
        const refusal = getSingleEntryRefusal(saveError);
        toast.error(
          refusal
            ? t(refusal.key, {
                // Names the Delete button as this language labels it.
                delete: t("common.delete"),
                ...refusal.params,
              })
            : formatError(saveError),
        );
      }
      throw saveError;
    }
  };

  const handleDelete = async (hash: string, sha256sum: string) => {
    if (!canWrite) return;
    try {
      await writeSource(
        { ledgerId, input: { entryHash: hash, sha256sum } },
        (variables) => deleteEntrySourceSlice({ variables }),
      );
      toast.success(t("journal.entryDeletedSuccess"));
      clearCache();
      onDeleted?.();
      onSuccess?.();
    } catch (deleteError) {
      console.error("Failed to delete entry:", deleteError);
      // The slice is addressed by the hash this panel loaded, as for Save.
      if (isStaleEntry(deleteError)) setStaleDelete(true);
      else toast.error(formatError(deleteError));
      throw deleteError;
    }
  };

  const handleGoToFile = (filename: string, lineNumber: number) => {
    const go = () => {
      onSourceNavigate?.();
      fileNavigate(ledgerId, "file", filename, {
        lineNumber,
        editMode: canWrite,
      });
    };
    if (confirmLeave) confirmLeave(go);
    else go();
  };

  // A refresh keeps the shown entry, and any draft in it, mounted; only a
  // first read swaps in the error or loading view (dashboard AGENTS.md).
  const context = data?.getLedgerEntryContext;
  let panel: ReactNode;
  if (firstRead.failure && !data) {
    panel =
      notFound && foundNoSource(firstRead.failure) ? (
        notFound
      ) : (
        <EntryContextError
          error={firstRead.failure}
          onRetry={firstRead.retry}
          retrying={firstRead.retrying}
        />
      );
  } else if (loading && !data) {
    panel = <EntryContextLoading />;
  } else if (context?.document_file) {
    panel = (
      <DiscoveredDocument
        entry={context.entry}
        file={context.document_file}
        ledgerId={ledgerId}
        onNavigate={onSourceNavigate}
      />
    );
  } else if (context) {
    panel = (
      <>
        {(staleDraft !== null || staleDelete) && (
          <Alert variant="destructive" className="mb-4">
            <AlertDescription className="space-y-3">
              <p>
                {staleDraft !== null
                  ? t("journal.entryChangedElsewhere")
                  : t("journal.entryChangedElsewhereNotDeleted")}
              </p>
              <div className="flex flex-wrap gap-2">
                {staleDraft !== null && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    // A refused copy must say so before the reader chooses
                    // Reload, which discards the draft (w4/307).
                    onClick={() =>
                      void navigator.clipboard.writeText(staleDraft).then(
                        () => toast.success(t("common.copied")),
                        () => toast.error(t("common.copyFailed")),
                      )
                    }
                  >
                    {t("journal.copyMyEdit")}
                  </Button>
                )}
                <Button
                  type="button"
                  size="sm"
                  onClick={() => {
                    setStaleDelete(false);
                    clearCache();
                    onSuccess?.();
                  }}
                >
                  {t("journal.reloadEntries")}
                </Button>
              </div>
            </AlertDescription>
          </Alert>
        )}
        <EntryContextMain
          data={context}
          onSave={handleSave}
          onDelete={handleDelete}
          entryHash={entryHash}
          entry={entry}
          onGoToFile={handleGoToFile}
          canWrite={canWrite}
          ledgerId={ledgerId}
          onDirtyChange={onDirtyChange}
          onPendingChange={onPendingChange}
          collapseSource={collapseSource}
        />
      </>
    );
  } else {
    panel = (
      <div className="text-center py-8 text-muted-foreground">
        {t("journal.noEntryContext")}
      </div>
    );
  }
  return renderLayout
    ? renderLayout(
        panel,
        Boolean(entryHash && context?.entry && !context.document_file),
      )
    : panel;
}
