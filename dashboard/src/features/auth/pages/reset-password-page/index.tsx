import { useEffect, useState } from "react";
import { useSearch, Link } from "@tanstack/react-router";
import { getSafeRedirectPath } from "@/common/lib/auth/auth";
import { redirectToLogin } from "@/common/lib/auth/redirect-to-login";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useQuery, useMutation } from "@apollo/client/react";
import { Button } from "@/common/components/ui/button";
import { Label } from "@/common/components/ui/label";
import { PasswordInput } from "@/features/auth/components/password-input";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/common/components/ui/card";
import { Alert, AlertDescription } from "@/common/components/ui/alert";
import { Skeleton } from "@/common/components/ui/skeleton";
import {
  ValidateEmailTokenDocument,
  ResetPasswordDocument,
  type ValidateEmailTokenQuery,
  type ValidateEmailTokenQueryVariables,
  type ResetPasswordMutation,
  type ResetPasswordMutationVariables,
} from "@/graphql/definitions";
import { useQueryRetry } from "@/common/hooks/use-query-retry";
import { useTranslations } from "@/common/hooks/use-translations";
import { useErrorMessage } from "@/common/lib/errors/error-message";
import { PageSEO } from "@/common/components/seo/page-seo";
import {
  newPasswordSchema,
  useNewPasswordErrorMessage,
} from "@/features/auth/lib/password-rule";

type ResetPasswordFormData = {
  newPassword: string;
  confirmPassword: string;
};

/**
 * Reset password page component
 * Validates email token and allows user to reset their password
 */
