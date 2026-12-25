import { useEffect, useRef, useState } from "react";
import { AppState, Linking } from "react-native";
import { useNavigation } from "expo-router";
import { useApolloClient } from "@apollo/client";
import { ledgerVar, sessionVar } from "@/common/vars";
import { withAppMarker } from "@/common/site-url";
import { openAppLinkTarget } from "@/common/app-links/open-app-link";
import { onOverlayOrLink } from "@/common/hooks/use-close-on-link";
import { useToast } from "@/common/hooks/use-toast";
import { useTranslations } from "@/common/hooks/use-translations";
import type { FeedRowAction } from "../components/feed-logic";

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
  const [openingRow, setOpeningRow] = useState<string | null>(null);
  const opening = useRef<{ row: string; drop: () => void } | null>(null);
  useEffect(() => () => opening.current?.drop(), []);

  const openRow = async (row: string, action: FeedRowAction) => {
    // Off Home, the tap landed while the last row's page was sliding in.
    if (!navigation.isFocused() || opening.current?.row === row) return;
    opening.current?.drop();
    if (action.kind === "external") {
      void Linking.openURL(withAppMarker(action.url));
      return;
    }
    const account = sessionVar();
    if (!account) return;

    const drop = () => {
      opening.current = null;
      setOpeningRow(null);
      for (const stop of stops) stop();
    };
    const appState = AppState.addEventListener("change", (state) => {
      if (state === "background") drop();
    });
    const stops = [
      () => appState.remove(),
      // Another tab, or a page over this one.
      navigation.addListener("blur", drop),
      onOverlayOrLink(drop),
      ledgerVar.onNextChange(drop),
    ];
    const current = { row, drop };
    opening.current = current;
    setOpeningRow(row);

    const result = await openAppLinkTarget({
      client,
      target: action.target,
      sourceUrl: action.sourceUrl,
      isCurrentSession: () => {
        const latest = sessionVar();
        return (
          opening.current === current &&
          // A page just opened is showing before "blur" says so.
          navigation.isFocused() &&
          // By user and server: a token refresh replaces the session object.
          !!latest &&
          latest.userId === account.userId &&
          latest.serverUrl === account.serverUrl
        );
      },
      navigation: "push",
    }).catch(() => null);
    // Dropped by the user, or by selecting its own ledger as it opened.
    if (opening.current !== current) return;
    drop();
    // The row is still there to tap again, as in Browse ledgers.
    if (!result || (!result.ok && result.reason === "unreachable")) {
      toast.showToast({ message: t("discoveryActionError"), type: "error" });
    }
  };
  return { openingRow, openRow };
}
