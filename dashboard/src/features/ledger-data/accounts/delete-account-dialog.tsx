import { useRef, useState, type RefObject } from "react";
import { useTranslations } from "@/common/hooks/use-translations";
import { useEntrySourceWrite } from "@/common/lib/entry-write/entry-source-write";
import { useErrorMessage } from "@/common/lib/errors/error-message";
import { restoreFocusOnDialogClose } from "@/common/lib/focus/restore-focus-on-dialog-close";
import { usePendingAction } from "@/common/hooks/use-pending-action";
import { useQuery, useMutation } from "@apollo/client/react";
import { MonacoEditor as Editor } from "@/common/components/monaco-editor";
import {
  GetLedgerEntryContextDocument,
  DeleteMultipleLedgerEntrySourceSlicesDocument,
} from "@/graphql/definitions";
import { registerBeancountLanguage } from "@/common/lib/editor/monaco-beancount-language-vscode";
import { useBeancountEditorTheme } from "@/common/lib/editor/beancount-editor-theme";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/common/components/ui/dialog";
import { Button } from "@/common/components/ui/button";
import { Alert, AlertDescription } from "@/common/components/ui/alert";
import { Card, CardContent } from "@/common/components/ui/card";
import { Loader2, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { servedEntryText } from "@/common/lib/beancount/served-entry-text";
import type { AccountDirective } from "./types";

const PREVIEW_LINE_HEIGHT = 20;
const previewHeight = (height: number) =>
  Math.min(Math.max(height, 2 * PREVIEW_LINE_HEIGHT), 12 * PREVIEW_LINE_HEIGHT);

const previewOptions = {
  minimap: { enabled: false },
  scrollBeyondLastLine: false,
  wordWrap: "on",
  // Never inside a Chinese account name.
  wordBreak: "keepAll",
  lineNumbers: "on",
  lineHeight: PREVIEW_LINE_HEIGHT,
  readOnly: true,
} as const;

function DirectivePreview({
  ariaLabel,
  source,
  theme,
}: {
  ariaLabel: string;
  source: string;
  theme: string;
}) {
  const [height, setHeight] = useState(() =>
    previewHeight(source.split(/\r\n|[\r\n]/u).length * PREVIEW_LINE_HEIGHT),
  );

  return (
    <Card>
      <CardContent className="p-0">
        <Editor
          ariaLabel={ariaLabel}
          height={height}
          language="beancount"
          value={source}
          theme={theme}
          beforeMount={registerBeancountLanguage}
          onMount={(editor) => {
            // Wrapping can change the height even when the source is unchanged.
            const fit = () =>
              setHeight(previewHeight(editor.getContentHeight()));
            editor.onDidContentSizeChange(fit);
            fit();
          }}
          options={previewOptions}
        />
      </CardContent>
    </Card>
  );
}

interface DeleteAccountDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  account: AccountDirective | null;
  ledgerId: string;
  onSuccess: () => void;
  returnFocusRef?: RefObject<HTMLElement | null>;
  fallbackFocusRef?: RefObject<HTMLElement | null>;
}