export default function ResetPasswordPage() {
  const { t } = useTranslations();
  const formatError = useErrorMessage();
  const formatResetError = useNewPasswordErrorMessage();
  const search = useSearch({ from: "/auth/reset-password" });
  const [error, setError] = useState("");
  const [success, setSuccess] = useState(false);

  // Create Zod schema with translated messages
  const resetPasswordSchema = z
    .object({
      newPassword: newPasswordSchema(t),
      confirmPassword: z.string().min(1, t("auth.confirmPasswordRequired")),
    })
    .refine((data) => data.newPassword === data.confirmPassword, {
      message: t("auth.passwordsDoNotMatch"),
      path: ["confirmPassword"],
    });

  // Get token from search params (optional)
  const token = (search as { token?: string })?.token;
  // Where the user was going when they asked for the link. Checked here again:
  // anybody can write an address of this page.
  const next = getSafeRedirectPath(search.next);

  useEffect(() => {
    if (!success) return;
    // Redirect to login after 2 seconds. A document load, not a router
    // navigation: the reset ended this browser's session too, and the
    // router still holds the signed-in profile it loaded before.
    const timer = setTimeout(
      () => redirectToLogin(window.location, next),
      2000,
    );
    return () => clearTimeout(timer);
  }, [success, next]);

  // Query to validate the email token
  const {
    data: validationData,
    loading: isValidating,
    error: validationError,
    refetch: refetchValidation,
  } = useQuery<ValidateEmailTokenQuery, ValidateEmailTokenQueryVariables>(
    ValidateEmailTokenDocument,
    {
      variables: { token: token || "" },
      skip: !token,
    },
  );
  // A retried check keeps its unavailable card, busy, until it settles.
  const validationRetry = useQueryRetry(validationError, refetchValidation);

  // Mutation to reset password
  const [resetPassword, { loading: isResetting }] = useMutation<
    ResetPasswordMutation,
    ResetPasswordMutationVariables
  >(ResetPasswordDocument);

  // Initialize react-hook-form with zod validation
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<ResetPasswordFormData>({
    resolver: zodResolver(resetPasswordSchema),
    // Checked on submit, then as the reader corrects a field, so leaving a
    // field never moves the links and buttons below it mid-click (w5/1549).
    mode: "onSubmit",
    reValidateMode: "onChange",
  });

  const onSubmit = async (data: ResetPasswordFormData) => {
    setError("");
    setSuccess(false);

    try {
      const response = await resetPassword({
        variables: {
          token: token!,
          newPassword: data.newPassword,
        },
      });

      if (response.data?.resetPassword.success) {
        setSuccess(true);
      } else {
        setError(t("auth.failedToResetPassword"));
      }
    } catch (err: unknown) {
      setError(formatResetError(err));
    }
  };

  // Validation could not be performed (transport/server failure). The link may
  // well still be valid, so offer a retry instead of declaring it expired. The
  // card stays through the retry, ahead of the validating skeleton.
  if (token && validationRetry.failure) {
    return (
      <>
        <PageSEO
          titleKey="seo.resetPassword.title"
          descriptionKey="seo.resetPassword.description"
          noIndex
        />
        <main className="min-h-screen flex items-center justify-center bg-background py-12 px-4 sm:px-6 lg:px-8">
          <div className="w-full max-w-md">
            <Card>
              <CardHeader className="space-y-1">
                <CardTitle className="text-2xl font-bold text-center">
                  <h1>{t("auth.tokenValidationUnavailable")}</h1>
                </CardTitle>
                <CardDescription className="text-center">
                  {t("auth.tokenValidationUnavailableDescription")}
                </CardDescription>
              </CardHeader>
              <CardContent>
                <Alert variant="destructive">
                  <AlertDescription>
                    {formatError(validationRetry.failure)}
                  </AlertDescription>
                </Alert>
                <Button
                  type="button"
                  onClick={validationRetry.retry}
                  disabled={validationRetry.retrying}
                  loading={validationRetry.retrying}
                  className="mt-4 w-full"
                  size="lg"
                >
                  {t("common.tryAgain")}
                </Button>
                <div className="mt-4 text-center">
                  <Link
                    to="/auth/login"
                    search={{ next }}
                    className="text-sm font-medium text-muted-foreground hover:text-primary/80 transition-colors"
                  >
                    {t("auth.backToSignIn")}
                  </Link>
                </div>
              </CardContent>
            </Card>
          </div>
        </main>
      </>
    );
  }

  // Show skeleton while validating token
  if (isValidating) {
    return (
      <>
        <PageSEO
          titleKey="seo.resetPassword.title"
          descriptionKey="seo.resetPassword.description"
          noIndex
        />
        <main className="min-h-screen flex items-center justify-center bg-background py-12 px-4 sm:px-6 lg:px-8">
          <div className="w-full max-w-md">
            <Card>
              <CardHeader className="space-y-1">
                <h1 className="sr-only">{t("auth.resetYourPassword")}</h1>
                <Skeleton className="h-8 w-64 mx-auto" />
                <Skeleton className="h-4 w-80 mx-auto" />
              </CardHeader>
              <CardContent className="space-y-4">
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-10 w-full" />
              </CardContent>
            </Card>
          </div>
        </main>
      </>
    );
  }

  // Show error if the token is missing or validation confirmed it is invalid
  if (!token || !validationData?.validateEmailToken.isValid) {
    return (
      <>
        <PageSEO
          titleKey="seo.resetPassword.title"
          descriptionKey="seo.resetPassword.description"
          noIndex
        />
        <main className="min-h-screen flex items-center justify-center bg-background py-12 px-4 sm:px-6 lg:px-8">
          <div className="w-full max-w-md">
            <Card>
              <CardHeader className="space-y-1">
                <CardTitle className="text-2xl font-bold text-center">
                  <h1>{t("auth.tokenExpired")}</h1>
                </CardTitle>
                <CardDescription className="text-center">
                  {t("auth.tokenExpiredDescription")}
                </CardDescription>
              </CardHeader>
              <CardContent>
                <Alert variant="destructive">
                  <AlertDescription>
                    {t("auth.tokenExpiredMessage")}
                  </AlertDescription>
                </Alert>
                <Button asChild className="mt-4 w-full" size="lg">
                  <Link to="/auth/forgot-password" search={{ next }}>
                    {t("auth.requestNewResetLink")}
                  </Link>
                </Button>
                <div className="mt-4 text-center">
                  <Link
                    to="/auth/login"
                    search={{ next }}
                    className="text-sm font-medium text-muted-foreground hover:text-primary/80 transition-colors"
                  >
                    {t("auth.backToSignIn")}
                  </Link>
                </div>
              </CardContent>
            </Card>
          </div>
        </main>
      </>
    );
  }

  // Show success message after password reset
  if (success) {
    return (
      <>
        <PageSEO
          titleKey="seo.resetPassword.title"
          descriptionKey="seo.resetPassword.description"
          noIndex
        />
        <main className="min-h-screen flex items-center justify-center bg-background py-12 px-4 sm:px-6 lg:px-8">
          <div className="w-full max-w-md">
            <Card>
              <CardContent className="pt-6">
                <div className="flex flex-col items-center justify-center space-y-4 py-8">
                  <div className="text-center space-y-2">
                    <h1 className="text-lg font-semibold text-primary">
                      {t("auth.passwordResetSuccessful")}
                    </h1>
                    <p className="text-sm text-muted-foreground">
                      {t("auth.passwordResetSuccessMessage")}
                    </p>
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>
        </main>
      </>
    );
  }

  // Show password reset form
  return (
    <>
      <PageSEO
        titleKey="seo.resetPassword.title"
        descriptionKey="seo.resetPassword.description"
        noIndex
      />
      <main className="min-h-screen flex items-center justify-center bg-background py-12 px-4 sm:px-6 lg:px-8">
        <div className="w-full max-w-md">
          <Card>
            <CardHeader className="space-y-1">
              <CardTitle className="text-2xl font-bold text-center">
                <h1>{t("auth.resetYourPassword")}</h1>
              </CardTitle>
              <CardDescription className="text-center">
                {t("auth.enterNewPasswordBelow")}
              </CardDescription>
            </CardHeader>
            <CardContent>
              {/* Not server-rendered today; the method keeps a native
                  submission out of the URL if that ever changes. */}
              <form
                method="post"
                className="space-y-4"
                onSubmit={handleSubmit(onSubmit)}
              >
                <div className="space-y-2">
                  <Label htmlFor="newPassword">{t("auth.newPassword")}</Label>
                  <PasswordInput
                    id="newPassword"
                    autoComplete="new-password"
                    placeholder={t("auth.enterYourNewPassword")}
                    className="w-full"
                    {...register("newPassword")}
                    aria-invalid={errors.newPassword ? true : undefined}
                    aria-describedby={
                      errors.newPassword ? "new-password-error" : undefined
                    }
                  />
                  {errors.newPassword && (
                    <p
                      id="new-password-error"
                      role="alert"
                      className="text-sm text-destructive"
                    >
                      {errors.newPassword.message}
                    </p>
                  )}
                </div>
                <div className="space-y-2">
                  <Label htmlFor="confirmPassword">
                    {t("auth.confirmNewPassword")}
                  </Label>
                  <PasswordInput
                    id="confirmPassword"
                    autoComplete="new-password"
                    placeholder={t("auth.confirmYourNewPassword")}
                    className="w-full"
                    {...register("confirmPassword")}
                    aria-invalid={errors.confirmPassword ? true : undefined}
                    aria-describedby={
                      errors.confirmPassword
                        ? "confirm-password-error"
                        : undefined
                    }
                  />
                  {errors.confirmPassword && (
                    <p
                      id="confirm-password-error"
                      role="alert"
                      className="text-sm text-destructive"
                    >
                      {errors.confirmPassword.message}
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
                  disabled={isSubmitting || isResetting}
                  className="w-full"
                  size="lg"
                >
                  {isSubmitting || isResetting
                    ? t("auth.resettingPassword")
                    : t("auth.resetPasswordButton")}
                </Button>
              </form>

              <div className="mt-6 text-center text-sm">
                <Link
                  to="/auth/login"
                  search={{ next }}
                  className="font-medium text-primary hover:text-primary/80 transition-colors"
                >
                  {t("auth.backToSignIn")}
                </Link>
              </div>
            </CardContent>
          </Card>
        </div>
      </main>
    </>
  );
}
