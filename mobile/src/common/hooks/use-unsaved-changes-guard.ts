import { useEffect } from "react";
import { Alert } from "react-native";
import { useNavigation } from "expo-router";
import { usePreventRemove } from "expo-router/react-navigation";
import { useIsHere } from "@/common/hooks/use-is-here";
import { useTranslations } from "@/common/hooks/use-translations";
import {
  discardingUnsavedEdits,
  registerUnsavedEditsGuard,
} from "@/common/unsaved-edits-guard";

/**
 * Ask before a screen with unsaved changes is left: Cancel stays with the
 * edits, Discard leaves. Built on `usePreventRemove`, which also blocks iOS's
 * native swipe-back. A plain `beforeRemove` listener does not, so a swipe
 * slid the screen away first and the alert then landed over the screen
 * behind, with Cancel leaving the stack broken (w21/150).
 *
 * `leavingSaved` is set by a screen that navigates away itself after a
 * successful save; that is not a discard.
 *
 * Discard replays the held Back only while its screen is still the one shown.
 * A save that lands while the alert is open closes the screen itself (an
 * alert does not take focus, so the save's exit finds it still here), and the
 * alert cannot be taken down from code. Replayed after that, the held
 * `GO_BACK` popped whatever was now on top: the transaction detail the save
 * had returned to, or nothing at all over the tabs, which raised an unhandled
 * `GO_BACK` (w23-routine/399).
 *
 * `writing` is set while the screen's write is on its way. That write lands
 * whatever the user answers, so there is nothing to discard: Back waits, and
 * does nothing until the write settles, as a dialog's Close does on the
 * dashboard while its save runs. A save that lands then leaves by itself, to
 * where Back was going; one that fails keeps the form, its error shown, and
 * Back asks as before. "Discard your changes?" during "Saving…" offered a
 * choice the app could not honour (w23-routine/401).
 *
 * Holding Back keeps the user on a form whose write is already sent, so a form
 * must not take an edit it will not keep. One that closes when its write lands
 * (Open Account, Add Budget, New Transaction, Profile, Create Ledger) gives the
 * same flag to its fields, which take no edits until the write settles, as the
 * dashboard's `<fieldset disabled={pending}>` does: they accepted a change
 * meanwhile and closed over it without a word (w23-routine/402). The two code
 * editors (Edit Transaction, the file editor) stay editable instead: a save
 * that does not cover the latest keystroke keeps them open with that text
 * still unsaved (`markRevisionsSaved`, w21/689).
 *
 * A dirty screen also registers with the unsaved-edits guard, so an app link to
 * another ledger asks before it switches `ledgerVar` under the draft: without
 * that, Cancel on the later "Discard?" left the draft bound to the other
 * ledger, and Done wrote it there (w21/580). That alert's answer goes back to
 * the link, which then opens its own target, so it moves no screen of its own
 * and is not tied to this one being shown: a dirty form under another is still
 * asked (w21/923). While a write is on its way the link is refused without
 * asking, since the screen it would replace is waiting for that write. Every
 * incoming link asks the same way, since Expo Router's own navigation to one
 * removed the screen without `beforeRemove` (w23-routine/446). The link then
 * navigates itself, and Discard there is the one answer: this guard lets that
 * navigation through instead of asking again.
 */
export function useUnsavedChangesGuard(
  hasUnsavedChanges: boolean,
  leavingSaved?: { readonly current: boolean },
  writing = false,
): void {
  const navigation = useNavigation();
  const isHere = useIsHere();
  const { t } = useTranslations();
  const guarded = hasUnsavedChanges || writing;
  useEffect(() => {
    if (!guarded) return undefined;
    return registerUnsavedEditsGuard(
      () =>
        new Promise<boolean>((resolve) => {
          if (leavingSaved?.current) {
            resolve(true);
            return;
          }
          if (writing) {
            resolve(false);
            return;
          }
          Alert.alert(
            t("ledgerEditorUnsavedTitle"),
            t("ledgerEditorUnsavedMessage"),
            [
              {
                text: t("cancel"),
                style: "cancel",
                onPress: () => resolve(false),
              },
              {
                text: t("ledgerEditorDiscardChanges"),
                style: "destructive",
                onPress: () => resolve(true),
              },
            ],
            { cancelable: true, onDismiss: () => resolve(false) },
          );
        }),
    );
  }, [guarded, writing, leavingSaved, t]);

  usePreventRemove(guarded, ({ data }) => {
    if (leavingSaved?.current) {
      navigation.dispatch(data.action);
      return;
    }
    if (writing) return;
    if (discardingUnsavedEdits()) {
      navigation.dispatch(data.action);
      return;
    }
    Alert.alert(
      t("ledgerEditorUnsavedTitle"),
      t("ledgerEditorUnsavedMessage"),
      [
        { text: t("cancel"), style: "cancel" },
        {
          text: t("ledgerEditorDiscardChanges"),
          style: "destructive",
          onPress: () => {
            if (isHere()) navigation.dispatch(data.action);
          },
        },
      ],
    );
  });
}
