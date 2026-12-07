import { useEffect, useRef, type ReactNode } from "react";
import { Loader2, ShieldAlert } from "lucide-react";
import { Card, CardContent } from "@/common/components/ui/card";
import { Alert, AlertDescription } from "@/common/components/ui/alert";
import { PageSEO } from "@/common/components/seo/page-seo";
import { useTranslations } from "@/common/hooks/use-translations";

interface DeviceAuthCardProps {
  loading?: boolean;
  /**
   * A problem that ended the ceremony. It replaces whatever had focus, so the
   * card titles itself and moves focus to the message.
   */
  error?: string;
  /**
   * A problem with what was typed into the form in `children`, which keeps its
   * own title and the focus it has.
   */
  formError?: string;
  children?: ReactNode;
}

export function DeviceAuthCard({
  loading,
  error,
  formError,
  children,
}: DeviceAuthCardProps) {
  const { t } = useTranslations();
  const errorRef = useRef<HTMLDivElement>(null);
  const message = error || formError;

  // The view that held focus is gone, so focus would otherwise fall to <body>.
  useEffect(() => {
    if (error) errorRef.current?.focus();
  }, [error]);

  return (
    <>
      <PageSEO
        titleKey="seo.deviceAuth.title"
        descriptionKey="seo.deviceAuth.description"
        noIndex
      />
      <main className="min-h-screen flex items-center justify-center bg-background p-4">
        <Card className="w-full max-w-md">
          {(loading || error) && (
            <h1 className="sr-only">{t("auth.cliAuthCodeEntryTitle")}</h1>
          )}
          {loading && (
            <CardContent className="pt-8 pb-8 flex justify-center">
              <Loader2 className="w-8 h-8 animate-spin text-muted-foreground" />
            </CardContent>
          )}
          {message && (
            <CardContent className="pt-8 pb-8 space-y-4">
              <div className="flex items-center justify-center">
                <div className="w-16 h-16 rounded-full bg-destructive/10 flex items-center justify-center">
                  <ShieldAlert className="w-8 h-8 text-destructive" />
                </div>
              </div>
              <Alert
                ref={errorRef}
                tabIndex={error ? -1 : undefined}
                variant="destructive"
                className="outline-none"
              >
                <AlertDescription>{message}</AlertDescription>
              </Alert>
            </CardContent>
          )}
          {children}
        </Card>
      </main>
    </>
  );
}
