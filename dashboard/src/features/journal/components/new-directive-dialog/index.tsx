import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/common/components/ui/dialog";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@/common/components/ui/tabs";
import { VisuallyHidden } from "@/common/components/ui/visually-hidden";
import { TransactionForm } from "@/features/journal/components/new-directive-dialog/transaction-form";
import { BalanceForm } from "@/features/journal/components/new-directive-dialog/balance-form";
import { NoteForm } from "@/features/journal/components/new-directive-dialog/note-form";
import { OpenAccountForm } from "@/features/journal/components/new-directive-dialog/open-account-form";
import { useLedgerWriteRefresh } from "@/common/hooks/use-apollo-cache";
import { useWriteOutcome } from "@/common/hooks/use-write-outcome";
import { useTranslations } from "@/common/hooks/use-translations";
import type { JournalDirectiveAction } from "@/common/lib/ledger-action-search";
import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { restoreFocusOnDialogClose } from "@/common/lib/focus/restore-focus-on-dialog-close";
import { useDiscardDraftGuard } from "@/common/components/discard-draft-guard";
import { DirectiveType } from "@/common/types/journal";
import type { LedgerTransactionInput } from "@/graphql/definitions";

const TABS = [
  {
    value: "transaction",
    label: "journal.transaction",
    type: DirectiveType.TRANSACTION,
  },
  { value: "balance", label: "journal.balance", type: DirectiveType.BALANCE },
  { value: "note", label: "journal.note", type: DirectiveType.NOTE },
  { value: "account", label: "journal.account", type: DirectiveType.OPEN },
] as const;

type TabValue = (typeof TABS)[number]["value"];
type SavedTransaction = Pick<LedgerTransactionInput, "flag" | "postings">;
type SavedEntry = {
  date: string;
  accounts: string[];
  transaction?: SavedTransaction;
};

/** A field to type in, or anything else that takes focus, in tab order. */
const FOCUSABLE =
  'input:not([disabled]):not([type="hidden"]), textarea:not([disabled]), select:not([disabled]), button:not([disabled]), [tabindex]:not([tabindex="-1"])';

interface NewDirectiveDialogProps {
  open: boolean;
  onOpenChange: (open: boolean, options?: { saved: boolean }) => void;
  ledgerId: string;
  activeTab: JournalDirectiveAction;
  /**
   * `saved` when a save switches to another tab's draft rather than closing:
   * the caller moves on as after a closing save (back to its first page).
   */
  onActiveTabChange: (
    tab: JournalDirectiveAction,
    options?: { saved: boolean },
  ) => void;
  /**
   * Called as the write lands. `leftErrors` settles once the ledger has been
   * revalidated: true when the write succeeded but the ledger now fails
   * validation (it has already warned), so the caller can hold its success
   * message for it without holding anything else (w1/184). `type` is the
   * kind of entry written, so the caller can list it (w5/1248).
   */
  onSuccess?: (
    outcome: SavedEntry & { leftErrors: Promise<boolean>; type: DirectiveType },
  ) => void;
  /**
   * A form asks whether an earlier save of its entry, of kind `type`, is in
   * the ledger, and sends the user to look in the Journal.
   */
  onEarlierSave?: (type: DirectiveType) => void;
  /**
   * Where focus lands when the dialog closes. The dialog is opened by a route
   * link (and by the sidebar or Overview, which may be unmounted by then), so
   * Radix has no trigger to return to and would drop focus on the body.
   */
  returnFocusRef?: RefObject<HTMLElement | null>;
}

/**
 * Dialog component for creating new directives
 * Contains tabs for transaction, balance, note, and account directives
 */
