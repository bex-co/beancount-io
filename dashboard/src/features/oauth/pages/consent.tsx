import { useState } from "react";
import { getRouteApi, Link, useLocation } from "@tanstack/react-router";
import { Button } from "@/common/components/ui/button";
import { Alert, AlertDescription } from "@/common/components/ui/alert";
import { SignedInAs } from "@/common/components/signed-in-as";
import { useTranslations } from "@/common/hooks/use-translations";
import { useAllLedgers } from "@/common/hooks/use-all-ledgers";
import { getErrorMessageKey } from "@/common/lib/errors/error-message";
import { useDeploymentInfo } from "@/common/hooks/use-deployment-info";
import { ForgotPasswordForm } from "@/features/auth/components/forgot-password-form";
import { AuthPageLayout } from "@/features/auth/components/auth-page-layout";
import { ConsentRequest } from "@/features/oauth/components/consent-request";
import { ConsentPageTitle } from "@/features/oauth/components/consent-page-title";
import {
  ConsentLoginStep,
  ConsentOtpStep,
  ConsentRegisterStep,
} from "@/features/oauth/components/consent-steps";

import { describeMobileScopes } from "@/features/oauth/funcs/mobile-scope-copy";
import type { ConsentRequester } from "@/features/oauth/funcs/consent-requester";

const routeApi = getRouteApi("/oauth/consent");

// "otp" variant requires sessionId + email; "register"/"login"/"ledger" are simple
type OAuthState =
  | { step: "login" | "forgot_password" | "register" | "ledger" }
  | { step: "otp"; sessionId: string; email: string };

/**
 * ADR 019 D4: before approval, say where the code goes, what the app calls
 * itself (labelled as its own claim), who vouches for a CIMD client, and warn
 * when every redirect is this computer.
 */
function RequesterSummary({ requester }: { requester: ConsentRequester }) {
  const { t } = useTranslations();
  const { redirect, clientName, vouchedBy, loopbackOnly } = requester;
  return (
    <section
      aria-label={t("auth.oauthRequesterHeading")}
      className="space-y-2 rounded-md border p-3 text-sm"
    >
      <p className="font-medium">
        {t("auth.oauthRequesterRedirect", { host: redirect })}
      </p>
      <p className="text-muted-foreground">
        {clientName
          ? t("auth.oauthRequesterName", { name: clientName })
          : t("auth.oauthRequesterUnnamed")}
      </p>
      {vouchedBy && (
        <p className="text-muted-foreground">
          {t("auth.oauthRequesterVouchedBy", { host: vouchedBy })}
        </p>
      )}
      {loopbackOnly && (
        <Alert>
          <AlertDescription>
            {t("auth.oauthRequesterLoopbackWarning")}
          </AlertDescription>
        </Alert>
      )}
    </section>
  );
}

