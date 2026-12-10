import { useEffect, useState, type ReactNode } from "react";
import { ScriptRequiredNotice } from "@/common/components/script-required-notice";
import { useTranslations } from "@/common/hooks/use-translations";
import { isOauthInteractionUid } from "@/common/lib/oauth/interaction-uid";
import type en from "@/i18n/locales/en";
import type { ConsentRequester } from "../funcs/consent-requester";
import { ConsentPageTitle } from "./consent-page-title";
import { ConsentRequestFailed } from "./consent-request-failed";

type RequesterState =
  | { status: "loading" }
  | { status: "ready"; requester: ConsentRequester }
  | { status: "unavailable" };

type ConsentRequestProps = {
  path: "/oauth/consent" | "/oauth/identity-consent" | "/oauth/mobile-consent";
  uid: string;
  titleKey: keyof typeof en;
  descriptionKey?: keyof typeof en;
} & (
  | { auth: true; children: ReactNode }
  | { auth?: false; children: (requester: ConsentRequester) => ReactNode }
);

export function ConsentRequest({
  path,
  uid,
  titleKey,
  descriptionKey,
  auth,
  children,
}: ConsentRequestProps) {
  const { t } = useTranslations();
  const [state, setState] = useState<RequesterState>({ status: "loading" });
  const validUid = isOauthInteractionUid(uid);

  // The provider scopes the interaction cookie to this consent page's path.
  useEffect(() => {
    if (!validUid) return;
    const controller = new AbortController();
    void fetch(`${path}/requester?${new URLSearchParams({ uid })}`, {
      credentials: "same-origin",
      signal: controller.signal,
    })
      .then(async (res) =>
        res.ok ? ((await res.json()) as ConsentRequester | null) : null,
      )
      .catch(() => null)
      .then((requester) => {
        if (controller.signal.aborted) return;
        setState(
          requester
            ? { status: "ready", requester }
            : { status: "unavailable" },
        );
      });
    return () => controller.abort();
  }, [path, uid, validUid]);

  if (!validUid || state.status === "unavailable")
    return <ConsentRequestFailed />;

  let content: ReactNode;
  if (state.status === "ready") {
    if (auth) return children;
    content = children(state.requester);
  } else {
    content = (
      <>
        <p role="status" className="text-sm text-muted-foreground">
          {t("common.loading")}
        </p>
        {auth && <ScriptRequiredNotice />}
      </>
    );
  }
  return (
    <main className="min-h-screen flex items-center justify-center bg-background p-4">
      <ConsentPageTitle titleKey={titleKey} />
      <div className="w-full max-w-sm space-y-6 rounded-xl border bg-card p-6 shadow-sm">
        <div className="text-xl font-bold">Beancount</div>
        <div className="space-y-4">
          <div>
            <h1 className="text-lg font-semibold">{t(titleKey)}</h1>
            {descriptionKey && (
              <p className="text-sm text-muted-foreground">
                {t(descriptionKey)}
              </p>
            )}
          </div>
          {content}
        </div>
      </div>
    </main>
  );
}
