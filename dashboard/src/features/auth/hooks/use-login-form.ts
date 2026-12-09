import { useState } from "react";
import { useMutation } from "@apollo/client/react";
import { SignInDocument } from "@/graphql/definitions";
import { useTranslations } from "@/common/hooks/use-translations";
import {
  getErrorMessageKey,
  useErrorMessage,
} from "@/common/lib/errors/error-message";
import { isUnauthenticatedError } from "@/common/apollo/links/auth-error-link";
import { track } from "@/common/analytics";
import type { Token } from "@/common/types/token";
import { readAuthRetry } from "@/features/auth/lib/auth-retry";

/**
 * The sign-in-specific message for a refused password sign-in, or null for one
 * the shared error messages describe. UNAUTHENTICATED here means rejected
 * credentials, as does the SignIn mutation's BAD_USER_INPUT. For RATE_LIMITED,
 * explain how to recover from the wrong-password budget (w0/m7).
 */
export function signInRefusalKey(
  err: unknown,
): "auth.loginFailed" | "auth.loginRateLimited" | null {
  const key = getErrorMessageKey(err);
  if (isUnauthenticatedError(err) || key === "common.errors.badUserInput") {
    return "auth.loginFailed";
  }
  if (key === "common.errors.rateLimited") {
    return "auth.loginRateLimited";
  }
  return null;
}

type UseLoginFormOptions = {
  onSuccess: (token: Token) => void | Promise<void>;
};

export function useLoginForm({ onSuccess }: UseLoginFormOptions) {
  const { t } = useTranslations();
  const formatError = useErrorMessage();
  const [serverError, setServerError] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [refusal, setRefusal] = useState<ReturnType<typeof readAuthRetry>>({
    isRateLimited: false,
  });
  const [signIn] = useMutation(SignInDocument);

  const onSubmit = async (data: { email: string; password: string }) => {
    setServerError("");
    setRefusal({ isRateLimited: false });
    setIsLoading(true);
    try {
      const result = await signIn({
        variables: { email: data.email, password: data.password },
      }).catch((err: unknown) => {
        setRefusal(readAuthRetry(err));
        const key = signInRefusalKey(err);
        setServerError(key ? t(key) : formatError(err));
        return null;
      });
      if (result?.data) {
        track("login", { method: "password" });
        const token: Token = {
          accessToken: result.data.signIn.token,
          expiresAt: result.data.signIn.expireAt,
        };
        await onSuccess(token);
      } else if (result) {
        setServerError(t("common.errors.generic"));
      }
    } catch (err: unknown) {
      setServerError(formatError(err));
    } finally {
      setIsLoading(false);
    }
  };

  return { onSubmit, isLoading, serverError, ...refusal };
}
