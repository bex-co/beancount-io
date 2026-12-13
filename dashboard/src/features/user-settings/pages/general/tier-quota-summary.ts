import { type TierQuota } from "@/common/hooks/use-all-tier-quotas";
import { KB } from "@/common/lib/format/format-ledger-size";

type Translate = (
  key: string,
  params?: Record<string, string | number>,
) => string;
type FormatCount = (value: number) => string;
/** A size in bytes, as `useFormatLedgerSize` writes it. */
type FormatSize = (bytes: number) => string;

/** One quota as a translated line; `-1` is unlimited. */
export function ledgersLine(
  max: number,
  t: Translate,
  formatCount: FormatCount,
) {
  return max === -1
    ? t("userSettings.unlimitedLedgers")
    : t("userSettings.includedLedgers", {
        count: max,
        formattedCount: formatCount(max),
      });
}

export function collaboratorsLine(
  max: number,
  t: Translate,
  formatCount: FormatCount,
) {
  return max === -1
    ? t("userSettings.unlimitedCollaborators")
    : t("userSettings.collaboratorsPerLedger", {
        count: max,
        formattedCount: formatCount(max),
      });
}

export function aiTokensLine(
  max: number,
  t: Translate,
  formatCount: FormatCount,
) {
  return max === -1
    ? t("userSettings.unlimitedAiTokens")
    : t("userSettings.aiTokensPerMonth", { count: formatCount(max) });
}

/** Each ledger's size limit (`maxRepoSizeKb`, in KB): "Up to 100 MB per ledger". */
export function ledgerSizeLine(
  maxKb: number,
  t: Translate,
  formatSize: FormatSize,
) {
  return maxKb === -1
    ? t("userSettings.unlimitedLedgerSize")
    : t("userSettings.ledgerSizePerLedger", { size: formatSize(maxKb * KB) });
}

/**
 * A tier's quotas in one translated line ("500K AI tokens / month · 5 ledgers
 * · …"), shared by the plan banner and the post-Checkout confirmation so both
 * describe a plan in the app language. `separator` is the language's
 * (`usePartSeparator`): Persian's lines open with their counts, and a middle
 * dot beside "۵" read as its zero `۰` (w23-routine/391).
 */
export function describeTierQuota(
  tierQuota: TierQuota,
  t: Translate,
  formatCount: FormatCount,
  formatSize: FormatSize,
  separator: string,
): string {
  return [
    aiTokensLine(tierQuota.aiCfoTokensMax, t, formatCount),
    ledgersLine(tierQuota.maxLedgers, t, formatCount),
    tierQuota.maxDirectives === -1
      ? t("userSettings.unlimitedDirectives")
      : t("userSettings.includedDirectives", {
          count: formatCount(tierQuota.maxDirectives),
        }),
    ledgerSizeLine(tierQuota.maxRepoSizeKb, t, formatSize),
    collaboratorsLine(tierQuota.maxCollaboratorsPerLedger, t, formatCount),
  ].join(separator);
}
