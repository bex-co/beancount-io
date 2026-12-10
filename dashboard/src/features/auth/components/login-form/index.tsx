import { useId, useLayoutEffect, useMemo, useRef } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Link } from "@tanstack/react-router";
import { Button } from "@/common/components/ui/button";
import { Input } from "@/common/components/ui/input";
import { Label } from "@/common/components/ui/label";
import { PasswordInput } from "@/features/auth/components/password-input";
import { Alert, AlertDescription } from "@/common/components/ui/alert";
import { useTranslations } from "@/common/hooks/use-translations";
import { ScriptRequiredNotice } from "@/features/auth/components/script-required-notice";
import { useHydrated } from "@/common/hooks/use-hydrated";
import { useDeploymentInfo } from "@/common/hooks/use-deployment-info";

type LoginFormData = {
  email: string;
  password: string;
};

export type LoginFormProps = {
  onSubmit: (data: LoginFormData) => Promise<void>;
  isLoading: boolean;
  serverError: string;
  /** Where to get help with the refusal in `serverError`, when there is one. */
  supportHref?: string;
  showForgotPasswordLink?: boolean;
  showSignUpLink?: boolean;
  onForgotPasswordClick?: () => void;
  onRegisterClick?: () => void;
  onRecoveryClick?: (email: string) => void;
  /** Validated destination shared by sign-up and sign-in links. */
  returnTo?: string;
};

