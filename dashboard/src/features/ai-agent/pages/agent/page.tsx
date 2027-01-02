import { useState, useRef, useEffect, useMemo } from "react";
import {
  Link,
  useLocation,
  useNavigate,
  useParams,
  useSearch,
} from "@tanstack/react-router";
import { useChat } from "@ai-sdk/react";
import {
  DefaultChatTransport,
  isToolUIPart,
  lastAssistantMessageIsCompleteWithApprovalResponses,
  type FileUIPart,
} from "ai";
import { Button } from "@/common/components/ui/button";
import { useTranslations } from "@/common/hooks/use-translations";
import {
  useErrorMessage,
  getErrorMessageKey,
} from "@/common/lib/errors/error-message";
import { getConfigurationError } from "@/common/lib/errors/configuration-error";
import { formatFileSize } from "@/common/lib/format/format-file-size";
import { smoothScrollBehavior } from "@/common/lib/motion";
import { toast } from "sonner";
import { AiCfoUpgradePanel } from "@/common/components/ai-cfo-upgrade-panel";
import { PageDraftGuard } from "@/common/components/page-draft-guard";
import { DraftSessionNotice } from "@/common/components/draft-session-notice";
import { useLedger } from "@/common/providers/ledger-provider";
import { useLedgerPermission } from "@/common/hooks/use-ledger-permission";
import { useAuthStatus } from "@/common/hooks/use-auth-status";
import { usePendingAction } from "@/common/hooks/use-pending-action";
import { track } from "@/common/analytics";
import { sessionCredentials } from "@/common/lib/http/framed";
import { config } from "@/config/config";
import { AgentChatInput } from "./agent-chat-input";
import { AgentMessageList, type AgentUIMessage } from "./agent-message-list";

import { buildUnauthenticatedLoginHref } from "@/common/apollo/links/auth-error-link";
import { buildAgentLoginNextUrl } from "./agent-login-next-url";
import { useTempAssetUpload } from "@/common/hooks/use-temp-asset-upload";
import { useTempAssetDownloadUrl } from "./use-temp-asset-download-url";
import {
  createStagedEntries,
  isStagedFileReady,
  MAX_ATTACHMENT_BYTES,
  markStagedUploadFailed,
  markStagedUploadSucceeded,
  removeStagedFile,
  restageSentFiles,
  type StagedFile,
} from "./attachment";
import { useAgentSession } from "../../hooks/use-agent-session";
import {
  ALLOWANCE_USED_UP_PART,
  getAllowanceRefusal,
  useAllowanceUsedUpMessage,
} from "./allowance-used-up";
import {
  getAttachmentRefusal,
  isOverAllowance,
  useAttachmentRefusalMessage,
} from "./attachment-refusal";
import {
  AlertCircle,
  ChevronDown,
  CornerDownLeft,
  LockKeyhole,
  PieChart,
  ReceiptText,
  SquarePen,
  TrendingDown,
  TrendingUp,
  X,
} from "lucide-react";

function browserTimeZone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined;
  } catch {
    return undefined;
  }
}

