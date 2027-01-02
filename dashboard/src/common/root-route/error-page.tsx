import { useEffect } from "react";
import { Link, useHydrated, useNavigate } from "@tanstack/react-router";
import { Home, ArrowLeft, AlertTriangle } from "lucide-react";
import { Button } from "@/common/components/ui/button.tsx";
import { useTranslations } from "@/common/hooks/use-translations.ts";
import type { ErrorComponentProps } from "@tanstack/react-router";
import { PageSEO } from "@/common/components/seo/page-seo";
import { isUnauthenticatedError } from "@/common/apollo/links/auth-error-link";
import {
  useGoOnWhenAnswered,
  useTryAgain,
} from "@/common/hooks/use-load-again";
import { useSafeReturnPath } from "@/common/hooks/use-safe-return-path";
import { ErrorDetails } from "@/common/components/error-details";
import { getErrorMessageKey } from "@/common/lib/errors/error-message";

/**
 * Global error page component
 * Displays a user-friendly error page when route validation or other errors occur
 *
 * This is also the single place that catches UNAUTHENTICATED errors thrown by
 * a route `loader` (e.g. `context.client.query(...) → throw`) before any page
 * component mounts — most commonly a hard page load/reload with an
 * expired/revoked token. Every route without its own `errorComponent` falls
 * back to this one (`LoadErrorPage`), so redirecting to login here covers the
 * whole app instead of requiring each loader to handle auth errors itself.
 *
 * It fills the screen, or the pane of the ledger whose page it stands for.
 */
export default function ErrorPage({ error }: ErrorComponentProps) {
  const { t } = useTranslations();
  const hydrated = useHydrated();
  const navigate = useNavigate();
  const tryAgain = useTryAgain();
  useGoOnWhenAnswered();
  // The whole destination, not just its path, so a query and an anchor
  // survive the trip through login.
  const next = useSafeReturnPath();

  const unauthenticated = isUnauthenticatedError(error);

  useEffect(() => {
    if (!unauthenticated) return;
    void navigate({
      to: "/auth/login",
      search: { next },
    });
  }, [unauthenticated, next, navigate]);

  const handleGoBack = () => {
    window.history.back();
  };

  // Extract a user-friendly error message
  const errorMessage =
    (error instanceof Error && error.message) || t("common.errorOccurred");

  // Check if it's a validation error (common for search params)
  const isValidationError =
    errorMessage.includes("validation") ||
    errorMessage.includes("invalid") ||
    errorMessage.includes("parse") ||
    error?.constructor?.name === "ZodError";

  // A recognized failure category (a gateway 502, a network failure, …)
  // names itself truthfully instead of the generic page copy (w3-routine/646).
  const mappedDescription = t(
    getErrorMessageKey(error, "common.errorDescription"),
  );

  return (
    <>
      <PageSEO
        titleKey="seo.error.title"
        descriptionKey="seo.error.description"
        noIndex
      />
      <div className="min-h-screen flex items-center-safe justify-center bg-background px-4 sm:px-6 lg:px-8 in-data-ledger-layout:min-h-0 in-data-ledger-layout:flex-1 in-data-ledger-layout:overflow-auto in-data-ledger-layout:px-0">
        <div className="w-full max-w-2xl text-center space-y-8">
          {/* Icon Section */}
          <div className="flex justify-center">
            <div className="rounded-full bg-destructive/10 p-6">
              <AlertTriangle className="h-16 w-16 text-destructive" />
            </div>
          </div>

          {/* Content Section */}
          <div role="alert" className="space-y-4">
            <h1 className="text-4xl font-bold tracking-tight text-foreground">
              {unauthenticated
                ? t("auth.signIn")
                : isValidationError
                  ? t("common.invalidParameters")
                  : t("common.errorTitle")}
            </h1>
            <p className="text-lg text-muted-foreground max-w-md mx-auto">
              {unauthenticated
                ? t("common.errors.unauthenticated")
                : isValidationError
                  ? t("common.invalidParametersDescription")
                  : mappedDescription}
            </p>
          </div>

          {/* Action Buttons */}
          {!unauthenticated && (
            <div className="flex flex-col sm:flex-row items-center justify-center gap-4 pt-4">
              <Button
                asChild
                variant="default"
                size="lg"
                className="min-w-[140px]"
              >
                <Link to="/">
                  <Home className="mr-2 h-4 w-4" />
                  {t("common.goHome")}
                </Link>
              </Button>
              <Button
                variant="outline"
                size="lg"
                onClick={handleGoBack}
                disabled={!hydrated}
                className="min-w-[140px]"
              >
                <ArrowLeft className="me-2 h-4 w-4 rtl:rotate-180" />
                {t("common.goBack")}
              </Button>
              <Button
                variant="outline"
                size="lg"
                {...tryAgain}
                className="min-w-[140px]"
              >
                {t("common.tryAgain")}
              </Button>
            </div>
          )}
          {!unauthenticated && (
            <ErrorDetails error={error} className="mx-auto max-w-md" />
          )}
        </div>
      </div>
    </>
  );
}
