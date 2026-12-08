import { useEffect, useState, type ReactNode } from "react";
import { useTranslations } from "@/common/hooks/use-translations";
import type { ConsentRequester } from "../funcs/consent-requester";
import { ConsentRequestFailed } from "./consent-request-failed";

type RequesterState =
  | { status: "loading" }
  | { status: "ready"; requester: ConsentRequester }
  | { status: "unavailable" };

export function ConsentRequest({
  path,
  uid,
  children,
}: {
  path: "/oauth/consent" | "/oauth/identity-consent" | "/oauth/mobile-consent";
  uid: string;
  children: (requester: ConsentRequester) => ReactNode;
}) {
  const { t } = useTranslations();
  const [state, setState] = useState<RequesterState>({ status: "loading" });

  // The provider scopes the interaction cookie to this consent page's path.
  useEffect(() => {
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
  }, [path, uid]);

  if (state.status === "unavailable") return <ConsentRequestFailed />;
  if (state.status === "loading") {
    return (
      <main className="min-h-screen flex items-center justify-center bg-background p-4">
        <p role="status" className="text-sm text-muted-foreground">
          {t("common.loading")}
        </p>
      </main>
    );
  }
  return (
    <div className="min-h-screen flex items-center justify-center bg-background p-4">
      <div className="w-full max-w-sm space-y-6 rounded-xl border bg-card p-6 shadow-sm">
        <div className="text-xl font-bold">Beancount</div>
        {children(state.requester)}
      </div>
    </div>
  );
}
