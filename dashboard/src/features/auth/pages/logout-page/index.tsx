import { useEffect, useState } from "react";
import { useLocation } from "@tanstack/react-router";
import { LogOut, Loader2, CheckCircle } from "lucide-react";
import { Button } from "@/common/components/ui/button";
import { useHydrated } from "@/common/hooks/use-hydrated";
import { useRootContext } from "@/common/hooks/use-root-context";
import { useTranslations } from "@/common/hooks/use-translations";
import { PageSEO } from "@/common/components/seo/page-seo";
import { useMutation } from "@apollo/client/react";
import { LogoutDocument } from "@/graphql/definitions";
import { clearUserId } from "@/common/analytics";
import { redirectToLogin } from "@/features/auth/lib/redirect-to-login";
import { clearStoredQueryHistories } from "@/common/lib/storage/query-history-storage";

declare module "@tanstack/react-router" {
  interface HistoryState {
    /** Set by the app's own Log out buttons: sign out without asking. */
    signOut?: boolean;
  }
}

/**
 * Signs out at once when one of the app's Log out buttons opened it. Any other
 * way in (a typed address, a link, a tab from before a deploy) says who is
 * still signed in and waits for the button.
 */
export default function LogoutPage() {
  const { t } = useTranslations();
  const [logoutMutation] = useMutation(LogoutDocument);
  const email = useRootContext().userProfile?.email;
  const hydrated = useHydrated();
  const openedByButton = useLocation({
    select: (location) => location.state.signOut === true,
  });
  const [confirmed, setConfirmed] = useState(false);
  // History state survives a reload but never reaches the server, whose markup
  // always asks: hydrate that first, then read the state.
  const signingOut = confirmed || (hydrated && openedByButton);
  const [status, setStatus] = useState<"logging-out" | "success">(
    "logging-out",
  );

  useEffect(() => {
    if (!signingOut) return;

    const performLogout = async () => {
      // Show logging out status
      setStatus("logging-out");

      // Wait a bit for smooth animation
      await new Promise((resolve) => setTimeout(resolve, 800));

      // Call backend logout mutation to clear httpOnly cookie and revoke token
      await logoutMutation().catch((err) => {
        // Non-blocking: even if this fails, continue with local cleanup
        console.warn("Backend logout request failed:", err);
      });

      // Clear analytics identity so post-logout events aren't attributed to
      // the previous user.
      clearUserId();

      // The next visitor of this browser must not see this user's BQL
      // queries (w5/1130).
      clearStoredQueryHistories();

      // Show success status
      setStatus("success");

      // Wait a bit to show success state
      await new Promise((resolve) => setTimeout(resolve, 600));

      // Replacing the document clears Apollo and React state without resetting
      // live authenticated queries after the backend has revoked the session.
      redirectToLogin();
    };

    void performLogout();
  }, [logoutMutation, signingOut]);

  return (
    <>
      <PageSEO
        titleKey="seo.logout.title"
        descriptionKey="seo.logout.description"
        noIndex
      />
      <div className="min-h-screen flex flex-col items-center justify-center bg-gradient-to-br from-background to-muted/20">
        <div className="space-y-8">
          {/* Animated icon */}
          <div className="flex justify-center">
            <div className="relative">
              <div className="absolute inset-0 bg-primary/20 rounded-full" />
              <div className="relative bg-primary rounded-full p-6">
                <LogOut className="h-12 w-12 text-primary-foreground" />
              </div>
            </div>
          </div>

          {/* Status message */}
          <div className="text-center space-y-3">
            {!signingOut && (
              <>
                {email && (
                  <h1 className="px-4 text-2xl font-semibold wrap-anywhere">
                    {t("auth.oauthIdentitySignedInAs", { email })}
                  </h1>
                )}
                <Button
                  size="lg"
                  disabled={!hydrated}
                  onClick={() => setConfirmed(true)}
                >
                  {t("auth.logout")}
                </Button>
              </>
            )}
            {signingOut && status === "logging-out" && (
              <>
                <div className="flex items-center justify-center gap-3">
                  <Loader2 className="h-6 w-6 animate-spin text-primary" />
                  <h2 className="text-2xl font-semibold">
                    {t("auth.loggingOut")}
                  </h2>
                </div>
                <p className="text-muted-foreground">
                  {t("auth.loggingOutMessage")}
                </p>
              </>
            )}
            {status === "success" && (
              <>
                <div className="flex items-center justify-center gap-3">
                  <CheckCircle className="h-6 w-6 text-green-500 animate-in zoom-in duration-200" />
                  <h2 className="text-2xl font-semibold text-green-500">
                    {t("common.success")}
                  </h2>
                </div>
                <p className="text-muted-foreground">
                  {t("auth.redirectingToLogin")}
                </p>
              </>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
