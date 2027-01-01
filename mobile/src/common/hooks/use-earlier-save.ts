import { useCallback, useRef } from "react";
import { Alert } from "react-native";
import { useRouter, type Href } from "expo-router";
import { EarlierSaveError } from "@/common/entry-write";
import { useIsHere } from "@/common/hooks/use-is-here";
import { useTranslations } from "@/common/hooks/use-translations";
import { isLedgerWriteUnconfirmed } from "@/common/ledger-refusal";

/**
 * The page that shows the entry, whichever of the unanswered saves the ledger
 * took: the last one that they have in common. With none, the latest save's.
 */
function pageOfAll(saves: readonly (readonly Href[])[]): Href {
  const texts = saves.map((pages) => pages.map((page) => JSON.stringify(page)));
  const latest = [...saves[saves.length - 1]!].reverse();
  const shared = latest.find((page) =>
    texts.every((pages) => pages.includes(JSON.stringify(page))),
  );
  return shared ?? latest[0]!;
}

/**
 * Asks what to do about an entry that was not saved, since an earlier save of
 * it may be in the ledger (`useEntryWrite`, w31-routine/785): look for that one
 * and correct it there, or save this one beside it. The page to look on opens
 * over the form, which keeps what was typed.
 *
 * The form calls it with every save that failed: with the error, the pages that
 * would show the entry it tried to save, and what its Done does.
 */
export function useEarlierSave(startAnother: () => void) {
  const router = useRouter();
  const isHere = useIsHere();
  const { t } = useTranslations();
  /** The pages of each save that got no answer. */
  const unanswered = useRef<(readonly Href[])[]>([]);
  return useCallback(
    (error: unknown, pages: readonly Href[], save: () => unknown) => {
      if (isLedgerWriteUnconfirmed(error)) unanswered.current.push(pages);
      if (!(error instanceof EarlierSaveError) || !isHere()) return;
      const saves = unanswered.current;
      const page = pageOfAll(saves.length > 0 ? saves : [pages]);
      Alert.alert(t("ledgerWriteEarlierSave"), t("earlierSaveHint"), [
        { text: t("cancel"), style: "cancel" },
        {
          text: t("earlierSaveCheck"),
          onPress: () => router.push(page),
        },
        {
          text: t("earlierSaveAnother"),
          onPress: () => {
            unanswered.current = [];
            startAnother();
            save();
          },
        },
      ]);
    },
    [router, isHere, t, startAnother],
  );
}
