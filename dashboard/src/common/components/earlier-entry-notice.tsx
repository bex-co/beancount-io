import { EarlierSaveNotice } from "@/common/components/earlier-save-notice";
import { useTranslations } from "@/common/hooks/use-translations";
import type { DirectiveType } from "@/common/types/journal";

interface EarlierEntryNoticeProps {
  ledgerId: string;
  time: string;
  entryType?: DirectiveType;
  onAnother: () => void;
  disabled?: boolean;
}

/** An entry that was not saved, since an earlier save of it may have been. */
export function EarlierEntryNotice(props: EarlierEntryNoticeProps) {
  const { t } = useTranslations();
  return (
    <EarlierSaveNotice
      {...props}
      title={t("common.earlierSaveTitle")}
      description={t("common.earlierSaveDescription")}
      journalLabel={t("common.earlierSaveJournal")}
      anotherLabel={t("common.saveAsAnother")}
    />
  );
}