export function DeleteAccountDialog({
  open,
  onOpenChange,
  account,
  ledgerId,
  onSuccess,
  returnFocusRef,
  fallbackFocusRef,
}: DeleteAccountDialogProps) {
  const { t } = useTranslations();
  const formatError = useErrorMessage();
  const [error, setError] = useState<string | null>(null);
  // One in-flight deletion owns this opening: dismissal waits for it, and
  // its completion cannot land on a later account's confirmation (w4/1085).
  const { run, pending: isDeleting } = usePendingAction();
  const editorTheme = useBeancountEditorTheme();

  const isClosed = account?.closedAt !== null;

  const {
    data: openCtxData,
    loading: openCtxLoading,
    error: openCtxError,
    refetch: refetchOpenCtx,
  } = useQuery(GetLedgerEntryContextDocument, {
    variables: { ledgerId, entryHash: account?.entryHash ?? "" },
    skip: !open || !account?.entryHash,
    fetchPolicy: "network-only",
  });

  const {
    data: closeCtxData,
    loading: closeCtxLoading,
    error: closeCtxError,
    refetch: refetchCloseCtx,
  } = useQuery(GetLedgerEntryContextDocument, {
    variables: { ledgerId, entryHash: account?.closeEntryHash ?? "" },
    skip: !open || !account?.closeEntryHash,
    fetchPolicy: "network-only",
  });

  const [deleteEntries] = useMutation(
    DeleteMultipleLedgerEntrySourceSlicesDocument,
  );
  const writeSource = useEntrySourceWrite();

  const contextLoading = openCtxLoading || closeCtxLoading;
  const contextError = openCtxError ?? closeCtxError;

  // Retry only the failed previews, in place; after another failure the
  // retry action keeps focus for the next attempt (w4/1083).
  const retryRef = useRef<HTMLButtonElement | null>(null);
  const handleRetry = () => {
    const retries: Promise<unknown>[] = [];
    if (openCtxError) retries.push(refetchOpenCtx());
    if (closeCtxError) retries.push(refetchCloseCtx());
    if (retries.length === 0) return;
    void Promise.allSettled(retries).then(() => {
      retryRef.current?.focus();
    });
  };

  const openCtx = openCtxData?.getLedgerEntryContext;
  const closeCtx = closeCtxData?.getLedgerEntryContext;

  const canSubmit =
    !isDeleting &&
    !contextLoading &&
    !!openCtx?.sha256sum &&
    (!isClosed || !!closeCtx?.sha256sum);

  const handleOpenChange = (v: boolean) => {
    if (!v && isDeleting) return;
    if (!v) setError(null);
    onOpenChange(v);
  };

  const doDelete = async (): Promise<boolean | void> => {
    if (!account || !openCtx?.sha256sum) return;
    setError(null);
    try {
      const entries: { entryHash: string; sha256sum: string }[] = [
        { entryHash: account.entryHash, sha256sum: openCtx.sha256sum },
      ];
      if (isClosed && closeCtx?.sha256sum && account.closeEntryHash) {
        entries.push({
          entryHash: account.closeEntryHash,
          sha256sum: closeCtx.sha256sum,
        });
      }
      await writeSource({ ledgerId, input: { entries } }, (variables) =>
        deleteEntries({ variables }),
      );
      toast.success(
        t("page.accounts.accountDeletedToast", { account: account.account }),
      );
      onSuccess();
      handleOpenChange(false);
      return true;
    } catch (err) {
      setError(formatError(err));
      return undefined;
    }
  };

  const handleDelete = () => {
    void run(doDelete);
  };

  const openEntryFilename =
    (openCtx?.entry as { meta?: { filename?: string } } | null)?.meta
      ?.filename ?? "";
  const openEntryLineNumber =
    (openCtx?.entry as { meta?: { lineno?: number } } | null)?.meta?.lineno ??
    0;
  const closeEntryFilename =
    (closeCtx?.entry as { meta?: { filename?: string } } | null)?.meta
      ?.filename ?? "";
  const closeEntryLineNumber =
    (closeCtx?.entry as { meta?: { lineno?: number } } | null)?.meta?.lineno ??
    0;

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        busy={isDeleting}
        className="grid-cols-1 sm:max-w-[560px]"
        onCloseAutoFocus={(event) => {
          restoreFocusOnDialogClose(
            event,
            returnFocusRef?.current,
            fallbackFocusRef?.current,
          );
        }}
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-destructive">
            <Trash2 className="h-4 w-4" />
            {t("page.accounts.deleteAccount")}
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-3 py-2">
          <DialogDescription className="text-sm">
            {isClosed
              ? t("page.accounts.deleteAccountDescriptionWithClose", {
                  account: account?.account ?? "",
                })
              : t("page.accounts.deleteAccountDescriptionOpenOnly", {
                  account: account?.account ?? "",
                })}
          </DialogDescription>

          {contextLoading && (
            <div className="flex items-center gap-2 text-sm text-muted-foreground py-2">
              <Loader2 className="h-4 w-4 animate-spin" />
              {t("page.accounts.loadingEntryContent")}
            </div>
          )}

          {contextError && (
            <Alert variant="destructive">
              <AlertDescription className="gap-3">
                <p>{formatError(contextError)}</p>
                <Button
                  ref={retryRef}
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleRetry}
                  loading={contextLoading}
                  disabled={contextLoading}
                >
                  {t("common.tryAgain")}
                </Button>
              </AlertDescription>
            </Alert>
          )}

          {openCtx && (
            <>
              {openEntryFilename && (
                <div className="flex items-center space-x-2">
                  <span className="text-sm font-medium">
                    {t("page.accounts.open")}
                  </span>
                  <code className="text-sm rounded underline">
                    {openEntryFilename}:{openEntryLineNumber}
                  </code>
                </div>
              )}
              <DirectivePreview
                ariaLabel={t("page.accounts.openDirectiveSource")}
                source={servedEntryText(openCtx.slice ?? "")}
                theme={editorTheme}
              />
            </>
          )}

          {closeCtx && (
            <>
              {closeEntryFilename && (
                <div className="flex items-center space-x-2">
                  <span className="text-sm font-medium">
                    {t("page.accounts.close")}
                  </span>
                  <code className="text-sm rounded underline">
                    {closeEntryFilename}:{closeEntryLineNumber}
                  </code>
                </div>
              )}
              <DirectivePreview
                ariaLabel={t("page.accounts.closeDirectiveSource")}
                source={servedEntryText(closeCtx.slice ?? "")}
                theme={editorTheme}
              />
            </>
          )}

          {error && (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
        </div>

        <DialogFooter>
          <Button
            variant="outline"
            disabled={isDeleting}
            onClick={() => handleOpenChange(false)}
          >
            {t("common.cancel")}
          </Button>
          <Button
            variant="destructive"
            onClick={handleDelete}
            disabled={!canSubmit}
            loading={isDeleting}
          >
            {t("common.delete")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
