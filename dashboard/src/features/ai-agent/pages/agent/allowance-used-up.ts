import { useTranslations } from "@/common/hooks/use-translations";
import {
  isRecord,
  readErrorEnvelope,
} from "@/common/lib/errors/error-envelope";
import { formatDateTime } from "@/common/lib/format";

/**
 * The part the agent ends a turn with when the month's AI tokens refused its
 * next model call (backend-v2's `self-hosted-agent-handler.ts`). It carries
 * when they renew; no model wrote it.
 */
export const ALLOWANCE_USED_UP_PART = "data-allowance-used-up";

export interface AllowanceUsedUp {
  /** When the month's tokens renew, as an ISO instant. */
  blockedUntil?: string;
}

/**
 * The agent's refusal of a turn because the month's AI tokens are used up:
 * 429 `RATE_LIMITED` with `metadata.quotaScope: "account_monthly"`, whose body
 * the chat transport throws as the error's message. `null` for any other
 * error.
 */
export function getAllowanceRefusal(error: unknown): AllowanceUsedUp | null {
  const envelope =
    error instanceof Error ? readErrorEnvelope(error.message) : null;
  const metadata = envelope?.metadata;
  if (
    envelope?.code !== "RATE_LIMITED" ||
    !isRecord(metadata) ||
    metadata.quotaScope !== "account_monthly"
  )
    return null;
  return typeof metadata.blockedUntil === "string"
    ? { blockedUntil: metadata.blockedUntil }
    : {};
}

/**
 * The words for used-up AI tokens, the same whether the turn ran out between
 * two steps or the next message is refused: when they renew, if known.
 */
export function useAllowanceUsedUpMessage(): (
  usedUp: AllowanceUsedUp,
) => string {
  const { t } = useTranslations();
  return ({ blockedUntil }) => {
    const date = formatDateTime(blockedUntil);
    return date
      ? t("aiAgent.tokensUsedUp", { date })
      : t("aiAgent.tokensUsedUpNoDate");
  };
}
