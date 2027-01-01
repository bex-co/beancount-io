import {
  WifiOff,
  RefreshCw,
  ArrowLeft,
  BookX,
  ServerCrash,
  AlertTriangle,
  LayoutDashboard,
  LogIn,
  Clock,
} from "lucide-react";
import { Link } from "@tanstack/react-router";
import { EXACT_PAGE_LINK } from "@/common/lib/navigation/active-options";
import { Button } from "@/common/components/ui/button.tsx";
import { useTranslations } from "@/common/hooks/use-translations.ts";
import { ErrorDetails } from "@/common/components/error-details";
import { getErrorMessageKey } from "@/common/lib/errors/error-message";

type ErrorVariant = keyof typeof VARIANT_CONFIG;

const VARIANT_BY_MESSAGE_KEY: Partial<Record<string, ErrorVariant>> = {
  "common.errors.notFound": "not-found",
  "common.errors.forbidden": "not-found",
  "common.errors.internal": "server",
  "common.errors.unauthenticated": "unauthenticated",
  "common.errors.rateLimited": "rate-limited",
  "common.errors.serviceUnavailable": "unavailable",
  "common.errors.network": "network",
};

function classifyError(error?: Error | null): ErrorVariant {
  if (!error) return "unknown";
  const { message } = error;

  // Asked first, as the shared words call any refusal by HTTP status an
  // outage. In the browser the message is all that is left of an error that
  // the server met (w4/1009).
  if (/too many requests|status code 429/i.test(message)) return "rate-limited";

  // With such an error comes the key of its words (src/router.tsx), so that
  // the page says the same before and after its scripts have loaded.
  const variant = VARIANT_BY_MESSAGE_KEY[getErrorMessageKey(error)];
  if (variant) return variant;

  if (/network|fetch|connection/i.test(message)) return "network";
  if (/not found|does not exist/i.test(message)) return "not-found";
  if (/internal server error|500/i.test(message)) return "server";
  return "unknown";
}

/** `badge` is an HTTP status, or the key of a word. */
const VARIANT_CONFIG = {
  "not-found": {
    badge: 404,
    Icon: BookX,
    iconColor: "text-amber-500",
    badgeClass:
      "bg-amber-500/10 text-amber-600 dark:text-amber-400 ring-amber-500/20",
    glowClass: "bg-amber-500/10",
    titleKey: "common.pageNotFound",
    descriptionKey: "common.pageNotFoundDescription",
  },
  network: {
    badge: "common.error",
    Icon: WifiOff,
    iconColor: "text-orange-500",
    badgeClass:
      "bg-orange-500/10 text-orange-600 dark:text-orange-400 ring-orange-500/20",
    glowClass: "bg-orange-500/10",
    titleKey: "common.networkConnectionFailed",
    descriptionKey: "common.networkErrorDescription",
  },
  unavailable: {
    badge: "common.error",
    Icon: ServerCrash,
    iconColor: "text-orange-500",
    badgeClass:
      "bg-orange-500/10 text-orange-600 dark:text-orange-400 ring-orange-500/20",
    glowClass: "bg-orange-500/10",
    titleKey: "common.failedToLoadLedger",
    descriptionKey: "common.errors.serviceUnavailable",
  },
  server: {
    badge: 500,
    Icon: ServerCrash,
    iconColor: "text-destructive",
    badgeClass: "bg-destructive/10 text-destructive ring-destructive/20",
    glowClass: "bg-destructive/10",
    titleKey: "common.errorTitle",
    descriptionKey: "common.errorDescription",
  },
  unauthenticated: {
    badge: "common.signInRequired",
    Icon: LogIn,
    iconColor: "text-amber-500",
    badgeClass:
      "bg-amber-500/10 text-amber-600 dark:text-amber-400 ring-amber-500/20",
    glowClass: "bg-amber-500/10",
    titleKey: "auth.signIn",
    descriptionKey: "common.errors.unauthenticated",
  },
  // The reason and what to do about it, in the shared localized words.
  "rate-limited": {
    badge: 429,
    Icon: Clock,
    iconColor: "text-amber-500",
    badgeClass:
      "bg-amber-500/10 text-amber-600 dark:text-amber-400 ring-amber-500/20",
    glowClass: "bg-amber-500/10",
    titleKey: "common.failedToLoadLedger",
    descriptionKey: "common.errors.rateLimited",
  },
  unknown: {
    badge: "common.error",
    Icon: AlertTriangle,
    iconColor: "text-destructive",
    badgeClass: "bg-destructive/10 text-destructive ring-destructive/20",
    glowClass: "bg-destructive/10",
    titleKey: "common.failedToLoadLedger",
    descriptionKey: "common.unexpectedError",
  },
} as const;

