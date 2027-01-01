import { useState } from "react";
import { getRouteApi, useLocation } from "@tanstack/react-router";
import { Button } from "@/common/components/ui/button";
import { useTranslations } from "@/common/hooks/use-translations";
import { ForgotPasswordForm } from "@/features/auth/components/forgot-password-form";
import { AuthPageLayout } from "@/features/auth/components/auth-page-layout";
import { ConsentRequest } from "@/features/oauth/components/consent-request";
import { ConsentPageTitle } from "@/features/oauth/components/consent-page-title";
import {
  ConsentLoginStep,
  ConsentOtpStep,
  ConsentRegisterStep,
} from "@/features/oauth/components/consent-steps";

const routeApi = getRouteApi("/oauth/identity-consent");

// "otp" variant requires sessionId + email; "login"/"register"/"approve" are simple.
// Unlike the MCP consent page (features/oauth/pages/consent.tsx), there is no
// ledger-selection step — this provider proves identity only (see
// backend-v2/src/features/oauth/api/identity-oidc-route.ts).
type IdentityOAuthState =
  | { step: "login" | "forgot_password" | "register" | "approve" }
  | { step: "otp"; sessionId: string; email: string };

function ApproveStep({ uid, email }: { uid: string; email?: string }) {
  const { t } = useTranslations();

  return (
    <>
      {email && (
        <p className="text-xs text-muted-foreground">
          {t("auth.oauthIdentitySignedInAs", { email })}
        </p>
      )}
      <form method="POST" action={`/oauth/identity-consent?uid=${uid}`}>
        <Button type="submit" className="w-full">
          {t("auth.oauthApproveAccess")}
        </Button>
      </form>
    </>
  );
}

export default function IdentityOAuthConsentPage() {
  const { uid } = routeApi.useSearch();
  const { href } = useLocation();
  const { initialStep, email: sessionEmail } = routeApi.useLoaderData();
  const [state, setState] = useState<IdentityOAuthState>({
    step: initialStep,
  });
  const [approvedEmail, setApprovedEmail] = useState(sessionEmail);

  if (state.step === "approve") {
    return (
      <ConsentRequest
        key={`decision:${uid}`}
        path="/oauth/identity-consent"
        uid={uid}
        titleKey="auth.oauthIdentityApproveTitle"
        descriptionKey="auth.oauthIdentityApproveDescription"
      >
        {() => <ApproveStep uid={uid} email={approvedEmail} />}
      </ConsentRequest>
    );
  }

  const authPage = (
    <AuthPageLayout>
      <div className="space-y-8">
        {state.step === "login" && (
          <ConsentLoginStep
            onSuccess={() => setState({ step: "approve" })}
            onForgotPasswordClick={() => setState({ step: "forgot_password" })}
            onRegisterClick={() => setState({ step: "register" })}
            titleKey="auth.oauthSignInToContinue"
            descriptionKey="auth.oauthIdentityWantsAccess"
          />
        )}
        {state.step === "forgot_password" && (
          <>
            <ConsentPageTitle titleKey="auth.forgotYourPassword" />
            <ForgotPasswordForm
              // The mailed link opens a page of its own.
              returnTo={href}
              onBackToSignIn={() => setState({ step: "login" })}
            />
          </>
        )}
        {state.step === "register" && (
          <ConsentRegisterStep
            onSuccess={(sessionId, email) =>
              setState({ step: "otp", sessionId, email })
            }
            onSignedIn={(email) => {
              setApprovedEmail(email);
              setState({ step: "approve" });
            }}
            onSignInClick={() => setState({ step: "login" })}
            withDefaultLedger={false}
            titleKey="auth.oauthRegisterToContinue"
            descriptionKey="auth.oauthIdentityWantsAccess"
          />
        )}
        {state.step === "otp" && (
          <ConsentOtpStep
            sessionId={state.sessionId}
            email={state.email}
            onSuccess={() => {
              setApprovedEmail(state.email);
              setState({ step: "approve" });
            }}
            onBack={() => setState({ step: "register" })}
          />
        )}
      </div>
    </AuthPageLayout>
  );

  return (
    <ConsentRequest
      key={`auth:${uid}`}
      path="/oauth/identity-consent"
      uid={uid}
      titleKey="auth.oauthSignInToContinue"
      auth
    >
      {authPage}
    </ConsentRequest>
  );
}
