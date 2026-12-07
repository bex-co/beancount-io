import { useTranslations } from "@/common/hooks/use-translations";
import type { LedgerActivity } from "@/common/lib/ledger-activity";

const LEDGER_PLACEHOLDER = "\uFFFC";

/**
 * The activity as a sentence in the reader's language, the ledger's name in a
 * `<bdi>` so a right-to-left sentence keeps it whole.
 */
export function LedgerActivityText({ kind, ledger }: LedgerActivity) {
  const { t } = useTranslations();
  const message =
    kind === "committed"
      ? t("component.ledgerActivity.committed", { ledger: LEDGER_PLACEHOLDER })
      : t("component.ledgerActivity.created", { ledger: LEDGER_PLACEHOLDER });
  const [before, after] = message.split(LEDGER_PLACEHOLDER);
  return (
    <>
      {before}
      <bdi>{ledger}</bdi>
      {after}
    </>
  );
}
