import type { LeaveQuestion } from "@/common/components/discard-draft-dialog";
import { useTranslations } from "@/common/hooks/use-translations";

/** What leaving an entry with a changed source asks, on its page and over a list. */
export function useEntryLeaveQuestion(): LeaveQuestion {
  const { t } = useTranslations();
  return {
    title: t("journal.discardEntryEditTitle"),
    description: t("journal.discardEntryEditDescription"),
    stay: t("journal.keepEditing"),
    leave: t("journal.discardEntryEdit"),
  };
}