export function AgentPageImpl() {
  const { ledgerOwner, ledgerName } = useParams({ strict: false }) as {
    ledgerOwner: string;
    ledgerName: string;
  };
  const searchParams = useSearch({ strict: false });
  const initialQuestion = (searchParams as { q?: string }).q;
  const { t, i18n } = useTranslations();
  const formatError = useErrorMessage();
  const allowanceUsedUp = useAllowanceUsedUpMessage();
  const attachmentRefused = useAttachmentRefusalMessage();
  const { ledgerDisplayName } = useLedger();
  const { canWrite } = useLedgerPermission();
  const authStatus = useAuthStatus();
  const isAuthenticated = authStatus === "signed-in";
  const isSignedOut = authStatus === "signed-out";
  const isReadOnly = isAuthenticated && !canWrite;
  const navigate = useNavigate();
  const href = useLocation({ select: (location) => location.href });
  const { sessionId, startNewSession } = useAgentSession("ai-agent-session");

  const [input, setInput] = useState(() => initialQuestion?.trim() ?? "");
  const signInNext = isSignedOut
    ? buildAgentLoginNextUrl(href, input)
    : undefined;
  const submittedQuestion = useRef<string | undefined>(undefined);
  const submittedFiles = useRef<StagedFile[]>([]);
  // The question this page offered: the linked one (`q`, which a reload
  // brings back) or a chosen starter prompt. A question typed here, or a
  // staged file, is lost by leaving, so leaving asks first (w3-routine/675).
  const [offeredInput, setOfferedInput] = useState(input);
  const [stagedFiles, setStagedFiles] = useState<StagedFile[]>([]);
  const unsentInput =
    (input.trim() !== "" && input.trim() !== offeredInput) ||
    stagedFiles.length > 0;
  const messagesContainerRef = useRef<HTMLDivElement>(null);
  const composerInputRef = useRef<HTMLTextAreaElement>(null);
  const isAutoScrollingRef = useRef(false);
  const [shouldAutoScroll, setShouldAutoScroll] = useState(true);
  const [replyCutOff, setReplyCutOff] = useState(false);

  const i18nRef = useRef(i18n);
  i18nRef.current = i18n;

  const { uploadFile } = useTempAssetUpload();
  const { fetchDownloadUrl } = useTempAssetDownloadUrl();
  // The files of a message go as links, asked for when it is sent. Until they
  // are here the composer is locked with the message in it, and Stop, New Chat
  // or leaving the page gives the sending up.
  const { run: runLinking, pending: isLinking } = usePendingAction();
  const linking = useRef<AbortController | null>(null);
  useEffect(() => () => linking.current?.abort(), []);

  const transport = useMemo(
    () =>
      new DefaultChatTransport({
        api: `${config.apiUrl}agent`,
        credentials: sessionCredentials(),
        headers: () => ({ "Accept-Language": i18nRef.current.language }),
        // The browser's zone, read per request, so the agent knows today's date
        // where the user is (w21/856).
        body: () => ({
          ledgerId: `${ledgerOwner}/${ledgerName}`,
          sessionId,
          timeZone: browserTimeZone(),
        }),
        fetch: async (url, options) => {
          const question = submittedQuestion.current;
          const response = await fetch(url as string, options as RequestInit);
          if (response.status === 401 && !options?.signal?.aborted) {
            // Reload so login reads the current session. The submitted text
            // becomes a draft again if the session expired while sending it.
            const { pathname, search, hash } = window.location;
            const next = buildAgentLoginNextUrl(
              `${pathname}${search}${hash}`,
              question,
            );
            window.location.assign(buildUnauthenticatedLoginHref(next));
          }
          return response;
        },
      }),
    [ledgerOwner, ledgerName, sessionId],
  );

  const initialMessages = useMemo<AgentUIMessage[]>(
    () => [
      {
        id: "welcome",
        role: "assistant",
        content: t("aiAgent.welcome"),
        parts: [{ type: "text", text: t("aiAgent.welcome") }],
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const {
    messages,
    setMessages,
    sendMessage,
    status,
    stop,
    error,
    clearError,
    regenerate,
    addToolApprovalResponse,
  } = useChat<AgentUIMessage>({
    transport,
    messages: initialMessages,
    sendAutomaticallyWhen: lastAssistantMessageIsCompleteWithApprovalResponses,
    onFinish: ({ message, finishReason, isAbort, isError }) => {
      // "tool-calls" with nothing to approve is a turn that ran out of steps,
      // unless the month's AI tokens stopped it, which its last part says.
      const outOfSteps =
        finishReason === "tool-calls" &&
        !message.parts.some(
          (part) =>
            part.type === ALLOWANCE_USED_UP_PART ||
            (isToolUIPart(part) && part.state === "approval-requested"),
        );
      setReplyCutOff(
        !isAbort &&
          !isError &&
          (finishReason === "length" ||
            finishReason === "content-filter" ||
            outOfSteps),
      );
    },
    onError: (chatError) => {
      if (
        chatError instanceof DOMException &&
        chatError.name === "AbortError"
      ) {
        return;
      }
      console.error("Agent chat error:", chatError);
      if (isOverAllowance(getAttachmentRefusal(chatError))) {
        setMessages((current) => current.slice(0, -1));
        setInput(submittedQuestion.current ?? "");
        setStagedFiles(restageSentFiles(submittedFiles.current));
      }
    },
  });

  const isLoading = status === "submitted" || status === "streaming";
  const isSending = isLinking || isLoading;
  const canRetryNetworkError =
    Boolean(error) &&
    getErrorMessageKey(error) === "common.errors.network" &&
    !isLoading;
  // The deployment has no AI model configured (the agent route answers 503
  // CONFIGURATION_ERROR before streaming). Keep the operator hint on screen;
  // a retry would be refused the same way.
  const notConfiguredError =
    !isLoading && error ? getConfigurationError(error) : null;
  // The month's AI tokens are used up: the same words as a turn they stopped.
  const allowanceRefusal =
    !isLoading && error ? getAllowanceRefusal(error) : null;
  // A file of the message just sent cannot be read. The conversation goes on:
  // the server tells the model about the file from the next message on.
  const attachmentRefusal =
    !isLoading && error ? getAttachmentRefusal(error) : null;

  const isAwaitingApproval = useMemo(() => {
    if (messages.length === 0) return false;
    const lastMessage = messages[messages.length - 1];
    if (lastMessage.role !== "assistant") return false;
    return lastMessage.parts.some(
      (part) => isToolUIPart(part) && part.state === "approval-requested",
    );
  }, [messages]);

  const handleNewChat = () => {
    linking.current?.abort();
    void stop();
    stagedFiles.forEach(({ previewObjectUrl }) => {
      if (previewObjectUrl) URL.revokeObjectURL(previewObjectUrl);
    });
    setStagedFiles([]);
    setInput("");
    submittedQuestion.current = undefined;
    submittedFiles.current = [];
    setReplyCutOff(false);
    setShouldAutoScroll(true);
    clearError?.();
    setMessages?.(initialMessages);
    startNewSession?.();
    requestAnimationFrame(() => {
      if (!window.matchMedia?.("(pointer: coarse)").matches) {
        composerInputRef.current?.focus();
      }
    });
  };

  useEffect(() => {
    if (
      messages.length > 1 &&
      shouldAutoScroll &&
      messagesContainerRef.current
    ) {
      isAutoScrollingRef.current = true;
      messagesContainerRef.current.scrollTop =
        messagesContainerRef.current.scrollHeight;
      requestAnimationFrame(() => {
        isAutoScrollingRef.current = false;
      });
    }
  }, [messages, shouldAutoScroll]);

  const handleScroll = () => {
    if (isAutoScrollingRef.current || !messagesContainerRef.current) return;
    const { scrollTop, scrollHeight, clientHeight } =
      messagesContainerRef.current;
    setShouldAutoScroll(Math.abs(scrollHeight - scrollTop - clientHeight) < 10);
  };

  const failStagedFile = (id: string, error: unknown) => {
    const reason = formatError(error);
    setStagedFiles((curr) => markStagedUploadFailed(curr, id, reason));
  };

  const uploadStagedFile = async ({ id, file }: StagedFile) => {
    try {
      const { objectKey } = await uploadFile(file);
      setStagedFiles((curr) => markStagedUploadSucceeded(curr, id, objectKey));
    } catch (error) {
      failStagedFile(id, error);
    }
  };

  /**
   * A link to each file, in their order. `null` when the message cannot go:
   * its sending was given up, or a file got no link. That file then says so
   * and offers Try Again, as after a failed upload.
   */
  const linkFiles = async (files: { id: string; objectKey: string }[]) => {
    const { signal } = (linking.current = new AbortController());
    const links = await Promise.race([
      Promise.allSettled(
        files.map(({ objectKey }) => fetchDownloadUrl(objectKey)),
      ),
      new Promise<void>((givenUp) => {
        signal.addEventListener("abort", () => givenUp());
      }),
    ]);
    if (!links || signal.aborted) return null;
    const urls = links.flatMap((link, index) => {
      if (link.status === "fulfilled") return [link.value];
      failStagedFile(files[index].id, link.reason);
      return [];
    });
    return urls.length === files.length ? urls : null;
  };

  const handleFilesSelected = (files: File[]) => {
    if (isSignedOut) return;
    const newEntries = createStagedEntries(files, {
      unreadable: t("aiAgent.attachmentUnreadable"),
      tooLarge: t("aiAgent.attachmentTooLarge", {
        limit: formatFileSize(MAX_ATTACHMENT_BYTES, i18n.language),
      }),
    });
    setStagedFiles((prev) => [...prev, ...newEntries]);

    for (const entry of newEntries) {
      if (entry.uploading) void uploadStagedFile(entry);
    }
  };

  const handleRetryFile = (id: string) => {
    if (isSignedOut) return;
    const entry = stagedFiles.find((sf) => sf.id === id && sf.error);
    if (!entry || entry.uploading || entry.refused) return;
    setStagedFiles((curr) =>
      curr.map((sf) =>
        sf.id === id ? { ...sf, uploading: true, error: undefined } : sf,
      ),
    );
    void uploadStagedFile(entry);
  };

  const handleRemoveFile = (id: string) => {
    setStagedFiles((prev) => removeStagedFile(prev, id));
  };

  const handleSubmit = async () => {
    const hasText = input.trim().length > 0;

    if (
      (!hasText && stagedFiles.length === 0) ||
      isSending ||
      !stagedFiles.every(isStagedFileReady)
    ) {
      return;
    }
    if (signInNext !== undefined) {
      await navigate({
        to: "/auth/login",
        search: { next: signInNext },
        ignoreBlocker: true,
      });
      return;
    }

    const messageText = hasText
      ? input.trim()
      : "Please process the attached file(s).";

    type MessagePart =
      | { type: "text"; text: string }
      | FileUIPart
      | {
          type: "data-file-upload";
          data: { objectKey: string; filename: string };
        };

    const send = (urls: string[]) => {
      const parts: MessagePart[] = [{ type: "text", text: messageText }];
      stagedFiles.forEach(({ file }, index) => {
        parts.push({
          type: "file",
          mediaType: file.type || "application/octet-stream",
          filename: file.name,
          url: urls[index],
        });
      });
      for (const { file, objectKey } of stagedFiles) {
        parts.push({
          type: "data-file-upload",
          data: { objectKey, filename: file.name },
        });
      }

      stagedFiles.forEach(({ previewObjectUrl }) => {
        if (previewObjectUrl) URL.revokeObjectURL(previewObjectUrl);
      });
      setStagedFiles([]);

      track("ai_agent_message_sent", {
        has_attachment: stagedFiles.length > 0,
        surface: "chat_input",
      });

      setShouldAutoScroll(true);
      submittedQuestion.current = input.trim();
      submittedFiles.current = stagedFiles;
      setReplyCutOff(false);
      void sendMessage({ role: "user", parts });
      setInput("");
    };

    if (stagedFiles.length === 0) {
      send([]);
      return;
    }
    await runLinking(async () => {
      const urls = await linkFiles(stagedFiles);
      if (urls) send(urls);
      return urls !== null;
    });
  };

  const hasConversation = messages.length > 1;
  const visibleMessages = useMemo(
    () => messages.filter((m) => m.id !== "welcome"),
    [messages],
  );
  const displayLedger = ledgerDisplayName ?? ledgerName;
  const heroSubtitleText = t("common.pageDescription.ask", {
    ledgerName: displayLedger,
  });
  const heroSubtitleParts =
    displayLedger && heroSubtitleText.includes(displayLedger)
      ? heroSubtitleText.split(displayLedger)
      : null;

  const handleRestorePrompt = () => {
    // Files sent with nothing typed carry a stand-in text, not the user's: the
    // box, emptied when they were sent, stays as it is.
    const typed = submittedQuestion.current ?? "";
    if (typed) setInput(typed);
    clearError?.();
    requestAnimationFrame(() => {
      const el = composerInputRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(typed.length, typed.length);
    });
  };

  const starterPrompts = useMemo(
    () => [
      {
        text: t("aiAgent.starterPromptExpenses"),
        Icon: TrendingDown,
      },
      {
        text: t("aiAgent.starterPromptNetWorth"),
        Icon: TrendingUp,
      },
      {
        text: t("aiAgent.starterPromptAssets"),
        Icon: PieChart,
      },
      {
        text: t("aiAgent.starterPromptReview"),
        Icon: ReceiptText,
      },
    ],
    [t],
  );

  const showRetryAction = !notConfiguredError && canRetryNetworkError;
  const showRestoreAction =
    hasConversation && !isOverAllowance(attachmentRefusal);

  // Unsent input keeps the page when the session ends: the notice beside
  // the composer says so instead of going to sign-in and losing it (w5/1441).
  const sessionNotice = unsentInput && (
    <div className="mb-2.5 empty:hidden">
      <DraftSessionNotice />
    </div>
  );
  const errorAlert =
    !isSending && error ? (
      <div
        role="alert"
        className="mb-2.5 flex items-start gap-2.5 rounded-xl border border-destructive/55 bg-destructive/8 px-3.5 py-3 text-sm text-foreground shadow-xs dark:border-destructive/65 dark:bg-destructive/15"
      >
        <AlertCircle
          className="mt-0.5 size-4 shrink-0 text-destructive"
          aria-hidden="true"
        />
        <div className="min-w-0 flex-1 space-y-2.5">
          <p className="break-words leading-snug text-foreground">
            {allowanceRefusal
              ? allowanceUsedUp(allowanceRefusal)
              : attachmentRefusal
                ? attachmentRefused(attachmentRefusal)
                : formatError(error)}
          </p>
          {showRetryAction || showRestoreAction ? (
            <div className="flex flex-wrap items-center gap-2">
              {showRetryAction ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="border-input bg-background/80 pointer-coarse:min-h-11"
                  disabled={isLoading}
                  onClick={() => {
                    void regenerate();
                  }}
                >
                  {t("common.tryAgain")}
                </Button>
              ) : null}
              {showRestoreAction ? (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="text-foreground/85 hover:bg-destructive/10 hover:text-foreground pointer-coarse:min-h-11"
                  onClick={handleRestorePrompt}
                >
                  {t("aiAgent.restorePrompt")}
                </Button>
              ) : null}
            </div>
          ) : null}
        </div>
        {clearError ? (
          <button
            type="button"
            onClick={() => clearError()}
            aria-label={t("common.closeDialog")}
            className="-me-1 -mt-1 flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors motion-reduce:transition-none hover:bg-destructive/10 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:size-11"
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        ) : null}
      </div>
    ) : null;
  const composerAlerts = (
    <>
      {sessionNotice}
      {errorAlert}
      {replyCutOff && !isSending && !error ? (
        <p role="status" className="mb-2.5 text-sm text-muted-foreground">
          {t("aiAgent.replyCutOff")}
        </p>
      ) : null}
    </>
  );

  const composerInput = (
    <AgentChatInput
      value={input}
      onValueChange={setInput}
      onSubmit={() => void handleSubmit()}
      onStop={() => {
        linking.current?.abort();
        void stop();
        toast.message(t("aiAgent.stopped"));
      }}
      placeholder={t("aiAgent.placeholder")}
      disabled={isSending}
      stagedFiles={stagedFiles}
      onFilesSelected={handleFilesSelected}
      attachSignInNext={signInNext}
      onRemoveFile={handleRemoveFile}
      onRetryFile={isSignedOut ? undefined : handleRetryFile}
      inputRef={composerInputRef}
      scrollPaneRef={messagesContainerRef}
    />
  );

  const ledgerBadge = (
    <div className="inline-flex items-center gap-2 rounded-full border border-border/80 bg-muted/60 px-3 py-1 text-xs font-medium text-foreground dark:border-white/12 dark:bg-secondary/60">
      <span
        className="size-2 shrink-0 rounded-full bg-primary"
        aria-hidden="true"
      />
      <span dir="auto" translate="no" className="max-w-44 truncate sm:max-w-56">
        {displayLedger}
      </span>
    </div>
  );

  const pageMetaBlocks = (
    <>
      {isAuthenticated ? <AiCfoUpgradePanel className="mb-0" /> : null}
      {signInNext !== undefined && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/80 bg-muted/50 px-4 py-3 text-sm">
          <p>{t("aiAgent.signInToAsk")}</p>
          <Button asChild size="sm" variant="outline">
            <Link to="/auth/login" search={{ next: signInNext }} ignoreBlocker>
              {t("auth.signIn")}
            </Link>
          </Button>
        </div>
      )}
      {isReadOnly ? (
        <div
          role="status"
          className="flex gap-3 rounded-xl border border-border/80 bg-muted/50 px-4 py-3 text-sm dark:border-white/12"
        >
          <LockKeyhole
            className="mt-0.5 size-4 shrink-0 text-muted-foreground"
            aria-hidden="true"
          />
          <div>
            <p className="font-medium text-foreground">
              {t("aiAgent.readOnlyTitle")}
            </p>
            <p className="text-muted-foreground">
              {t("aiAgent.readOnlyDescription")}
            </p>
          </div>
        </div>
      ) : null}
    </>
  );

  return (
    <div className="relative flex h-full min-h-0 w-full flex-col">
      <PageDraftGuard dirty={unsentInput} />
      {!hasConversation ? (
        <div
          ref={messagesContainerRef}
          data-main-scroll=""
          tabIndex={-1}
          onScroll={handleScroll}
          className="flex min-h-0 w-full flex-1 flex-col overflow-y-auto overscroll-contain outline-none"
        >
          <div className="mx-auto flex w-full max-w-2xl flex-1 flex-col justify-start gap-6 pb-8 pt-2 sm:justify-center sm:px-6 sm:pb-20 sm:pt-4 md:max-w-3xl md:px-0 lg:pb-24">
            <header className="flex flex-col items-start gap-2.5 sm:items-center sm:text-center">
              {ledgerBadge}
              <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
                {t("aiAgent.title", { ledgerName: ledgerDisplayName })}
              </h1>
              <p className="max-w-xl text-sm leading-relaxed text-muted-foreground sm:text-base">
                {heroSubtitleParts ? (
                  <>
                    {heroSubtitleParts[0]}
                    <span
                      translate="no"
                      className="whitespace-nowrap font-medium text-foreground/90"
                    >
                      {displayLedger}
                    </span>
                    {heroSubtitleParts.slice(1).join(displayLedger)}
                  </>
                ) : (
                  heroSubtitleText
                )}
              </p>
            </header>

            {pageMetaBlocks}

            {!isAwaitingApproval && (
              <div className="space-y-4">
                <div>
                  {composerAlerts}
                  {composerInput}
                </div>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {starterPrompts.map(({ text, Icon }) => (
                    <button
                      key={text}
                      type="button"
                      disabled={isLinking}
                      onClick={() => {
                        setInput(text);
                        setOfferedInput(text);
                        requestAnimationFrame(() => {
                          const el = composerInputRef.current;
                          if (!el) return;
                          el.focus();
                          el.setSelectionRange(text.length, text.length);
                        });
                      }}
                      className="group flex min-h-12 cursor-pointer items-center gap-3 rounded-xl border border-border/90 bg-card px-3.5 py-3 text-start text-sm font-medium text-foreground shadow-xs transition-[border-color,background-color] motion-reduce:transition-none hover:border-primary hover:bg-accent/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:border-white/15 dark:bg-card/90 dark:hover:border-primary dark:hover:bg-accent/50"
                    >
                      <span
                        aria-hidden="true"
                        className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary dark:bg-primary/15"
                      >
                        <Icon className="h-4 w-4" />
                      </span>
                      <span className="min-w-0 flex-1 leading-snug">
                        {text}
                      </span>
                      <CornerDownLeft
                        aria-hidden="true"
                        className="h-4 w-4 shrink-0 text-muted-foreground transition-colors motion-reduce:transition-none group-hover:text-primary"
                      />
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      ) : (
        <>
          <div className="mx-auto flex w-full max-w-3xl shrink-0 items-center justify-between gap-2 border-b border-border/75 pb-2.5 pt-0.5 sm:pb-3 dark:border-white/12">
            <div className="flex min-w-0 flex-col gap-0.5 sm:flex-row sm:items-center sm:gap-2.5">
              <h1 className="truncate text-base font-semibold tracking-tight text-foreground sm:text-lg">
                {t("aiAgent.title", { ledgerName: ledgerDisplayName })}
              </h1>
              <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground sm:hidden">
                <span
                  className="size-1.5 shrink-0 rounded-full bg-primary"
                  aria-hidden="true"
                />
                <span dir="auto" translate="no" className="max-w-44 truncate">
                  {displayLedger}
                </span>
              </span>
              <div className="hidden sm:block">{ledgerBadge}</div>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleNewChat}
              className="shrink-0 gap-1.5 border-input pointer-coarse:min-h-11"
            >
              <SquarePen className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t("aiAgent.newChat")}</span>
            </Button>
          </div>

          <div
            ref={messagesContainerRef}
            data-main-scroll=""
            tabIndex={-1}
            onScroll={handleScroll}
            className="min-h-0 w-full flex-1 overflow-y-auto overscroll-contain outline-none"
          >
            <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 pb-8 pt-4">
              {pageMetaBlocks}
              <AgentMessageList
                messages={visibleMessages}
                isLoading={isLoading}
                addToolApprovalResponse={addToolApprovalResponse}
              />
              {composerAlerts}
            </div>
          </div>

          {!shouldAutoScroll && (
            <Button
              onClick={() => {
                setShouldAutoScroll(true);
                messagesContainerRef.current?.scrollTo({
                  top: messagesContainerRef.current.scrollHeight,
                  behavior: smoothScrollBehavior(),
                });
              }}
              variant="outline"
              size="icon-sm"
              className="absolute bottom-24 left-1/2 z-50 -translate-x-1/2 rounded-full border-input bg-background/95 shadow-md backdrop-blur sm:bottom-28"
              aria-label={t("aiAgent.scrollToBottom")}
            >
              <ChevronDown className="h-4 w-4" />
            </Button>
          )}

          {!isAwaitingApproval && (
            <div className="relative z-40 shrink-0">
              <div className="pointer-events-none absolute inset-x-0 -top-8 h-8 bg-gradient-to-t from-background to-transparent" />
              <div className="mx-auto w-full max-w-3xl pb-1 pt-2 sm:pb-2">
                {composerInput}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
