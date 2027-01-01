import { Button } from "@/common/components/ui/button";
import { Label } from "@/common/components/ui/label";
import { Badge } from "@/common/components/ui/badge";
import {
  usePlaidAccountsForItem,
  useUpdateAccountMapping,
  useUpdateAccountCurrency,
  useSuggestPlaidAccountMapping,
  useBatchUpdateAccountMapping,
} from "../../../hooks/use-plaid-accounts";
import { useRevealedNotice } from "../../../hooks/use-revealed-notice";
import { askAboutBank } from "../../../utils/mapping-question";
import { Loader2, CreditCard, Sparkles, Plus } from "lucide-react";
import {
  Fragment,
  type Ref,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import { ReportErrorState } from "@/common/components/state-components";
import { useDiscardDraftGuard } from "@/common/components/discard-draft-guard";
import { DraftSessionNotice } from "@/common/components/draft-session-notice";
import { isDraftSessionError } from "@/common/apollo/links/auth-error-link";
import { usePendingAction } from "@/common/hooks/use-pending-action";
import { useQueryRetry } from "@/common/hooks/use-query-retry";
import { useRefreshFailedToast } from "@/common/hooks/use-refresh-failed-toast";
import { useToast } from "@/common/hooks/use-toast";
import { useTranslations } from "@/common/hooks/use-translations";
import { useDraftSignInRequired } from "@/common/lib/auth/draft-session";
import {
  AccountCombobox,
  OperatingCurrencyCombobox,
} from "@/common/components/ledger-comboboxes";

export interface MappingFormHandle {
  /** An action of the bank above the form found the session ended. The notice
   * to sign in comes into view while the reader is still in `bank`. */
  askToSignIn: (bank: Element) => void;
}

interface AccountMappingFormProps {
  ref?: Ref<MappingFormHandle>;
  itemId: string | null;
  ledgerId: string;
  /**
   * Opens Plaid's Account Select pane. Omitted when the item can't be managed
   * right now (e.g. it needs reauthentication first).
   */
  onManageAccounts?: () => void;
  /** Tells the page what it has to ask about before the reader leaves it. */
  onDraftChange?: (itemId: string, draft: MappingDraft) => void;
}

/** What this form would lose now: input that is not saved, or, while a save is
 * under way, the draft that comes back if it is refused. */
export type MappingDraft = "changed" | "saving" | null;

interface MappingValues {
  ledgerAccount: string;
  currency: string;
}

/** An account whose editor is open, and what it holds. */
interface OpenEditor extends MappingValues {
  accountId: string;
  /** What it held when it opened. */
  opened: MappingValues;
  /** Its save was refused because the session had ended. */
  signedOut?: boolean;
}

interface MappingSuggestion {
  suggestedAccount: string;
  confidence: number;
  reasoning?: string | null;
}

/** Lets a long account name go on in the next line after a colon, and not in
 * the middle of a word. */
const breakAtColons = (text: string) =>
  text.split(":").map((part, index) => (
    <Fragment key={index}>
      {index > 0 && (
        <>
          :<wbr />
        </>
      )}
      {part}
    </Fragment>
  ));

/**
 * Places focus when an editor opens or closes, since the button that was
 * pressed goes away with it (w31-routine/701). Edit leads to the first field,
 * and an editor that closes with the focus in it leads back to its Edit button.
 */
function useEditorFocus(editors: OpenEditor[]) {
  /** The account whose Edit was pressed, until its editor is on screen. */
  const opened = useRef<string | null>(null);
  /** The account whose editor holds the focus for its first field: that is not
   * there while the ledger's accounts are read, and locked during a save. */
  const awaited = useRef<string | null>(null);
  const enterField = () => {
    const field = document.getElementById(`account-${awaited.current}`);
    if (!(field instanceof HTMLInputElement) || field.disabled) return;
    const editor = document.getElementById(`editor-${awaited.current}`);
    awaited.current = null;
    // Otherwise the reader has moved on.
    if (document.activeElement === editor) field.focus();
  };

  const shown = useRef(editors);
  // Not a layout effect: a closing Discard dialog would take the focus back.
  useEffect(() => {
    const closed = shown.current.find(
      ({ accountId }) => !editors.some((open) => open.accountId === accountId),
    );
    shown.current = editors;
    const accountId = opened.current;
    opened.current = null;
    if (accountId) {
      document
        .getElementById(`editor-${accountId}`)
        ?.focus({ preventScroll: true });
      // A touch keyboard waits for the reader to choose a field.
      if (!window.matchMedia?.("(pointer: coarse)").matches)
        awaited.current = accountId;
    } else if (closed && document.activeElement === document.body) {
      document
        .getElementById(`edit-${closed.accountId}`)
        ?.focus({ preventScroll: true });
    }
  }, [editors]);
  // Each time the form renders, as when a save unlocks the field.
  useEffect(enterField);

  return {
    /** Edit was pressed for this account. */
    opening: (accountId: string) => {
      opened.current = accountId;
    },
    /** For the first field, which can appear after the form has rendered. */
    fieldRef: (field: HTMLInputElement | null) => {
      if (field) enterField();
    },
  };
}

/**
 * Places the notice to sign in again. A bank's list can be longer than the
 * page, so the notice goes to the button whose request found the session ended
 * and is brought into view (w31-routine/724).
 */
function useSignInNotice(accounts: { id: string }[]) {
  const [asked, setAsked] = useState<{
    /** The account whose editor holds the notice; else it is at the top. */
    accountId?: string;
    /** Accept all or a button of the bank was pressed: that leaves no draft in
     * this form. */
    noDraft: boolean;
  } | null>(null);
  const signInRequired = useDraftSignInRequired();
  const form = useRef<HTMLDivElement>(null);
  const { noticeRef, reveal } = useRevealedNotice();

  return {
    formRef: form,
    noticeRef,
    askedAt: asked?.accountId,
    askedWithoutDraft: signInRequired && asked?.noDraft === true,
    /** For the account whose Save was refused, or else for the top. An editor
     * that the reader has opened since gets the notice instead. */
    askToSignIn: (
      accountId?: string,
      around: Element | null = form.current,
    ) => {
      const reading = accounts.find(({ id }) =>
        document
          .getElementById(`editor-${id}`)
          ?.contains(document.activeElement),
      );
      setAsked({ accountId: reading?.id ?? accountId, noDraft: !accountId });
      reveal(around);
    },
  };
}

export function AccountMappingForm({
  ref,
  itemId,
  ledgerId,
  onManageAccounts,
  onDraftChange,
}: AccountMappingFormProps) {
  const { t } = useTranslations();
  const { accounts, hasList, loading, error, refetch } =
    usePlaidAccountsForItem(ledgerId, itemId);
  const { failure, retrying, retry } = useQueryRetry(
    error,
    refetch,
    JSON.stringify([ledgerId, itemId]),
  );
  // An empty list too: accounts that a failed read missed would look like none.
  useRefreshFailedToast(hasList ? error : undefined, retry, {
    reading: loading && hasList,
  });
  const { updateMapping, loading: updating } = useUpdateAccountMapping();
  const { updateCurrency, loading: currencyUpdating } =
    useUpdateAccountCurrency();
  const { suggestAccountMapping } = useSuggestPlaidAccountMapping();
  const { updateMappings } = useBatchUpdateAccountMapping();
  // Each keeps focus near its button while that is locked: a save in its
  // editor, Accept all in the form.
  const { run: runSave } = usePendingAction();
  const { run: runAcceptAll, pending: acceptingAll } = usePendingAction();
  const title = useRef<HTMLHeadingElement>(null);
  // One, and a second when the save of an account is refused after the reader
  // opened the next one: both drafts stay (w31-routine/697).
  const [editors, setEditors] = useState<OpenEditor[]>([]);
  const { opening, fieldRef } = useEditorFocus(editors);
  const edit = (accountId: string, change: Partial<MappingValues>) =>
    setEditors((open) =>
      open.map((editor) =>
        editor.accountId === accountId ? { ...editor, ...change } : editor,
      ),
    );
  const closeEditor = (accountId: string) =>
    setEditors((open) =>
      open.filter((editor) => editor.accountId !== accountId),
    );
  /** The draft whose save is under way. */
  const [saving, setSaving] = useState<OpenEditor | null>(null);
  /** Whether a field holds neither what it opened with nor what is saved. */
  const isChanged = ({ accountId, opened, ...held }: OpenEditor) => {
    const saved = accounts.find(({ id }) => id === accountId);
    return (
      saved !== undefined &&
      (["ledgerAccount", "currency"] as const).some(
        (field) =>
          held[field] !== opened[field] && held[field] !== (saved[field] ?? ""),
      )
    );
  };
  const changed = editors.some(
    (editor) => editor.accountId !== saving?.accountId && isChanged(editor),
  );
  const draft: MappingDraft = saving ? "saving" : changed ? "changed" : null;
  const { requestLeave, confirmation } = useDiscardDraftGuard(draft !== null, {
    pageAsks: true,
    ownNotice: true,
  });
  const { formRef, noticeRef, askedAt, askedWithoutDraft, askToSignIn } =
    useSignInNotice(accounts);
  useImperativeHandle(ref, () => ({
    askToSignIn: (bank) => askToSignIn(undefined, bank),
  }));
  /** The open editor that holds the notice; without one it is at the top. */
  const noticeAt = editors.find(
    // Already during the save, so that the notice does not appear twice.
    ({ accountId }) => accountId === (saving?.accountId ?? askedAt),
  )?.accountId;
  // An unchanged suggestion is no draft to ask about, but when a session that
  // ended refused to save it, the notice to sign in stays (w31-routine/713).
  const signInNotice = (draft !== null ||
    askedWithoutDraft ||
    // Try Again on a list that was never read. Its error has no link for that.
    (!hasList && isDraftSessionError(failure)) ||
    editors.some(({ signedOut }) => signedOut)) && (
    <div ref={noticeRef} className="empty:hidden">
      <DraftSessionNotice />
    </div>
  );
  useEffect(() => {
    if (!itemId) return;
    onDraftChange?.(itemId, draft);
    return () => onDraftChange?.(itemId, null);
  }, [itemId, draft, onDraftChange]);
  const [suggestions, setSuggestions] = useState<
    Map<string, MappingSuggestion>
  >(new Map());
  const [suggesting, setSuggesting] = useState(false);
  const [suggestionsFetchedForItem, setSuggestionsFetchedForItem] = useState<
    string | null
  >(null);
  const { toast } = useToast();

  const unmappedAccounts = accounts.filter((a) => !a.ledgerAccount);

  // Add accounts goes away with the first account it has added. The heading of
  // the list takes the focus, as after Accept all.
  const adding = useRef(false);
  useEffect(() => {
    if (!adding.current || accounts.length === 0) return;
    adding.current = false;
    if (document.activeElement === document.body)
      title.current?.focus({ preventScroll: true });
  }, [accounts.length]);

  useEffect(() => {
    if (
      !itemId ||
      unmappedAccounts.length === 0 ||
      suggestionsFetchedForItem === itemId
    ) {
      return;
    }
    setSuggestionsFetchedForItem(itemId);
    setSuggesting(true);
    void askAboutBank(
      itemId,
      unmappedAccounts.map(({ id }) => id),
      () => suggestAccountMapping(ledgerId, itemId),
    )
      .then(
        (results) =>
          setSuggestions(
            new Map(
              results.map((r) => [
                r.accountId,
                {
                  suggestedAccount: r.suggestedAccount,
                  confidence: r.confidence,
                  reasoning: r.reasoning,
                },
              ]),
            ),
          ),
        // Without suggestions the accounts read as not mapped.
        () => {},
      )
      .finally(() => setSuggesting(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemId, unmappedAccounts.length, suggestionsFetchedForItem]);

  const acceptableAccounts = unmappedAccounts.filter((a) =>
    suggestions.has(a.id),
  );

  /** Reads the list again after a save was reported, so that the toast of a
   * failed read is on top of it. That read is reported by its own `error`. */
  const rereadAccounts = () => void refetch().catch(() => {});

  const handleAcceptAll = async () => {
    if (acceptableAccounts.length === 0) return;
    const accepted = acceptableAccounts.map(({ id, currency }) => ({
      accountId: id,
      ledgerAccount: suggestions.get(id)!.suggestedAccount,
      currency,
    }));
    try {
      await updateMappings(ledgerId, accepted);
      toast({
        title: t("plaid.accountMapping.toast.acceptedAll"),
        description: t("plaid.accountMapping.toast.acceptedAllDescription", {
          count: accepted.length,
        }),
      });
      // Closes the editor of an accepted account, unless it holds something
      // other than what was accepted.
      setEditors((open) =>
        open.filter(
          (editor) =>
            !accepted.some(
              (saved) =>
                saved.accountId === editor.accountId &&
                saved.ledgerAccount === editor.ledgerAccount &&
                saved.currency === editor.currency,
            ),
        ),
      );
      rereadAccounts();
      // The button goes away with the last suggestion. Focus that is still on
      // the form or around it was not moved by the reader.
      if (document.activeElement?.contains(title.current))
        title.current?.focus({ preventScroll: true });
      return true;
    } catch (error) {
      if (isDraftSessionError(error)) return askToSignIn();
      toast({
        title: t("plaid.accountMapping.toast.error"),
        description: t("plaid.accountMapping.toast.errorDescription"),
        variant: "destructive",
      });
    }
  };

  const handleSave = async (
    account: {
      id: string;
      accountName: string;
      ledgerAccount?: string | null;
      currency: string;
    },
    editor: OpenEditor,
  ) => {
    const { ledgerAccount, currency } = editor;
    if (!ledgerAccount.trim()) {
      toast({
        title: t("plaid.accountMapping.toast.invalidAccount"),
        description: t("plaid.accountMapping.toast.invalidAccountDescription"),
        variant: "destructive",
      });
      return;
    }

    const mappingChanged = ledgerAccount !== (account.ledgerAccount ?? "");
    const currencyChanged = currency !== account.currency;

    if (!mappingChanged && !currencyChanged) {
      closeEditor(account.id);
      return;
    }

    setSaving(editor);
    try {
      await Promise.all([
        ...(mappingChanged
          ? [updateMapping(ledgerId, account.id, ledgerAccount)]
          : []),
        ...(currencyChanged
          ? [updateCurrency(ledgerId, account.id, currency)]
          : []),
      ]);
      toast({
        title: t("plaid.accountMapping.toast.mappingSaved"),
        description: t("plaid.accountMapping.toast.mappingSavedDescription", {
          accountName: account.accountName,
          ledgerAccount,
          currency,
        }),
      });
      // The reader may have opened the editor of another account since.
      closeEditor(account.id);
      rereadAccounts();
    } catch (error) {
      const signedOut = isDraftSessionError(error);
      // Back on screen with what was typed, beside an editor opened since.
      setEditors((open) => [
        ...open.filter(({ accountId }) => accountId !== account.id),
        { ...editor, signedOut },
      ]);
      if (signedOut) return askToSignIn(account.id);
      toast({
        title: account.accountName,
        description: t("plaid.accountMapping.toast.errorDescription"),
        variant: "destructive",
      });
    } finally {
      setSaving(null);
    }
  };

  const startEditing = (
    accountId: string,
    currentMapping: string | undefined,
    currentCurrency: string,
  ) => {
    const opened = {
      ledgerAccount:
        currentMapping || suggestions.get(accountId)?.suggestedAccount || "",
      currency: currentCurrency,
    };
    const open = () => {
      opening(accountId);
      setEditors([
        saving?.accountId === accountId
          ? saving
          : { ...opened, accountId, opened },
      ]);
    };
    // A draft whose save is under way is not thrown away: it comes back if the
    // save is refused.
    if (changed) requestLeave(open);
    else open();
  };

  if (!itemId) {
    return (
      <p className="text-sm text-muted-foreground text-center py-8">
        {t("plaid.accountMapping.selectAccount")}
      </p>
    );
  }

  // Before the loading view, so that Try Again stays in place while it reads.
  if (failure && !hasList) {
    return (
      <>
        {signInNotice}
        <ReportErrorState
          error={failure}
          onRetry={retry}
          retrying={retrying}
          headingLevel={3}
          framed={false}
        />
      </>
    );
  }

  if (!hasList) {
    return (
      <>
        {signInNotice}
        <div className="flex items-center justify-center py-8">
          <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
        </div>
      </>
    );
  }

  if (accounts.length === 0) {
    return (
      <>
        {signInNotice}
        <div className="flex flex-col items-center gap-3 py-8">
          <p className="text-sm text-muted-foreground text-center">
            {t("plaid.accountMapping.noAccounts")}
          </p>
          {onManageAccounts && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                adding.current = true;
                onManageAccounts();
              }}
            >
              <Plus className="mr-2 h-3.5 w-3.5" />
              {t("plaid.accountMapping.addAccounts")}
            </Button>
          )}
        </div>
      </>
    );
  }

  return (
    <div
      ref={formRef}
      role="group"
      aria-labelledby={`accounts-${itemId}`}
      tabIndex={-1}
      className="space-y-3 outline-none"
    >
      {confirmation}
      {!noticeAt && signInNotice}
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h3
          ref={title}
          id={`accounts-${itemId}`}
          tabIndex={-1}
          className="text-xs font-semibold uppercase tracking-wide text-muted-foreground"
        >
          {t("plaid.accountMapping.title")}
        </h3>
        {acceptableAccounts.length > 0 && (
          <Button
            size="sm"
            className="h-auto min-h-8 max-w-full py-1 whitespace-normal"
            onClick={() => void runAcceptAll(handleAcceptAll)}
            disabled={acceptingAll}
          >
            {acceptingAll ? (
              <>
                <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />
                {t("plaid.accountMapping.accepting")}
              </>
            ) : (
              <>
                <Sparkles className="mr-2 h-3.5 w-3.5" />
                {t("plaid.accountMapping.acceptAllSuggestions", {
                  count: acceptableAccounts.length,
                })}
              </>
            )}
          </Button>
        )}
      </div>
      <div className="divide-y divide-border">
        {accounts.map((account) => {
          const suggestion = suggestions.get(account.id);
          const editing = editors.find(
            ({ accountId }) => accountId === account.id,
          );
          const isSaving = updating || currencyUpdating;
          return (
            <div key={account.id} className="py-4 first:pt-0 last:pb-0">
              <div className="flex items-start justify-between mb-3">
                <div className="flex-1">
                  <div className="flex items-center gap-2 text-sm font-medium">
                    <CreditCard className="h-4 w-4" />
                    <span id={`name-${account.id}`}>{account.accountName}</span>
                  </div>
                  <div className="text-sm text-muted-foreground mt-1">
                    {account.accountType}{" "}
                    {account.mask && `•••• ${account.mask}`}
                  </div>
                </div>
                {!editing && (
                  <Badge
                    variant="secondary"
                    aria-label={t("plaid.accountMapping.currency")}
                  >
                    {account.currency}
                  </Badge>
                )}
              </div>

              {editing ? (
                <div
                  // A node of its own, so that closing it lets go of the focus.
                  key="editor"
                  id={`editor-${account.id}`}
                  role="group"
                  aria-labelledby={`name-${account.id}`}
                  tabIndex={-1}
                  className="space-y-3 outline-none"
                >
                  <div>
                    <Label htmlFor={`account-${account.id}`}>
                      {t("plaid.accountMapping.beancountAccount")}
                    </Label>
                    <AccountCombobox
                      ref={fieldRef}
                      id={`account-${account.id}`}
                      openOnFocus={false}
                      ledgerId={ledgerId}
                      value={editing.ledgerAccount}
                      onValueChange={(ledgerAccount) =>
                        edit(account.id, { ledgerAccount })
                      }
                      placeholder={t("plaid.accountMapping.placeholder")}
                      className="mt-1"
                      disabled={isSaving}
                    />
                    {suggestion && (
                      <p className="flex items-center gap-1 text-xs text-muted-foreground mt-1.5">
                        <Sparkles className="h-3 w-3" />
                        {t("plaid.accountMapping.aiSuggested")}
                      </p>
                    )}
                  </div>
                  <div>
                    <Label htmlFor={`currency-${account.id}`}>
                      {t("plaid.accountMapping.currency")}
                    </Label>
                    <OperatingCurrencyCombobox
                      id={`currency-${account.id}`}
                      ledgerId={ledgerId}
                      value={editing.currency}
                      onValueChange={(currency) =>
                        edit(account.id, { currency })
                      }
                      placeholder={t("plaid.accountMapping.currency")}
                      className="mt-1"
                      disabled={isSaving}
                    />
                  </div>
                  {noticeAt === account.id && signInNotice}
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      onClick={() =>
                        void runSave(() => handleSave(account, editing))
                      }
                      disabled={isSaving}
                    >
                      {isSaving ? (
                        <>
                          <Loader2 className="mr-2 h-3 w-3 animate-spin" />
                          {t("plaid.accountMapping.saving")}
                        </>
                      ) : (
                        t("plaid.accountMapping.save")
                      )}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => closeEditor(account.id)}
                      disabled={isSaving}
                    >
                      {t("plaid.accountMapping.cancel")}
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                  <div className="text-sm">
                    {account.ledgerAccount ? (
                      <span className="font-mono text-primary">
                        {breakAtColons(account.ledgerAccount)}
                      </span>
                    ) : suggestion ? (
                      <span className="flex items-center gap-1.5 text-muted-foreground">
                        <Sparkles className="h-3.5 w-3.5 shrink-0" />
                        <span>
                          {breakAtColons(
                            t("plaid.accountMapping.suggestedAccount", {
                              account: suggestion.suggestedAccount,
                            }),
                          )}
                        </span>
                      </span>
                    ) : suggesting ? (
                      <span className="flex items-center gap-1.5 text-muted-foreground italic">
                        <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                        {t("plaid.accountMapping.suggesting")}
                      </span>
                    ) : (
                      <span className="text-muted-foreground italic">
                        {t("plaid.accountMapping.notMapped")}
                      </span>
                    )}
                  </div>
                  <Button
                    id={`edit-${account.id}`}
                    aria-describedby={`name-${account.id}`}
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      startEditing(
                        account.id,
                        account.ledgerAccount ?? undefined,
                        account.currency,
                      )
                    }
                  >
                    {account.ledgerAccount
                      ? t("plaid.accountMapping.edit")
                      : t("plaid.accountMapping.setMapping")}
                  </Button>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
