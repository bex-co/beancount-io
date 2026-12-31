import { useNavigate, useSearch } from "@tanstack/react-router";
import { useMutation, useApolloClient } from "@apollo/client/react";
import {
  SignInWithOneTimeTokenDocument,
  ListLedgersDocument,
} from "@/graphql/definitions";
import { Navigate } from "@tanstack/react-router";
import { useTranslations } from "@/common/hooks/use-translations";
import { decodeLedgerId } from "@/common/lib/utils/encode";
import { useOnMounted } from "@/common/hooks/use-on-mounted";
import { Token } from "@/common/types/token";
import { useIsAuthenticated } from "@/common/hooks/use-is-authenticated";
import { postLegacyMobileAuthToken } from "@/common/providers/react-native-bridge-provider/legacy-auth-bridge";
import { isReactNative } from "@/common/providers/react-native-bridge-provider/react-native-bridge";
import { getSafeRedirectPath } from "@/common/lib/auth/auth";
import { hardNavigate } from "@/common/lib/navigation/hard-navigate";

interface AuthWithOneTimeTokenProps {
  oneTimeToken: string;
  redirectTo?: string;
}

const AuthWithOneTimeToken = ({
  oneTimeToken,
  redirectTo,
}: AuthWithOneTimeTokenProps) => {
  const { t } = useTranslations();
  const navigate = useNavigate();
  const client = useApolloClient();
  const isAuthenticated = useIsAuthenticated();
  const [signInWithOneTimeToken] = useMutation(SignInWithOneTimeTokenDocument);

  // Every way out replaces this page's history entry: its link is for one use,
  // so Back should not return to it.
  useOnMounted(async () => {
    const next = getSafeRedirectPath(redirectTo);
    try {
      if (!isAuthenticated) {
        // Only an older mobile app's web view signs in with the link. A browser
        // signs in on the sign-in page.
        if (!isReactNative()) {
          await navigate({
            to: "/auth/login",
            search: { next },
            replace: true,
          });
          return;
        }

        const response = await signInWithOneTimeToken({
          variables: { token: oneTimeToken },
        });

        if (!response.data) {
          await navigate({ to: "/auth/login", replace: true });
          return;
        }

        const token = {
          accessToken: response.data.signInWithOneTimeToken.token,
          expiresAt: response.data.signInWithOneTimeToken.expireAt,
        } as Token;

        postLegacyMobileAuthToken(token.accessToken, "one_time_token");
      }

      // It may carry a query or target a cross-app page this router has no
      // route for, so navigate the document.
      if (next) {
        hardNavigate(next, { replace: true });
        return;
      }

      // Query ledgers using client directly
      const ledgersResult = await client.query({
        query: ListLedgersDocument,
      });

      const ledgers = ledgersResult.data?.listLedgers || [];

      // If user has ledgers, redirect to first ledger's files tree
      if (ledgers.length > 0) {
        const firstLedgerId = ledgers[0]?.id;
        if (firstLedgerId) {
          const { ledgerOwner, ledgerName } = decodeLedgerId(firstLedgerId);
          await navigate({
            to: `/ledger/${ledgerOwner}/${ledgerName}/files/content`,
            replace: true,
          });
          return;
        }
      }

      // Fallback to welcome page if no ledgers
      await navigate({ to: "/auth/welcome", replace: true });
    } catch {
      await navigate({ to: "/auth/login", replace: true });
    }
  });

  return (
    <div className="min-h-screen flex items-center justify-center bg-background p-4">
      <div className="w-full max-w-md">
        <div className="pt-6">
          <div className="text-center">
            <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary mx-auto mb-4"></div>
            <p className="text-muted-foreground">{t("auth.authenticating")}</p>
          </div>
        </div>
      </div>
    </div>
  );
};

/**
 * Signs an older mobile app's web view in with the link's one-time token. A
 * signed-in browser continues to `next`, and any other goes to sign-in.
 */
const AuthPage = () => {
  const search = useSearch({ from: "/auth/callback" });
  if (!search.oneTimeToken) {
    return <Navigate to="/auth/login" />;
  }
  // const token = getToken();
  // if (token) {
  //   return <Redirect to={search.next || "/auth/welcome"} />;
  // }
  return (
    <AuthWithOneTimeToken
      oneTimeToken={search.oneTimeToken}
      redirectTo={search.next}
    />
  );
};

export default AuthPage;
