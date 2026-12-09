import { useQuery } from "@apollo/client/react";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/common/components/ui/popover";
import { Button } from "@/common/components/ui/button";
import { cn } from "@/common/lib/utils/utils";
import { Input } from "@/common/components/ui/input";
import {
  Tabs,
  TabsList,
  TabsTrigger,
  TabsContent,
} from "@/common/components/ui/tabs";
import {
  GetLedgerArchiveDownloadUrlDocument,
  type GetLedgerArchiveDownloadUrlQuery,
  type GetLedgerArchiveDownloadUrlQueryVariables,
} from "@/graphql/definitions";
import { GitBranch, Copy, Check, KeyRound, Download } from "lucide-react";
import { useState, useEffect, useId, useRef } from "react";
import { Link, useHydrated } from "@tanstack/react-router";
import { useTranslations } from "@/common/hooks/use-translations";
import { useErrorMessage } from "@/common/lib/errors/error-message";
import { toast } from "sonner";
import { Authenticated } from "@/common/components/authenticated";
import { useLedger } from "@/common/providers/ledger-provider";
import { useDeploymentInfo } from "@/common/hooks/use-deployment-info";
import { useSafeReturnPath } from "@/common/hooks/use-safe-return-path";

interface LedgerCloneUrlMenuProps {
  ledgerId: string;
  /** Icon only below 768px, where a pane header has no room for its label. */
  compact?: boolean;
}

interface CloneUrlInputProps {
  url: string;
  copyLabel: string;
  /**
   * Elements that name this field — its protocol tab and the popup heading, so
   * the two URL boxes read as "HTTP Clone Repository" and "SSH Clone
   * Repository". The copy button's label names the action, not the field, and
   * the URL itself is the value rather than the name.
   */
  labelledBy: string;
}

/**
 * Clone URL input component with copy button
 * Displays a read-only input field with URL and a copy button
 * Manages its own copy status internally
 */
export function CloneUrlInput({
  url,
  copyLabel,
  labelledBy,
}: CloneUrlInputProps) {
  const { t } = useTranslations();
  const [copied, setCopied] = useState<boolean>(false);
  const timerRef = useRef<ReturnType<typeof setTimeout>>(null);

  // Cleanup timer on unmount
  useEffect(() => {
    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
      }
    };
  }, []);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      toast.success(t("common.copiedToClipboard"));
      // Clear any existing timer
      if (timerRef.current) {
        clearTimeout(timerRef.current);
      }
      timerRef.current = setTimeout(() => setCopied(false), 2000);
    } catch (err) {
      console.error("Failed to copy URL:", err);
      toast.error(t("common.copyFailed"));
    }
  };

  return (
    <div className="flex gap-2 flex-row items-center">
      <Input
        value={url}
        readOnly
        aria-labelledby={labelledBy}
        // A long address says it goes on; Copy has all of it.
        className="font-mono text-base text-ellipsis flex-1 md:text-xs pointer-coarse:h-11"
      />
      <Button
        size="sm"
        variant="outline"
        onClick={handleCopy}
        className="shrink-0 pointer-coarse:size-11"
        aria-label={copyLabel}
      >
        {copied ? (
          <Check className="h-4 w-4 text-green-600" />
        ) : (
          <Copy className="h-4 w-4" />
        )}
      </Button>
    </div>
  );
}

/**
 * What Git needs to sign in over HTTPS, under the HTTP clone URL.
 *
 * Git asks for a password there; the account password is being phased out on
 * that endpoint in favor of a token (w3-routine/m68). A self-hosted server also signs
 * Git in through bea (w22/m12), so there the command comes first; the managed
 * service keeps SSH keys for that. Its own component so the deployment is
 * asked only once someone opens the HTTP tab, not on every ledger page.
 */
