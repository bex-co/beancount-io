import "../../english";
import { EarlierSaveNotice } from "@/common/components/earlier-save-notice";
import { useTranslations } from "@/common/hooks/use-translations";

interface EarlierEntryNoticeProps {
  ledgerId: string;
  time: string;
  onAnother: () => void;
  disabled?: boolean;
}

/** An entry that was not saved, since an earlier save of it may have been. */
export function EarlierEntryNotice(props: EarlierEntryNoticeProps) {
  const { t } = useTranslations();
  return (
    <EarlierSaveNotice
      {...props}
      title={t("journal.earlierSaveTitle")}
      description={t("journal.earlierSaveDescription")}
      journalLabel={t("journal.earlierSaveJournal")}
      anotherLabel={t("journal.saveAsAnother")}
    />
  );
}
