import { useLocation, useNavigate, useSearch } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useApolloClient } from "@apollo/client/react";
import { PageSEO } from "@/common/components/seo/page-seo";
import { decodeLedgerId } from "@/common/lib/utils/encode";
import { getUserDefaultLedger } from "@/common/lib/utils/ledger-utils";
import { getSafeRedirectPath } from "@/common/lib/auth/auth";
import { hardNavigate } from "@/common/lib/navigation/hard-navigate";
import { useTranslations } from "@/common/hooks/use-translations";
import { useLoginForm } from "@/features/auth/hooks/use-login-form";
import { useDeploymentInfo } from "@/common/hooks/use-deployment-info";
import { useHydrated } from "@/common/hooks/use-hydrated";
import { LoginForm } from "@/features/auth/components/login-form";
import { SignInRecovery } from "@/features/auth/components/sign-in-recovery";
import { AuthPageLayout } from "@/features/auth/components/auth-page-layout";
import { AuthFrameBoundary } from "@/features/auth/components/auth-frame-boundary";
import { Alert, AlertDescription } from "@/common/components/ui/alert";
import { postLegacyMobileAuthToken } from "@/common/providers/react-native-bridge-provider/legacy-auth-bridge";
import type { Token } from "@/common/types/token";
import { oidcErrorKey } from "@/features/auth/lib/oidc-error";

export default function LoginPage() {
  const navigate = useNavigate();
  const search = useSearch({ from: "/auth/login/" });
  const { href } = useLocation();
  const hydrated = useHydrated();
  const { t } = useTranslations();
  const client = useApolloClient();
  const { signUpOpen } = useDeploymentInfo();
  const [recoveryEmail, setRecoveryEmail] = useState<string>();
  const recovering = Boolean(search.recovery) || recoveryEmail !== undefined;

  // A full-page redirect cannot include a fragment it never received. The
  // browser carries it to the sign-in URL, where the hydrated page can read it.
  const hashAt = hydrated ? href.indexOf("#") : -1;
  const inheritedHash =
    hashAt !== -1 && search.next && !search.next.includes("#")
      ? href.slice(hashAt)
      : "";
  const safeNext = getSafeRedirectPath(
    search.next && search.next + inheritedHash,
  );

  useEffect(() => {
    if (!inheritedHash || !safeNext) return;
    void navigate({
      to: "/auth/login",
      search: { ...search, next: safeNext },
      hash: "",
      replace: true,
      resetScroll: false,
    });
  }, [inheritedHash, navigate, safeNext, search]);

  const onSuccess = async (token: Token) => {
    postLegacyMobileAuthToken(token.accessToken, "password");
    // An explicit `?next=` states the visitor's intent (e.g. the marketing
    // /pricing page mid-checkout, or requireAuth's original destination) and
    // outranks the default-ledger convenience jump. It may target a
    // cross-app page this router has no route for, so navigate the document.
    if (safeNext) {
      hardNavigate(safeNext);
      return;
    }
    const defaultLedger = await getUserDefaultLedger(client);
    if (defaultLedger) {
      const { ledgerOwner, ledgerName } = decodeLedgerId(defaultLedger.id);
      void navigate({ to: `/ledger/${ledgerOwner}/${ledgerName}` });
    } else {
      void navigate({ to: "/auth/welcome" });
    }
  };
  const { onSubmit, isLoading, serverError, isRateLimited } = useLoginForm({
    onSuccess,
  });

  return (
    <>
      <PageSEO
        titleKey="seo.login.title"
        descriptionKey="seo.login.description"
        noIndex={Boolean(search.recovery)}
      />
      {search.recovery ? <meta name="referrer" content="no-referrer" /> : null}
      <AuthFrameBoundary titleKey="auth.signIn">
        <AuthPageLayout>
          <div className="space-y-8">
            <div className="space-y-2">
              <h1 className="text-3xl font-bold text-foreground">
                {t(recovering ? "auth.recoveryTitle" : "auth.welcomeBack")}
              </h1>
              <p className="text-muted-foreground">
                {t(
                  recovering
                    ? "auth.recoveryDescription"
                    : "auth.signInToAccount",
                )}
              </p>
            </div>
            {search.reason === "expired" && (
              <Alert>
                <AlertDescription>
                  {t("auth.loginSessionExpiredMessage")}
                </AlertDescription>
              </Alert>
            )}
            {search.oidcError && (
              <Alert variant="destructive">
                <AlertDescription>
                  {t(oidcErrorKey(search.oidcError))}
                </AlertDescription>
              </Alert>
            )}
            {recovering ? (
              <SignInRecovery
                key={search.recovery ?? "request"}
                challengeId={search.recovery}
                initialEmail={recoveryEmail}
                returnTo={safeNext}
                onSuccess={onSuccess}
                onBack={() => {
                  setRecoveryEmail(undefined);
                  if (search.recovery)
                    void navigate({
                      to: "/auth/login",
                      search: { next: safeNext, reason: search.reason },
                      replace: true,
                    });
                }}
              />
            ) : (
              <LoginForm
                onSubmit={onSubmit}
                isLoading={isLoading}
                serverError={serverError}
                onRecoveryClick={isRateLimited ? setRecoveryEmail : undefined}
                showSignUpLink={signUpOpen}
                returnTo={safeNext}
              />
            )}
          </div>
        </AuthPageLayout>
      </AuthFrameBoundary>
    </>
  );
}
