import { useState } from "react";
import { useApolloClient, useMutation } from "@apollo/client/react";
import { SignInDocument } from "@/graphql/definitions";
import { useTranslations } from "@/common/hooks/use-translations";
import { useDeploymentInfo } from "@/common/hooks/use-deployment-info";
import {
  getErrorMessageKey,
  useErrorMessage,
} from "@/common/lib/errors/error-message";
import { isUnauthenticatedError } from "@/common/apollo/links/auth-error-link";
import { track } from "@/common/analytics";
import { fetchUserProfile } from "@/common/server-fn/user";
import { SUPPORT_URL } from "@/common/lib/subscription/tier-config";
import type { Token } from "@/common/types/token";
import { readAuthRetry } from "@/features/auth/lib/auth-retry";
import { browserKeepsCookies } from "@/features/auth/lib/cookie-probe";

/**
 * The sign-in-specific message for a refused password sign-in, or null for one
 * the shared error messages describe. UNAUTHENTICATED here means rejected
 * credentials, as does the SignIn mutation's BAD_USER_INPUT. For RATE_LIMITED,
 * explain how to recover from the wrong-password budget (w0/m7). FORBIDDEN is
 * a blocked account, refused once its password was right: say so and where
 * to get help, which on a self-hosted server is the person who runs it.
 */
export function signInRefusalKey(
  err: unknown,
  selfHost = false,
):
  | "auth.loginFailed"
  | "auth.loginRateLimited"
  | "auth.loginBlocked"
  | "auth.loginBlockedSelfHosted"
  | null {
  const key = getErrorMessageKey(err);
  if (isUnauthenticatedError(err) || key === "common.errors.badUserInput") {
    return "auth.loginFailed";
  }
  if (key === "common.errors.rateLimited") {
    return "auth.loginRateLimited";
  }
  if (key === "common.errors.forbidden") {
    return selfHost ? "auth.loginBlockedSelfHosted" : "auth.loginBlocked";
  }
  return null;
}

type UseLoginFormOptions = {
  onSuccess: (token: Token) => void | Promise<void>;
};

export function useLoginForm({ onSuccess }: UseLoginFormOptions) {
  const { t } = useTranslations();
  const formatError = useErrorMessage();
  const client = useApolloClient();
  const { selfHost } = useDeploymentInfo();
  const [serverError, setServerError] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [refusal, setRefusal] = useState<
    ReturnType<typeof readAuthRetry> & { supportHref?: string }
  >({ isRateLimited: false });
  const [signIn] = useMutation(SignInDocument);

  // A browser that refuses the site's cookies drops the session as soon as it
  // is set, and the next page sends the reader back here with an empty form.
  const showCookiesBlocked = () =>
    setServerError(
      t("auth.cookiesBlocked", { site: window.location.hostname }),
    );

  const onSubmit = async (data: { email: string; password: string }) => {
    setServerError("");
    setRefusal({ isRateLimited: false });
    if (!browserKeepsCookies()) {
      showCookiesBlocked();
      return;
    }
    setIsLoading(true);
    try {
      const result = await signIn({
        variables: { email: data.email, password: data.password },
      }).catch((err: unknown) => {
        const key = signInRefusalKey(err, selfHost);
        setRefusal({
          ...readAuthRetry(err),
          supportHref: key === "auth.loginBlocked" ? SUPPORT_URL : undefined,
        });
        setServerError(key ? t(key) : formatError(err));
        return null;
      });
      if (result?.data) {
        // The session SignIn just set must have reached the cookie jar. Only a
        // definite "nobody is signed in" stops here; an answer that never
        // came lets the sign-in continue as it always did. The profile it
        // reads is cached for the page that comes next.
        const session = await fetchUserProfile(client);
        if (session.status === "signed-out") {
          showCookiesBlocked();
          return;
        }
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
