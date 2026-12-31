import { useQuery } from "@apollo/client/react";
import { GetCurrentUserDocument } from "@/graphql/definitions";
import { useTranslations } from "@/common/hooks/use-translations";

/**
 * The account an approval on this page binds to. The server takes it from the
 * session at that moment, and the page may have been open since before a
 * sign-in here or in another tab, so ask again instead of trusting the profile
 * the route loaded with.
 */
export function SignedInAs() {
  const { t } = useTranslations();
  const { data } = useQuery(GetCurrentUserDocument, {
    fetchPolicy: "cache-and-network",
  });
  const email = data?.userProfile?.email;
  if (!email) return null;

  return (
    <p className="text-xs text-muted-foreground wrap-anywhere">
      {t("auth.oauthIdentitySignedInAs", { email })}
    </p>
  );
}