export function NewDirectiveDialog({
  open,
  onOpenChange,
  ledgerId,
  activeTab,
  onActiveTabChange,
  onSuccess,
  onEarlierSave,
  returnFocusRef,
}: NewDirectiveDialogProps) {
  const { t } = useTranslations();
  const clearCache = useLedgerWriteRefresh();
  const writeOutcome = useWriteOutcome(ledgerId);

  // While a form's write is in flight the dialog keeps that draft in front:
  // no dismissal and no tab switch, which would unmount it (w4/m33).
  const [pending, setPending] = useState(false);

  // Each opening is its own draft session. A write completes for the session
  // it was submitted from, so a late success cannot close a later draft.
  const [session, setSession] = useState(0);
  const [wasOpen, setWasOpen] = useState(open);
  // Which tabs hold unsaved input, and the exit waiting on Discard while any
  // does: Close, Escape and an outside click all ask first (w2/123). A
  // closed dialog unmounts its forms, so a new session starts clean.
  const [dirtyTabs, setDirtyTabs] = useState<Record<string, boolean>>({});
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setSession((current) => current + 1);
    setDirtyTabs({});
  }
  const dirty = Object.values(dirtyTabs).some(Boolean);
  const reportDirty = useMemo(
    () =>
      Object.fromEntries(
        TABS.map(({ value }) => [
          value,
          (next: boolean) =>
            setDirtyTabs((current) =>
              current[value] === next ? current : { ...current, [value]: next },
            ),
        ]),
      ) as Record<TabValue, (dirty: boolean) => void>,
    [],
  );
  const { requestLeave, confirmation } = useDiscardDraftGuard(dirty, {
    writing: open && pending,
  });
  const liveSession = useRef<number | null>(open ? session : null);
  useEffect(() => {
    liveSession.current = open ? session : null;
  }, [open, session]);

  // Each form submits with the handler of the render it submitted from, so
  // `session` here is the session that write belongs to.
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // The tab a save moved to, whose form takes focus once the save's lock
  // lifts and that tab is shown.
  const contentRef = useRef<HTMLDivElement>(null);
  const focusTabRef = useRef<TabValue | null>(null);
  useEffect(() => {
    const tab = focusTabRef.current;
    if (!tab || pending || activeTab !== tab) return;
    focusTabRef.current = null;
    const panel = contentRef.current?.querySelector<HTMLElement>(
      '[role="tabpanel"]:not([hidden])',
    );
    // A touch keyboard waits for the reader to choose a field, as on open.
    const target = window.matchMedia?.("(pointer: coarse)").matches
      ? panel
      : (panel?.querySelector<HTMLElement>(FOCUSABLE) ?? panel);
    target?.focus();
  }, [pending, activeTab]);

  const handleSuccess = (saved: TabValue, entry: SavedEntry) => {
    const type = TABS.find(({ value }) => value === saved)!.type;
    // Read before the cache clear below drops it: the pre-write errors.
    const before = writeOutcome.snapshot();
    // A save ends only the draft it saved: while another tab holds unsaved
    // input, New Entry stays open on it, every value kept (w5/1301). The
    // saved form has reset, but reports that in an effect, so its own flag
    // can still be set; tabs are locked while a save runs, so the others are
    // as they were when it was sent.
    const kept = TABS.find(
      ({ value }) => value !== saved && dirtyTabs[value],
    )?.value;
    if (liveSession.current === session) {
      if (kept && mountedRef.current) {
        focusTabRef.current = kept;
        onActiveTabChange(kept, { saved: true });
      } else {
        onOpenChange(false, { saved: true });
      }
    }
    clearCache();
    const leftErrors = writeOutcome.report(before);
    // A late completion must not act on a page the reader has already left,
    // nor on a newer dialog session (w4/1078). A null live session is this
    // write's own close above, which still completes normally.
    if (!mountedRef.current) return;
    if (liveSession.current !== null && liveSession.current !== session) {
      return;
    }
    onSuccess?.({ ...entry, leftErrors, type });
  };

  return (
    <Dialog
      open={open}
      // Close, Escape and an outside click all arrive here. A successful
      // write closes through onOpenChange directly, unless another tab holds
      // a draft: it discards nothing.
      onOpenChange={(next) =>
        next ? onOpenChange(true) : requestLeave(() => onOpenChange(false))
      }
    >
      <DialogContent
        ref={contentRef}
        busy={pending}
        className="!max-w-full sm:!max-w-[600px] lg:!max-w-[1000px] top-[2%] sm:top-[10%] translate-y-0 max-h-[96vh] sm:max-h-[85vh] in-data-toast-stays:top-[2%] sm:in-data-toast-stays:top-[10%] in-data-toast-stays:max-h-[calc(96vh-var(--toast-space))] sm:in-data-toast-stays:max-h-[calc(85vh-var(--toast-space))] flex flex-col"
        onOpenAutoFocus={(event) => {
          // Avoid raising a touch keyboard before the reader chooses a field.
          if (
            activeTab !== "transaction" ||
            window.matchMedia?.("(pointer: coarse)").matches
          )
            return;
          const dialog = event.currentTarget;
          if (!(dialog instanceof HTMLElement)) return;
          const payee = dialog.querySelector<HTMLInputElement>(
            "[data-transaction-payee] input:not(:disabled)",
          );
          if (!payee) return;
          event.preventDefault();
          payee.focus();
        }}
        onCloseAutoFocus={(event) => {
          restoreFocusOnDialogClose(event, returnFocusRef?.current);
        }}
      >
        <VisuallyHidden>
          <DialogDescription className="text-start">
            {t("journal.createNewJournalEntry")}
          </DialogDescription>
        </VisuallyHidden>

        <Tabs
          value={activeTab}
          onValueChange={(value) =>
            onActiveTabChange(value as JournalDirectiveAction)
          }
          className="w-full flex flex-col flex-1 min-h-0"
        >
          {/* Every form stays mounted while the dialog is open and the
              inactive ones are hidden, so switching type — by pointer or the
              tablist's arrow keys — keeps each unsaved draft (w4/256).
              Closing the dialog asks before discarding them (w2/123). */}
          <div className="mb-4 flex shrink-0 flex-col gap-3 sm:flex-row sm:items-center sm:gap-4">
            <DialogTitle className="min-w-0 shrink-0 text-start sm:shrink">
              {t("journal.newEntry")}
            </DialogTitle>
            <TabsList className="grid w-full grid-cols-4 sm:w-auto sm:shrink-0">
              {TABS.map(({ value, label }) => (
                <TabsTrigger
                  key={value}
                  value={value}
                  disabled={pending}
                  // Room inside the pill on a narrow phone.
                  className="max-[389px]:px-1 max-[389px]:text-[0.8125rem]"
                >
                  {t(label)}
                </TabsTrigger>
              ))}
            </TabsList>
          </div>

          <TabsContent
            value="transaction"
            forceMount
            hidden={activeTab !== "transaction"}
            className="flex-1 overflow-y-auto min-h-0 max-sm:scroll-pb-20"
          >
            <TransactionForm
              ledgerId={ledgerId}
              onSuccess={(entry) =>
                handleSuccess("transaction", {
                  date: entry.date,
                  accounts: entry.postings.map(({ account }) => account),
                  transaction: entry,
                })
              }
              onPendingChange={setPending}
              onDirtyChange={reportDirty.transaction}
              onEarlierSave={() => onEarlierSave?.(DirectiveType.TRANSACTION)}
            />
          </TabsContent>

          <TabsContent
            value="balance"
            forceMount
            hidden={activeTab !== "balance"}
            className="flex-1 overflow-y-auto min-h-0 max-sm:scroll-pb-20"
          >
            <BalanceForm
              ledgerId={ledgerId}
              onSuccess={(date, account) =>
                handleSuccess("balance", { date, accounts: [account] })
              }
              onPendingChange={setPending}
              onDirtyChange={reportDirty.balance}
              onEarlierSave={() => onEarlierSave?.(DirectiveType.BALANCE)}
            />
          </TabsContent>

          <TabsContent
            value="note"
            forceMount
            hidden={activeTab !== "note"}
            className="flex-1 overflow-y-auto min-h-0"
          >
            <NoteForm
              ledgerId={ledgerId}
              onSuccess={(date, account) =>
                handleSuccess("note", { date, accounts: [account] })
              }
              onPendingChange={setPending}
              onDirtyChange={reportDirty.note}
              onEarlierSave={() => onEarlierSave?.(DirectiveType.NOTE)}
            />
          </TabsContent>

          <TabsContent
            value="account"
            forceMount
            hidden={activeTab !== "account"}
            className="flex-1 overflow-y-auto min-h-0"
          >
            <OpenAccountForm
              ledgerId={ledgerId}
              onSuccess={(date, account) =>
                handleSuccess("account", { date, accounts: [account] })
              }
              onPendingChange={setPending}
              onDirtyChange={reportDirty.account}
              onEarlierSave={() => onEarlierSave?.(DirectiveType.OPEN)}
            />
          </TabsContent>
        </Tabs>
        {confirmation}
      </DialogContent>
    </Dialog>
  );
}
