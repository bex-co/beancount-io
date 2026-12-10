import type { ReactNode } from "react";
import { Button } from "@/common/components/ui/button";
import { useHydrated } from "@/common/hooks/use-hydrated";
import { useTranslations } from "@/common/hooks/use-translations";
import { ScriptRequiredNotice } from "@/common/components/script-required-notice";

type AuthFrameBoundaryProps = {
  children: ReactNode;
  titleKey:
    | "auth.signIn"
    | "auth.createYourAccount"
    | "auth.forgotYourPassword";
};

export function AuthFrameBoundary({
  children,
  titleKey,
}: AuthFrameBoundaryProps) {
  const { t } = useTranslations();
  const hydrated = useHydrated();

  // The server cannot tell which window will render this page. Only mount
  // credential forms once the client has confirmed it is the top window.
  if (hydrated && window.self === window.top) return children;

  return (
    <main className="min-h-screen grid place-items-center bg-background p-6 text-center">
      <div className="space-y-4">
        <h1 className="text-2xl font-semibold">{t(titleKey)}</h1>
        {hydrated ? (
          <Button asChild>
            <a
              href={window.location.href}
              target="_blank"
              rel="noopener noreferrer"
            >
              {t("auth.continueInNewTab")}
            </a>
          </Button>
        ) : (
          <ScriptRequiredNotice />
        )}
      </div>
    </main>
  );
}