function HttpsCredentialHint() {
  const { t } = useTranslations();
  const { selfHost } = useDeploymentInfo();
  return (
    <p className="mt-2 text-xs text-muted-foreground">
      {selfHost && (
        <>
          {t("ledgerEditor.httpsBeaHint", {
            command: "bea cloud git setup",
          })}{" "}
        </>
      )}
      {t("ledgerEditor.httpsCredentialHint")}{" "}
      <Link
        to="/settings/api-keys"
        className="underline underline-offset-2 hover:text-foreground"
      >
        {t("ledgerEditor.createAccessToken")}
      </Link>
    </p>
  );
}

function GuestCloneAccess() {
  const { t } = useTranslations();
  const { signUpOpen } = useDeploymentInfo();
  const next = useSafeReturnPath();

  return (
    <div className="flex flex-wrap items-center gap-2 px-4 py-3">
      <Button
        asChild
        size="sm"
        className="h-auto min-h-8 max-w-full whitespace-normal pointer-coarse:min-h-11"
      >
        <Link to="/auth/login" search={{ next }}>
          {t("ledgerEditor.signInToClone")}
        </Link>
      </Button>
      {signUpOpen && (
        <Button
          asChild
          size="sm"
          variant="ghost"
          className="pointer-coarse:min-h-11"
        >
          <Link to="/auth/sign-up" search={{ next }}>
            {t("auth.signUp")}
          </Link>
        </Button>
      )}
    </div>
  );
}

/**
 * Ledger clone URL menu component
 * Displays a popover menu with HTTP and SSH clone URLs in GitHub style
 * Features tabs to switch between HTTPS and SSH, input with copy button, and footer actions
 */
