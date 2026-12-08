import { Link } from "@tanstack/react-router";
import { Button } from "@/common/components/ui/button";
import { useTranslations } from "@/common/hooks/use-translations";
import { ConsentPageTitle } from "./consent-page-title";

export function ConsentRequestFailed() {
  const { t } = useTranslations();

  return (
    <main className="min-h-screen flex items-center justify-center bg-background p-4">
      <ConsentPageTitle titleKey="auth.oauthRequestFailedTitle" />
      <div className="w-full max-w-sm space-y-4 rounded-xl border bg-card p-6 shadow-sm">
        <h1 className="text-xl font-semibold">
          {t("auth.oauthRequestFailedTitle")}
        </h1>
        <p className="text-sm text-muted-foreground">
          {t("auth.oauthRequesterUnavailable")}
        </p>
        <Button asChild variant="outline">
          <Link to="/">{t("common.goHome")}</Link>
        </Button>
      </div>
    </main>
  );
}
