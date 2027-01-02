import { useCallback, useMemo } from "react";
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
import { MessageWithSlots } from "@/common/components/message-with-slots";
import { legalPageUrl } from "@/common/lib/docs-url";
import { ScriptRequiredNotice } from "@/common/components/script-required-notice";
import { useHydrated } from "@/common/hooks/use-hydrated";
import type {
  RegisterFormData,
  RegisterRefusal,
} from "@/features/auth/hooks/use-register-form";
import {
  USERNAME_CHARACTERS,
  USERNAME_MAX_LENGTH,
  USERNAME_UNDERSCORES,
} from "@/common/lib/auth/username-rule";
import { newPasswordSchema } from "@/features/auth/lib/password-rule";

export type RegisterFormProps = {
  /** Resolves to the field the server refused and why, if it did. */
  onSubmit: (data: RegisterFormData) => Promise<RegisterRefusal | undefined>;
  isLoading: boolean;
  serverError: string;
  defaultUsername?: string;
  /** Submit the generated username without showing the field. */
  hideUsername?: boolean;
  showSignInLink?: boolean;
  onSignInClick?: () => void;
  /**
   * "By signing up you agree to Beancount.io's Terms and Privacy Policy".
   * Those are the hosted service's; a self-hosted deployment is run by its own
   * operator and is not bound by them, so its page leaves the line out.
   */
  showLegalLinks?: boolean;
};