export default function LedgerCloneUrlMenu({
  ledgerId,
  compact = false,
}: LedgerCloneUrlMenuProps) {
  const { t } = useTranslations();
  const hydrated = useHydrated();
  const headingId = useId();
  const httpTabId = useId();
  const sshTabId = useId();
  const formatError = useErrorMessage();
  const { ledgerData } = useLedger();
  const { httpUrl, sshUrl } = ledgerData;
  // A deployment that serves no Git over SSH returns no SSH address (w1/m46):
  // offer only what works there, rather than an address nothing answers.
  const [activeTab, setActiveTab] = useState<string>("ssh");
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState<boolean>(false);
  /**
   * The archive URL, kept only when the browser refused to open it for us.
   *
   * Discovery is a round trip, so by the time it answers the click that
   * started it may no longer count as a user gesture and `window.open` returns
   * null without throwing. The lookup succeeded, so the URL is good — offer it
   * as a plain link the reader can activate with a fresh gesture instead of
   * silently re-enabling the button and saying nothing.
   */
  const [blockedDownloadUrl, setBlockedDownloadUrl] = useState<string | null>(
    null,
  );
  const { refetch: fetchArchiveUrl } = useQuery<
    GetLedgerArchiveDownloadUrlQuery,
    GetLedgerArchiveDownloadUrlQueryVariables
  >(GetLedgerArchiveDownloadUrlDocument, {
    variables: { ledgerId },
    skip: true,
  });

  const handleDownloadZip = async () => {
    // Archive discovery can reject (transport or server error). Without this the
    // rejection became an unhandled promise and the popover said nothing.
    setDownloadError(null);
    setBlockedDownloadUrl(null);
    setDownloading(true);
    try {
      const result = await fetchArchiveUrl({ ledgerId });
      const downloadUrl = result.data?.getLedgerArchiveDownloadUrl?.downloadUrl;
      if (!downloadUrl) {
        setDownloadError(t("ledgerEditor.downloadZipFailed"));
        return;
      }
      if (!window.open(downloadUrl, "_blank")) {
        setBlockedDownloadUrl(downloadUrl);
      }
    } catch (err) {
      console.error("Failed to prepare ZIP download:", err);
      setDownloadError(formatError(err) || t("ledgerEditor.downloadZipFailed"));
    } finally {
      // Always re-enable so the user can retry.
      setDownloading(false);
    }
  };

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          disabled={!hydrated}
          aria-label={compact ? t("ledgerEditor.gitClone") : undefined}
          className={cn(
            "pointer-coarse:min-h-11 pointer-coarse:px-4 data-[state=open]:bg-accent dark:data-[state=open]:bg-accent",
            compact &&
              "max-md:size-8 max-md:px-0 max-md:pointer-coarse:size-11 max-md:pointer-coarse:px-0",
          )}
        >
          <GitBranch aria-hidden="true" className="h-4 w-4 md:me-1" />
          <span className={compact ? "hidden md:inline" : undefined}>
            {t("ledgerEditor.gitClone")}
          </span>
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        // Never wider than the screen less a 12px gutter each side.
        collisionPadding={12}
        className="w-[min(24rem,calc(100vw-1.5rem))] p-0"
        // Radix gives this popup role="dialog"; point it at the heading that
        // is already on screen rather than inventing a second name.
        aria-labelledby={headingId}
      >
        <div className="flex flex-col">
          {/* Header */}
          <div className="px-4 py-3 border-b">
            <h2 id={headingId} className="text-base font-semibold md:text-sm">
              {t("ledgerEditor.cloneRepository")}
            </h2>
          </div>

          <Authenticated fallback={<GuestCloneAccess />}>
            <Tabs
              className="p-4"
              value={sshUrl ? activeTab : "https"}
              onValueChange={setActiveTab}
            >
              <TabsList
                className={`grid w-full pointer-coarse:h-12 ${sshUrl ? "grid-cols-2" : "grid-cols-1"}`}
              >
                <TabsTrigger value="https" className="text-xs">
                  <span id={httpTabId}>HTTP</span>
                </TabsTrigger>
                {sshUrl && (
                  <TabsTrigger value="ssh" className="text-xs">
                    <span id={sshTabId}>SSH</span>
                  </TabsTrigger>
                )}
              </TabsList>
              <TabsContent value="https">
                <CloneUrlInput
                  url={httpUrl}
                  copyLabel={t("ledgerEditor.copyHttpCloneUrl")}
                  labelledBy={`${httpTabId} ${headingId}`}
                />
                <HttpsCredentialHint />
              </TabsContent>
              {sshUrl && (
                <TabsContent value="ssh">
                  <CloneUrlInput
                    url={sshUrl}
                    copyLabel={t("ledgerEditor.copySshCloneUrl")}
                    labelledBy={`${sshTabId} ${headingId}`}
                  />
                </TabsContent>
              )}
            </Tabs>
          </Authenticated>

          {/* Footer */}
          <div className="border-t px-4 py-3 space-y-1">
            {sshUrl && (
              <Authenticated>
                <Link
                  to="/settings/ssh-keys"
                  className="flex items-center gap-2 py-2 px-2 rounded-md hover:bg-accent transition-colors text-sm"
                >
                  <KeyRound className="h-4 w-4" />
                  <span>{t("ledgerEditor.manageSshKeys")}</span>
                </Link>
              </Authenticated>
            )}
            <button
              onClick={handleDownloadZip}
              disabled={downloading}
              className="flex items-center gap-2 py-2 px-2 rounded-md hover:bg-accent transition-colors text-sm w-full text-left cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <Download className="h-4 w-4" />
              <span>{t("ledgerEditor.downloadZip")}</span>
            </button>
            {downloadError && (
              <p role="alert" className="px-2 text-xs text-destructive">
                {downloadError}
              </p>
            )}
            {blockedDownloadUrl && (
              <div role="status" className="space-y-1 px-2">
                <p className="text-xs text-muted-foreground">
                  {t("ledgerEditor.downloadZipBlocked")}
                </p>
                <a
                  href={blockedDownloadUrl}
                  download
                  className="flex items-center gap-2 rounded-md py-2 text-sm underline underline-offset-2 hover:bg-accent"
                >
                  <Download className="h-4 w-4" />
                  <span>{t("ledgerEditor.downloadZip")}</span>
                </a>
              </div>
            )}
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}
