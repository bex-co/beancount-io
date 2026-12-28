import { AppState, Linking } from "react-native";
import { useNavigation } from "expo-router";
import { useApolloClient } from "@apollo/client";
import { ledgerVar, sessionVar } from "@/common/vars";
import { withAppMarker } from "@/common/site-url";
import { openAppLinkTarget } from "@/common/app-links/open-app-link";
import { usePendingTap } from "@/common/hooks/use-pending-tap";
import { useToast } from "@/common/hooks/use-toast";
import { useTranslations } from "@/common/hooks/use-translations";
import type { FeedRowAction } from "../components/feed-logic";

/** What else takes the user off a row, beside what `usePendingTap` watches. */
const movedOnFromHome = (drop: () => void) => {
  const appState = AppState.addEventListener("change", (state) => {
    if (state === "background") drop();
  });
  return [() => appState.remove(), ledgerVar.onNextChange(drop)];
};

/**
 * Opens what a Latest Updates row links to. A ledger's page opens only once the
 * server says the ledger can be read, and by then the user may have done
 * something else: each tap opened the page again, and it came up over a form
 * opened meanwhile and moved that form to its ledger (w23-routine/525).
 *
 * So one row opens at a time. Another tap on it changes nothing, and a tap on
 * another row takes its place: the last thing tapped is what the user wants.
 * Whatever takes the user off Home drops it for good, coming back included.
 */
export function useOpenFeedRow(): {
  /** The row whose ledger is being checked. */
  openingRow: string | null;
  openRow: (row: string, action: FeedRowAction) => Promise<void>;
} {
  const client = useApolloClient();
  const navigation = useNavigation();
  const toast = useToast();
  const { t } = useTranslations();
  const { pendingKey, getPendingKey, begin, drop } = usePendingTap();

  const openRow = async (row: string, action: FeedRowAction) => {
    // Off Home, the tap landed while the last row's page was sliding in.
    if (!navigation.isFocused() || getPendingKey() === row) return;
    if (action.kind === "external") {
      drop();
      void Linking.openURL(withAppMarker(action.url));
      return;
    }
    if (!sessionVar()) return;

    const tap = begin(row, movedOnFromHome);
    const result = await openAppLinkTarget({
      client,
      target: action.target,
      sourceUrl: action.sourceUrl,
      isCurrentSession: tap.isCurrent,
      navigation: "push",
    }).catch(() => null);
    // Not once dropped, by the user or by selecting its own ledger as it opened.
    if (!tap.finish()) return;
    // The row is still there to tap again, as in Browse ledgers.
    if (!result || (!result.ok && result.reason === "unreachable")) {
      toast.showToast({ message: t("discoveryActionError"), type: "error" });
    }
  };
  return { openingRow: pendingKey, openRow };
}