export function LedgerLayoutError({
  onBackToDashboard,
  onRetry,
  error,
}: {
  onBackToDashboard: () => void;
  onRetry: () => void;
  error?: Error | null;
}) {
  const { t } = useTranslations();
  const variant = classifyError(error);
  const config = VARIANT_CONFIG[variant];
  const { Icon } = config;

  const title = t(config.titleKey);
  const description = t(config.descriptionKey);

  return (
    <div className="h-screen bg-background flex flex-col overflow-hidden">
      {/* Decorative radial glow */}
      <div
        aria-hidden
        className={`pointer-events-none absolute inset-0 flex items-center justify-center`}
      >
        <div
          className={`h-[520px] w-[520px] rounded-full blur-3xl opacity-25 ${config.glowClass}`}
        />
      </div>

      {/* Slim top bar */}
      <header className="relative z-10 flex h-14 shrink-0 items-center border-b border-border/50 px-4">
        <button
          onClick={onBackToDashboard}
          className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors"
        >
          <ArrowLeft className="h-4 w-4 rtl:rotate-180" />
          {t("common.back")}
        </button>
      </header>

      {/* Main content — vertically centered in remaining space */}
      <main className="relative z-10 flex flex-1 items-center justify-center p-6">
        <div className="w-full max-w-md space-y-10 text-center">
          {/* Icon + badge */}
          <div className="space-y-4">
            <div className="flex justify-center">
              <div
                className={`rounded-2xl p-5 ring-1 ring-inset ${config.badgeClass}`}
              >
                <Icon
                  className={`h-12 w-12 ${config.iconColor}`}
                  strokeWidth={1.5}
                />
              </div>
            </div>

            <span
              className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset ${config.badgeClass}`}
            >
              {typeof config.badge === "number"
                ? config.badge
                : t(config.badge)}
            </span>
          </div>

          {/* Text */}
          <div className="space-y-3">
            <h1 className="text-3xl font-bold tracking-tight text-foreground">
              {title}
            </h1>
            <p className="text-sm leading-relaxed text-muted-foreground">
              {description}
            </p>
          </div>

          {/* Actions */}
          <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
            {variant === "unauthenticated" ? (
              <Button
                size="lg"
                className="w-full sm:w-auto min-w-[160px]"
                asChild
              >
                <Link to="/auth/login">
                  <LogIn className="mr-2 h-4 w-4" />
                  {t("auth.signIn")}
                </Link>
              </Button>
            ) : (
              <>
                <Button
                  size="lg"
                  className="w-full sm:w-auto min-w-[160px]"
                  asChild
                >
                  <Link to="/ledger" {...EXACT_PAGE_LINK}>
                    <LayoutDashboard className="mr-2 h-4 w-4" />
                    {t("page.dashboard.goToDashboard")}
                  </Link>
                </Button>
                <Button
                  variant="outline"
                  size="lg"
                  onClick={onRetry}
                  className="w-full sm:w-auto min-w-[160px]"
                >
                  <RefreshCw className="mr-2 h-4 w-4" />
                  {t("common.tryAgain")}
                </Button>
              </>
            )}
          </div>

          {/* Not for the two outcomes that are not failures of the app. */}
          {error &&
            variant !== "unauthenticated" &&
            variant !== "not-found" && <ErrorDetails error={error} />}
        </div>
      </main>
    </div>
  );
}