export function RegisterForm({
  onSubmit,
  isLoading,
  serverError,
  defaultUsername = "",
  hideUsername = false,
  showSignInLink = true,
  onSignInClick,
  showLegalLinks = true,
}: RegisterFormProps) {
  const { t, i18n } = useTranslations();
  const createAccountLabel = t("auth.createAccount");

  const registerSchema = useMemo(
    () =>
      z
        .object({
          firstName: z
            .string()
            .max(50, t("auth.firstNameMaxLength"))
            .transform((name) => name.trim())
            .optional(),
          lastName: z
            .string()
            .max(50, t("auth.lastNameMaxLength"))
            .transform((name) => name.trim())
            .optional(),
          email: z
            .string()
            .min(1, t("auth.emailRequired"))
            .email(t("auth.emailInvalid"))
            .transform((email) => email.toLowerCase().trim()),
          username: z
            .string()
            .min(1, t("auth.usernameRequired"))
            .max(USERNAME_MAX_LENGTH, t("auth.usernameMaxLength"))
            .regex(USERNAME_CHARACTERS, t("auth.usernameLowercaseAlphanumeric"))
            .regex(USERNAME_UNDERSCORES, t("auth.usernameUnderscores")),
          password: newPasswordSchema(t),
          confirmPassword: z.string().min(1, t("auth.confirmPasswordRequired")),
        })
        .refine((data) => data.password === data.confirmPassword, {
          message: t("auth.passwordsDoNotMatch"),
          path: ["confirmPassword"],
        }),
    [t],
  );

  const {
    register,
    handleSubmit,
    setValue,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<RegisterFormData>({
    resolver: zodResolver(registerSchema),
    // Checked on submit, then as the reader corrects a field, so leaving a
    // field never moves the links and buttons below it mid-click (w5/1549).
    mode: "onSubmit",
    reValidateMode: "onChange",
    defaultValues: { username: defaultUsername },
  });

  // The form focuses the first invalid field in registration order.
  const firstNameField = register("firstName");
  const lastNameField = register("lastName");
  const emailField = register("email");
  const usernameField = register("username");

  /**
   * Keeps a username typed before hydration.
   *
   * The server renders this field enabled, so a reader on a slow load can type
   * into it while the page is still static. react-hook-form assigns
   * `defaultValues` to the DOM node the moment the ref registers, which
   * replaced that text with a generated `un_…` name — the reader watched their
   * chosen public username vanish. Read the field first, let the library
   * register, then put back anything that was already there. An untouched
   * field is empty at that point, so the generated default still applies, and
   * the hidden-username consent flows use the raw field and are unaffected.
   */
  const registerUsername = useCallback(
    (element: HTMLInputElement | null) => {
      const typed = element?.value ?? "";
      usernameField.ref(element);
      if (!element || !typed || typed === defaultUsername) return;
      element.value = typed;
      setValue("username", typed, { shouldDirty: true });
    },
    [usernameField, defaultUsername, setValue],
  );

  const handleUsernameChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    e.target.value = e.target.value.toLowerCase();
    void usernameField.onChange(e);
  };

  const submit = async (data: RegisterFormData) => {
    const refusal = await onSubmit(data);
    if (!refusal) return;
    const { field, message } = refusal;
    if (field === "username" && hideUsername) setError("root", { message });
    else setError(field, { type: "refused", message }, { shouldFocus: true });
  };
  const formError = serverError || errors.root?.message;

  const usernameDescribedBy = [
    "username-hint",
    errors.username ? "username-error" : null,
  ]
    .filter(Boolean)
    .join(" ");

  const hydrated = useHydrated();

  const signInLink = (className: string) =>
    onSignInClick ? (
      <button type="button" onClick={onSignInClick} className={className}>
        {t("auth.signIn")}
      </button>
    ) : (
      <Link
        to="/auth/login"
        // Carry the current search along (each route's schema strips what it
        // doesn't declare) so a `?next=` destination — e.g. the pricing page
        // mid-checkout — survives the sign-up ⇄ login hop.
        search={(prev) => prev}
        className={className}
      >
        {t("auth.signIn")}
      </Link>
    );

  return (
    // Defence in depth: a native submission puts fields in a body, not
    // the URL. The disabled button below stops it happening at all.
    // `noValidate` leaves a mistyped field to the form's own messages; the
    // browser's would block the submit first, untranslated and unassociated.
    <form
      className="space-y-6"
      method="post"
      onSubmit={handleSubmit(submit)}
      noValidate
    >
      <div className="grid grid-cols-2 gap-4">
        <div className="space-y-2">
          <Label htmlFor="firstName" className="text-foreground">
            {t("auth.firstName")}
          </Label>
          <Input
            id="firstName"
            type="text"
            autoComplete="given-name"
            placeholder={t("auth.enterFirstName")}
            className="w-full bg-muted"
            {...firstNameField}
            aria-invalid={errors.firstName ? true : undefined}
            aria-describedby={errors.firstName ? "firstName-error" : undefined}
          />
          {errors.firstName && (
            <p
              id="firstName-error"
              role="alert"
              className="text-sm text-destructive"
            >
              {errors.firstName.message}
            </p>
          )}
        </div>
        <div className="space-y-2">
          <Label htmlFor="lastName" className="text-foreground">
            {t("auth.lastName")}
          </Label>
          <Input
            id="lastName"
            type="text"
            autoComplete="family-name"
            placeholder={t("auth.enterLastName")}
            className="w-full bg-muted"
            {...lastNameField}
            aria-invalid={errors.lastName ? true : undefined}
            aria-describedby={errors.lastName ? "lastName-error" : undefined}
          />
          {errors.lastName && (
            <p
              id="lastName-error"
              role="alert"
              className="text-sm text-destructive"
            >
              {errors.lastName.message}
            </p>
          )}
        </div>
      </div>

      <div className="space-y-2">
        <Label htmlFor="email" className="text-foreground">
          {t("auth.emailAddress")}
        </Label>
        <Input
          id="email"
          type="email"
          autoComplete="username"
          placeholder={t("auth.enterYourEmail")}
          className="w-full bg-muted"
          {...emailField}
          aria-invalid={errors.email ? true : undefined}
          aria-describedby={errors.email ? "email-error" : undefined}
        />
        {errors.email && (
          <p id="email-error" role="alert" className="text-sm text-destructive">
            {errors.email.message}
            {/* The server refuses an email only when it has an account. */}
            {errors.email.type === "refused" && showSignInLink && (
              <> {signInLink("font-medium underline underline-offset-4")}</>
            )}
          </p>
        )}
      </div>

      {hideUsername ? (
        <input type="hidden" {...usernameField} />
      ) : (
        <div className="space-y-2">
          <Label htmlFor="username" className="text-foreground">
            {t("auth.username")}
          </Label>
          <Input
            id="username"
            type="text"
            autoComplete="nickname"
            placeholder={t("auth.enterUsername")}
            className="w-full bg-muted"
            {...usernameField}
            ref={registerUsername}
            onChange={handleUsernameChange}
            aria-invalid={errors.username ? true : undefined}
            aria-describedby={usernameDescribedBy || undefined}
          />
          <p id="username-hint" className="text-xs text-muted-foreground">
            {t("auth.usernamePublicHint")}
          </p>
          {errors.username && (
            <p
              id="username-error"
              role="alert"
              className="text-sm text-destructive"
            >
              {errors.username.message}
            </p>
          )}
        </div>
      )}

      <div className="space-y-2">
        <Label htmlFor="password" className="text-foreground">
          {t("auth.password")}
        </Label>
        <PasswordInput
          id="password"
          autoComplete="new-password"
          placeholder={t("auth.chooseYourPassword")}
          className="w-full bg-muted"
          {...register("password")}
          aria-invalid={errors.password ? true : undefined}
          aria-describedby={errors.password ? "password-error" : undefined}
        />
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

      <div className="space-y-2">
        <Label htmlFor="confirmPassword" className="text-foreground">
          {t("auth.confirmPassword")}
        </Label>
        <PasswordInput
          id="confirmPassword"
          autoComplete="new-password"
          placeholder={t("auth.confirmYourPassword")}
          className="w-full bg-muted"
          {...register("confirmPassword")}
          aria-invalid={errors.confirmPassword ? true : undefined}
          aria-describedby={
            errors.confirmPassword ? "confirmPassword-error" : undefined
          }
        />
        {errors.confirmPassword && (
          <p
            id="confirmPassword-error"
            role="alert"
            className="text-sm text-destructive"
          >
            {errors.confirmPassword.message}
          </p>
        )}
      </div>

      {formError && (
        <Alert variant="destructive">
          <AlertDescription>{formError}</AlertDescription>
        </Alert>
      )}

      <ScriptRequiredNotice />
      <Button
        type="submit"
        disabled={!hydrated || isSubmitting || isLoading}
        className="w-full"
        size="lg"
        data-testid="register-submit"
      >
        {isSubmitting || isLoading
          ? t("auth.creatingAccount")
          : createAccountLabel}
      </Button>

      {showLegalLinks && (
        <p className="text-xs text-muted-foreground text-left">
          <MessageWithSlots
            message={t("auth.termsAgreement", {
              button: createAccountLabel,
              terms: "{terms}",
              privacy: "{privacy}",
            })}
            slots={{
              "{terms}": (
                <a
                  href={legalPageUrl(i18n.language, "terms-of-service")}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-primary hover:text-primary/80 transition-colors underline"
                >
                  {t("auth.termsOfUse")}
                </a>
              ),
              "{privacy}": (
                <a
                  href={legalPageUrl(i18n.language, "privacy-policy")}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-primary hover:text-primary/80 transition-colors underline"
                >
                  {t("auth.privacyPolicy")}
                </a>
              ),
            }}
          />
        </p>
      )}

      {showSignInLink && (
        <div className="text-center text-sm text-muted-foreground">
          {t("auth.alreadyHaveAccountQuestion")}{" "}
          {signInLink(
            "text-primary hover:text-primary/80 transition-colors font-medium",
          )}
        </div>
      )}
    </form>
  );
}
