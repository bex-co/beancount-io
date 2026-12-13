import { useEffect } from "react";
import { Alert } from "react-native";
import { useNavigation } from "expo-router";
import { usePreventRemove } from "expo-router/react-navigation";
import { useIsHere } from "@/common/hooks/use-is-here";
import { useTranslations } from "@/common/hooks/use-translations";
import { registerUnsavedEditsGuard } from "@/common/unsaved-edits-guard";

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
 * A dirty screen also registers with the unsaved-edits guard, so an app link to
 * another ledger asks before it switches `ledgerVar` under the draft: without
 * that, Cancel on the later "Discard?" left the draft bound to the other
 * ledger, and Done wrote it there (w21/580). That alert's answer goes back to
 * the link, which then opens its own target, so it moves no screen of its own
 * and is not tied to this one being shown: a dirty form under another is still
 * asked (w21/923).
 */
export function useUnsavedChangesGuard(
  hasUnsavedChanges: boolean,
  leavingSaved?: { readonly current: boolean },
): void {
  const navigation = useNavigation();
  const isHere = useIsHere();
  const { t } = useTranslations();
  useEffect(() => {
    if (!hasUnsavedChanges) return undefined;
    return registerUnsavedEditsGuard(
      () =>
        new Promise<boolean>((resolve) => {
          if (leavingSaved?.current) {
            resolve(true);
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
  }, [hasUnsavedChanges, leavingSaved, t]);

  usePreventRemove(hasUnsavedChanges, ({ data }) => {
    if (leavingSaved?.current) {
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
