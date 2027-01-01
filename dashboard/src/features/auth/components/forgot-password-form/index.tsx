import { useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { CheckCircle2, MailX } from "lucide-react";
import { CombinedGraphQLErrors } from "@apollo/client/errors";
import { useMutation, useQuery } from "@apollo/client/react";
import { Button } from "@/common/components/ui/button";
import { Input } from "@/common/components/ui/input";
import { Label } from "@/common/components/ui/label";
import { Alert, AlertDescription } from "@/common/components/ui/alert";
import {
  DeploymentFeatureFlagsDocument,
  SendForgotPasswordLinkDocument,
  SendForgotPasswordLinkWithoutReturnDocument,
} from "@/graphql/definitions";
import { useTranslations } from "@/common/hooks/use-translations";
import { useErrorMessage } from "@/common/lib/errors/error-message";
import { getSafeRedirectPath } from "@/common/lib/auth/auth";

type ForgotPasswordFormProps = {
  onBackToSignIn?: () => void;
  /** Where the user was going: the mailed link leads back there. */
  returnTo?: string;
};

/**
 * Whether the API refused a request for how it is written, which it does
 * before any mail: it predates `returnTo` (the two are deployed separately),
 * or its own check of the path is stricter than ours, as for a very long one.
 */
function isRefusedAsWritten(error: unknown): boolean {
  return (
    CombinedGraphQLErrors.is(error) &&
    error.errors.some(
      ({ extensions }) =>
        extensions?.code === "GRAPHQL_VALIDATION_FAILED" ||
        extensions?.code === "BAD_USER_INPUT",
    )
  );
}

const createForgotPasswordSchema = (t: (key: string) => string) =>
  z.object({
    email: z.email(t("auth.emailInvalid")),
  });

function BackToSignIn({ onClick }: { onClick?: () => void }) {
  const { t } = useTranslations();
  const className =
    "text-sm font-medium text-primary hover:text-primary/80 transition-colors";

  return (
    <div className="text-center">
      {onClick ? (
        <button type="button" onClick={onClick} className={className}>
          {t("auth.backToSignIn")}
        </button>
      ) : (
        <Link
          to="/auth/login"
          // Carry the current search along (each route's schema strips what
          // it doesn't declare) so a `?next=` destination survives cancelled
          // password recovery.
          search={(prev) => prev}
          className={className}
        >
          {t("auth.backToSignIn")}
        </Link>
      )}
    </div>
  );
}

export function ForgotPasswordForm({
  onBackToSignIn,
  returnTo,
}: ForgotPasswordFormProps) {
  const { t } = useTranslations();
  const formatError = useErrorMessage();
  // A server with no mail provider can never deliver the link (ADR029 D4).
  // Until the answer arrives, or if it fails, the form behaves as before.
  const { data: flags } = useQuery(DeploymentFeatureFlagsDocument);
  const emailUnavailable = flags?.featureFlags.emailDelivery === false;
  const [success, setSuccess] = useState(false);
  const [error, setError] = useState("");
  const [sendLink] = useMutation(SendForgotPasswordLinkDocument);
  const [sendLinkWithoutReturn] = useMutation(
    SendForgotPasswordLinkWithoutReturnDocument,
  );

  const forgotPasswordSchema = useMemo(
    () => createForgotPasswordSchema(t),
    [t],
  );
  type ForgotPasswordFormData = z.infer<typeof forgotPasswordSchema>;

  const {
    register,
    handleSubmit,
    watch,
    formState: { errors, isSubmitting },
  } = useForm<ForgotPasswordFormData>({
    resolver: zodResolver(forgotPasswordSchema),
    mode: "onTouched",
  });

  const emailValue = watch("email");
  const isEmailValid = useMemo(() => {
    if (!emailValue) return false;
    return forgotPasswordSchema.safeParse({ email: emailValue }).success;
  }, [emailValue, forgotPasswordSchema]);

  const requestMail = async (email: string) => {
    const next = getSafeRedirectPath(returnTo);
    if (next) {
      try {
        return await sendLink({ variables: { email, returnTo: next } });
      } catch (err: unknown) {
        // The reset matters more than the way back: ask for it alone.
        if (!isRefusedAsWritten(err)) throw err;
      }
    }
    return sendLinkWithoutReturn({ variables: { email } });
  };

  const onSubmit = async (data: ForgotPasswordFormData) => {
    setError("");
    setSuccess(false);

    try {
      const response = await requestMail(data.email);

      if (response.data?.sendForgotPasswordLink.success) {
        setSuccess(true);
      } else {
        setError(t("auth.failedToSendResetEmail"));
      }
    } catch (err: unknown) {
      setError(formatError(err));
    }
  };

  if (emailUnavailable) {
    return (
      <div className="space-y-6">
        <div className="flex flex-col items-center justify-center space-y-4 py-8">
          <MailX className="h-16 w-16 text-muted-foreground" aria-hidden />
          <div className="text-center space-y-2">
            <h1 className="text-2xl font-bold">{t("auth.emailUnavailable")}</h1>
            <p className="text-sm text-muted-foreground max-w-sm">
              {t("auth.emailUnavailableDescription")}
            </p>
          </div>
        </div>
        <BackToSignIn onClick={onBackToSignIn} />
      </div>
    );
  }

  if (success) {
    return (
      <div className="space-y-6">
        <div className="flex flex-col items-center justify-center space-y-4 py-8">
          <div className="relative">
            <div className="absolute inset-0 flex items-center justify-center">
              <div className="h-20 w-20 rounded-full bg-primary/10 animate-ping" />
            </div>
            <CheckCircle2 className="relative h-20 w-20 text-primary animate-in zoom-in duration-500" />
          </div>
          <div className="text-center space-y-2">
            <h2 className="text-lg font-semibold">{t("auth.emailSent")}</h2>
            <p className="text-sm text-muted-foreground max-w-sm">
              {t("auth.emailSentDescription")}
            </p>
          </div>
        </div>
        <BackToSignIn onClick={onBackToSignIn} />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="space-y-1 text-center">
        <h1 className="text-2xl font-bold">{t("auth.forgotYourPassword")}</h1>
        <p className="text-sm text-muted-foreground">
          {t("auth.enterEmailForReset")}
        </p>
      </div>

      {/* Not server-rendered today; the method keeps a native
          submission out of the URL if that ever changes. */}
      <form
        method="post"
        className="space-y-4"
        onSubmit={handleSubmit(onSubmit)}
      >
        <div className="space-y-2">
          <Label htmlFor="forgot-password-email">
            {t("auth.emailAddress")}
          </Label>
          <Input
            id="forgot-password-email"
            type="email"
            autoComplete="email"
            placeholder={t("auth.enterYourEmail")}
            className="w-full"
            {...register("email")}
            aria-invalid={errors.email ? true : undefined}
            aria-describedby={
              errors.email ? "forgot-password-email-error" : undefined
            }
          />
          {errors.email && (
            <p
              id="forgot-password-email-error"
              role="alert"
              className="text-sm text-destructive"
            >
              {errors.email.message}
            </p>
          )}
        </div>

        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}

        <Button
          type="submit"
          disabled={isSubmitting || !isEmailValid}
          className="w-full"
          size="lg"
        >
          {isSubmitting ? t("auth.sending") : t("auth.sendResetLink")}
        </Button>
      </form>

      <BackToSignIn onClick={onBackToSignIn} />
    </div>
  );
}