export function LoginForm({
  onSubmit,
  isLoading,
  serverError,
  supportHref,
  showForgotPasswordLink = true,
  showSignUpLink = true,
  onForgotPasswordClick,
  onRegisterClick,
  onRecoveryClick,
  returnTo,
}: LoginFormProps) {
  const { t } = useTranslations();
  const { oidcProviderName } = useDeploymentInfo();

  const loginSchema = useMemo(
    () =>
      z.object({
        email: z
          .string()
          .min(1, t("auth.emailRequired"))
          .email(t("auth.emailInvalid"))
          .transform((email) => email.toLowerCase().trim()),
        // No length floor: the 8 characters of `password-rule.ts` bind a
        // password being chosen, and an account's older one may be shorter.
        // A floor here only contradicted the one sign-up states.
        password: z
          .string()
          .min(1, t("auth.passwordRequired"))
          .max(128, t("auth.passwordMaxLength")),
      }),
    [t],
  );

  const {
    register,
    handleSubmit,
    trigger,
    getValues,
    setFocus,
    formState: { errors, isSubmitting },
  } = useForm<LoginFormData>({
    resolver: zodResolver(loginSchema),
    // Checked on submit, then as the reader corrects a field. An error that
    // appeared on blur moved the links below it while the mouse was still
    // down, so the click that left the field was lost (w5/1549).
    mode: "onSubmit",
    reValidateMode: "onChange",
  });

  const hydrated = useHydrated();
  const submitButton = useRef<HTMLButtonElement>(null);
  const serverErrorId = useId();
  useLayoutEffect(() => {
    if (!serverError || isLoading || isSubmitting) return;
    // A focused submit button loses focus when it becomes disabled.
    const active = document.activeElement;
    if (active === document.body || active === submitButton.current) {
      setFocus("password");
    }
  }, [serverError, isLoading, isSubmitting, setFocus]);

  return (
    // Defence in depth: a native submission puts fields in a body, not
    // the URL. The disabled button below stops it happening at all.
    <form
      className="space-y-6"
      method="post"
      onSubmit={handleSubmit(onSubmit)}
      noValidate
    >
      <div className="space-y-2">
        <Label htmlFor="email" className="text-foreground">
          {t("auth.emailAddress")}
        </Label>
        <Input
          id="email"
          type="email"
          autoComplete="email"
          placeholder={t("auth.enterYourEmail")}
          className="w-full bg-muted"
          {...register("email")}
          aria-invalid={errors.email ? true : undefined}
          aria-describedby={errors.email ? "email-error" : undefined}
        />
        {errors.email && (
          <p id="email-error" role="alert" className="text-sm text-destructive">
            {errors.email.message}
          </p>
        )}
      </div>

      <div className="space-y-2">
        <Label htmlFor="password">{t("auth.password")}</Label>
        <PasswordInput
          id="password"
          autoComplete="current-password"
          placeholder={t("auth.enterYourPassword")}
          className="w-full bg-muted"
          maxLength={128}
          {...register("password")}
          aria-invalid={errors.password ? true : undefined}
          aria-describedby={
            errors.password
              ? "password-error"
              : serverError
                ? serverErrorId
                : undefined
          }
        />
        {showForgotPasswordLink && (
          <div className="flex justify-end -mt-1">
            {onForgotPasswordClick ? (
              <button
                type="button"
                onClick={onForgotPasswordClick}
                className="text-sm font-medium text-muted-foreground hover:text-primary/80 transition-colors"
              >
                {t("auth.forgotPassword")}
              </button>
            ) : (
              <Link
                to="/auth/forgot-password"
                // Carry the current search along (each route's schema strips
                // what it doesn't declare) so a `?next=` destination survives
                // the login ⇄ forgot-password hop.
                search={(prev) => ({ ...prev, next: returnTo })}
                className="text-sm font-medium text-muted-foreground hover:text-primary/80 transition-colors"
              >
                {t("auth.forgotPassword")}
              </Link>
            )}
          </div>
        )}
        {errors.password && (
          <p
            id="password-error"
            role="alert"
            className="text-sm text-destructive"
          >
            {errors.password.message}
          </p>
        )}
      </div>

      {serverError && (
        <Alert variant="destructive" id={serverErrorId}>
          <AlertDescription>
            {serverError}
            {supportHref && (
              <>
                {" "}
                <a
                  href={supportHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-medium underline underline-offset-4"
                >
                  {t("auth.contactSupport")}
                </a>
              </>
            )}
          </AlertDescription>
        </Alert>
      )}

      {onRecoveryClick && (
        <Button
          type="button"
          variant="outline"
          className="w-full"
          disabled={!hydrated || isSubmitting || isLoading}
          onClick={async () => {
            if (await trigger("email")) onRecoveryClick(getValues("email"));
          }}
        >
          {t("auth.recoveryTitle")}
        </Button>
      )}

      <ScriptRequiredNotice />
      <Button
        ref={submitButton}
        type="submit"
        disabled={!hydrated || isSubmitting || isLoading}
        className="w-full"
        size="lg"
      >
        {isSubmitting || isLoading
          ? `${t("auth.signIn")}...`
          : t("auth.signIn")}
      </Button>

      {oidcProviderName && (
        <Button asChild variant="outline" className="w-full" size="lg">
          <a
            href={`/api-gateway/auth/oidc/start${
              returnTo ? `?next=${encodeURIComponent(returnTo)}` : ""
            }`}
          >
            {t("auth.signInWith", { name: oidcProviderName })}
          </a>
        </Button>
      )}

      {showSignUpLink && (
        <div className="text-sm text-muted-foreground">
          {t("auth.dontHaveAccount")}{" "}
          {onRegisterClick ? (
            <button
              type="button"
              onClick={onRegisterClick}
              className="text-primary hover:text-primary/80 transition-colors font-medium"
            >
              {t("auth.signUp")}
            </button>
          ) : (
            <Link
              to="/auth/sign-up"
              // Carry the current search along (each route's schema strips
              // what it doesn't declare) so a `?next=` destination — e.g. the
              // pricing page mid-checkout — survives the login ⇄ sign-up hop.
              search={(prev) => ({ ...prev, next: returnTo })}
              className="text-primary hover:text-primary/80 transition-colors font-medium"
            >
              {t("auth.signUp")}
            </Link>
          )}
        </div>
      )}
    </form>
  );
}