function LedgerStep({
  uid,
  scope,
  requester,
}: {
  uid: string;
  scope?: string;
  requester: ConsentRequester;
}) {
  const { t } = useTranslations();
  const [selected, setSelected] = useState<string | null>(null);
  const [accountWide, setAccountWide] = useState(false);
  const [error, setError] = useState("");
  const { data, loading, error: readError, refetch } = useAllLedgers();

  const ledgers = data?.listLedgers ?? [];
  const canApprove =
    accountWide || ledgers.some((ledger) => ledger.fullName === selected);

  return (
    <>
      <RequesterSummary requester={requester} />
      {readError && (
        <Alert variant="destructive">
          <AlertDescription className="flex flex-wrap items-center gap-2">
            <span>{t(getErrorMessageKey(readError))}</span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void refetch().catch(() => undefined)}
            >
              {t("common.tryAgain")}
            </Button>
          </AlertDescription>
        </Alert>
      )}
      {loading && ledgers.length === 0 ? (
        <p role="status" className="text-sm text-muted-foreground">
          {t("page.dashboard.loadingLedgers")}
        </p>
      ) : ledgers.length === 0 && !readError ? (
        <div className="space-y-3">
          <Alert>
            <AlertDescription>
              {t("auth.oauthNoLedgersMessage")}
            </AlertDescription>
          </Alert>
          <Button asChild variant="outline" className="w-full">
            <Link
              to="/auth/welcome"
              search={{ oauthUid: uid, oauthScope: scope }}
            >
              {t("page.dashboard.createLedger")}
            </Link>
          </Button>
        </div>
      ) : ledgers.length > 0 ? (
        <div className="space-y-2">
          {ledgers.map((ledger) => (
            <label
              key={ledger.id}
              // The radio is visually hidden, so its keyboard focus is drawn
              // on the card, apart from the selected style.
              className={`flex items-center gap-3 p-3 rounded-md border cursor-pointer transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring has-[:focus-visible]:ring-offset-2 has-[:focus-visible]:ring-offset-background ${
                selected === ledger.fullName
                  ? "border-primary bg-primary/5"
                  : "border-border hover:bg-muted/50"
              }`}
            >
              <input
                type="radio"
                name="ledger"
                value={ledger.fullName}
                checked={selected === ledger.fullName}
                onChange={() => {
                  setSelected(ledger.fullName);
                  setAccountWide(false);
                }}
                className="sr-only"
              />
              <div className="flex-1 min-w-0">
                <p className="font-medium text-sm">{ledger.name}</p>
                <p className="text-xs text-muted-foreground truncate">
                  {ledger.fullName}
                </p>
              </div>
            </label>
          ))}
        </div>
      ) : null}
      {scope && (
        <>
          <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
            {describeMobileScopes(scope, t).map((permission) => (
              <li key={permission}>{permission}</li>
            ))}
          </ul>
          <label className="flex items-start gap-3 rounded-md border p-3 cursor-pointer">
            <input
              type="radio"
              name="ledger"
              checked={accountWide}
              onChange={() => {
                setAccountWide(true);
                setSelected(null);
              }}
            />
            <span>
              <span className="block font-medium text-sm">
                {t("auth.oauthAllLedgers")}
              </span>
              <span className="block text-xs text-muted-foreground">
                {t("auth.oauthAllLedgersDescription")}
              </span>
            </span>
          </label>
        </>
      )}
      <SignedInAs />
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {((!loading && scope) || ledgers.length > 0) && (
        <form
          method="POST"
          action={`/oauth/consent?${new URLSearchParams({ uid })}`}
          onSubmit={(e) => {
            if (!canApprove) {
              e.preventDefault();
              setError(t("auth.oauthLedgerRequired"));
            }
          }}
        >
          {accountWide ? (
            <input type="hidden" name="accountWide" value="true" />
          ) : (
            <input type="hidden" name="ledgerId" value={selected ?? ""} />
          )}
          {scope && <input type="hidden" name="scope" value={scope} />}
          <Button type="submit" disabled={!canApprove} className="w-full">
            {t("auth.oauthApproveAccess")}
          </Button>
        </form>
      )}
      <form
        method="POST"
        action={`/oauth/consent?${new URLSearchParams({ uid })}`}
      >
        <Button
          type="submit"
          name="decision"
          value="cancel"
          variant="outline"
          className="w-full"
        >
          {t("common.cancel")}
        </Button>
      </form>
    </>
  );
}

export default function OAuthConsentPage() {
  const { uid, scope } = routeApi.useSearch();
  const { initialStep } = routeApi.useLoaderData();
  const { href } = useLocation();
  const { selfHost } = useDeploymentInfo();
  const [state, setState] = useState<OAuthState>({ step: initialStep });

  if (state.step === "ledger") {
    return (
      <ConsentRequest
        key={`decision:${uid}`}
        path="/oauth/consent"
        uid={uid}
        titleKey="auth.oauthChooseLedger"
        descriptionKey="auth.oauthSelectLedger"
      >
        {(requester) => (
          <LedgerStep uid={uid} scope={scope} requester={requester} />
        )}
      </ConsentRequest>
    );
  }

  const authPage = (
    <AuthPageLayout>
      <div className="space-y-8">
        {state.step === "login" && (
          <ConsentLoginStep
            onSuccess={() => setState({ step: "ledger" })}
            onForgotPasswordClick={() => setState({ step: "forgot_password" })}
            onRegisterClick={() => setState({ step: "register" })}
            titleKey="auth.oauthSignInToContinue"
            descriptionKey="auth.oauthAppWantsAccess"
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
            onSignedIn={() => setState({ step: "ledger" })}
            onSignInClick={() => setState({ step: "login" })}
            withDefaultLedger={true}
            titleKey="auth.oauthRegisterToContinue"
            descriptionKey="auth.oauthAppWantsAccess"
            showLegalLinks={!selfHost}
          />
        )}
        {state.step === "otp" && (
          <ConsentOtpStep
            sessionId={state.sessionId}
            email={state.email}
            onSuccess={() => setState({ step: "ledger" })}
            onBack={() => setState({ step: "register" })}
          />
        )}
      </div>
    </AuthPageLayout>
  );

  return (
    <ConsentRequest
      key={`auth:${uid}`}
      path="/oauth/consent"
      uid={uid}
      titleKey="auth.oauthSignInToContinue"
      auth
    >
      {authPage}
    </ConsentRequest>
  );
}
