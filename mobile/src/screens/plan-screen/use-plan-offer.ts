import { useCallback, useEffect, useState } from "react";
import { Alert, Platform } from "react-native";
import { useApolloClient } from "@apollo/client";
import { useRouter } from "expo-router";
import { useTranslations } from "@/common/hooks/use-translations";
import { ledgerOwnerLimit } from "@/common/ledger-refusal";
import { isOfficialServerUrl } from "@/common/server-url-validation";
import { getServerUrl, sessionVar } from "@/common/vars";
import {
  CurrentUserDocument,
  PlanSheetDocument,
} from "@/generated-graphql/graphql";
import {
  limitOfferShown,
  type LimitOwner,
  purchaseSwitchOn,
} from "./plan-sheet/plan-offers";

/** How long a refusal waits on the plan before it shows without the offer. */
const PLAN_READ_TIMEOUT_MS = 5000;

/** The promise's value, or null once it fails or `ms` pass first. */
function within<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(null);
      },
    );
  });
}

/**
 * The way from a refused limit to the plan sheet (ADR 001 D14). A refusal
 * gets it only when a purchase in this app would lift the limit
 * (`limitOfferShown`), read from the same `PlanSheet` document the sheet
 * reads. Whatever is not known offers nothing, so the refusal reads as before
 * the plan sheet existed: a self-hosted server, which sells no plans (D7), a
 * server older than the document, or a plan that does not arrive in time.
 */
export function usePlanOffer() {
  const client = useApolloClient();
  const router = useRouter();
  const { t } = useTranslations();

  /** Whether a refusal at a limit `limitOwner`'s plan set gets the offer. */
  const offers = useCallback(
    async (
      limitOwner: LimitOwner,
      ledgerId?: string | null,
    ): Promise<boolean> => {
      if (!sessionVar() || !isOfficialServerUrl(getServerUrl())) return false;
      const platform = Platform.OS;
      if (platform !== "ios" && platform !== "android") return false;
      const read = async () => {
        const [{ data: sheet }, user] = await Promise.all([
          // Not from the cache: a purchase since the last read moved the plan.
          client.query({
            query: PlanSheetDocument,
            fetchPolicy: "network-only",
          }),
          limitOwner === "LEDGER_OWNER"
            ? client.query({ query: CurrentUserDocument })
            : null,
        ]);
        return limitOfferShown({
          limitOwner,
          ledgerId,
          username: user?.data.userProfile?.username,
          platform,
          tier: sheet.userProfile?.tier ?? "FREE",
          billing: sheet.subscriptionStatus.billing,
          switchOn: purchaseSwitchOn(sheet.featureFlags, platform),
        });
      };
      return (await within(read(), PLAN_READ_TIMEOUT_MS)) === true;
    },
    [client],
  );

  const openPlans = useCallback(() => router.push("/(app)/plan"), [router]);

  /**
   * For an entry refused at the signed-in owner's own limit, which a
   * purchase here lifts: says so in the owner's words, in a dialog that
   * opens the plan sheet, and resolves to those words for the screen's own
   * line. Null for anything else, a collaborator's refusal included, which
   * keeps its words and its toast. `title` heads the dialog where the screen's
   * own failures have one.
   */
  const offerEntryLimit = useCallback(
    async (
      error: unknown,
      ledgerId: string | null | undefined,
      title = "",
    ): Promise<string | null> => {
      const limit = ledgerOwnerLimit(error);
      if (limit === null || !ledgerId) return null;
      if (!(await offers("LEDGER_OWNER", ledgerId))) return null;
      const message = t("ledgerOwnLimitReached", {
        limit: limit.toLocaleString(),
      });
      Alert.alert(title, message, [
        { text: t("close"), style: "cancel" },
        { text: t("planSeePlans"), onPress: openPlans },
      ]);
      return message;
    },
    [offers, openPlans, t],
  );

  return { offers, openPlans, offerEntryLimit };
}

/**
 * Whether a refusal at the requester's own limit (the AI allowance), while
 * `shown`, gets the action that opens the plan sheet; false while the plan is
 * read.
 */
export function useRequesterLimitOffer(shown: boolean): {
  offered: boolean;
  openPlans: () => void;
} {
  const { offers, openPlans } = usePlanOffer();
  const [offered, setOffered] = useState(false);
  useEffect(() => {
    setOffered(false);
    if (!shown) return undefined;
    let live = true;
    void offers("REQUESTER").then((offer) => {
      if (live) setOffered(offer);
    });
    return () => {
      live = false;
    };
  }, [offers, shown]);
  return { offered, openPlans };
}
