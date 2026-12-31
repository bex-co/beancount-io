import { useTranslations } from "@/common/hooks/use-translations";
import {
  isRecord,
  readErrorEnvelope,
} from "@/common/lib/errors/error-envelope";
import { formatDateTime } from "@/common/lib/format";
import { formatFileSize } from "@/common/lib/format/format-file-size";
import { MAX_ATTACHMENT_BYTES } from "./attachment";

/**
 * Why the agent refuses a file of the message just sent, by the refusal's
 * `reasonCode` (backend-v2's `agent-file-parts.ts`). This page sends the
 * user's own uploads only, so one that is not theirs, after a change of
 * account, is gone for them too.
 */
const REASON_KEYS = {
  ATTACHMENT_GONE: "aiAgent.attachmentGone",
  ATTACHMENT_NOT_OWNED: "aiAgent.attachmentGone",
  ATTACHMENTS_TOO_LARGE: "aiAgent.attachmentsTooLarge",
  ATTACHMENT_UNDECODABLE: "aiAgent.attachmentUndecodable",
  ATTACHMENT_UNREADABLE: "aiAgent.attachmentUnreadable",
  ATTACHMENT_OVER_ALLOWANCE: "aiAgent.attachmentOverAllowance",
} as const;

export interface AttachmentRefusal {
  reasonCode: keyof typeof REASON_KEYS;
  /** The refused file's name as the user gave it, cut short when long. */
  filename?: string;
  /**
   * Of a size refusal, the limit: how much text the model can hold, or how
   * much still fits in the month's AI tokens (0 when none does).
   */
  limitBytes?: number;
  /** When the month's AI tokens renew, of a refusal for what is left of them. */
  blockedUntil?: string;
}

/**
 * The agent's refusal of a turn for a file it sends: 400 `BAD_USER_INPUT`,
 * whose body the chat transport throws as the error's message. `null` for any
 * other error, one with a `reasonCode` this page has no words for included.
 */
export function getAttachmentRefusal(error: unknown): AttachmentRefusal | null {
  const metadata =
    error instanceof Error ? readErrorEnvelope(error.message)?.metadata : null;
  if (!isRecord(metadata)) return null;
  const { reasonCode, filename, limitBytes, blockedUntil } = metadata;
  if (typeof reasonCode !== "string" || !Object.hasOwn(REASON_KEYS, reasonCode))
    return null;
  return {
    reasonCode: reasonCode as AttachmentRefusal["reasonCode"],
    ...(typeof filename === "string" && { filename }),
    ...(typeof limitBytes === "number" && { limitBytes }),
    ...(typeof blockedUntil === "string" && { blockedUntil }),
  };
}

/**
 * Whether the message was refused only because its text files need more AI
 * tokens than are left this month. It goes back to the composer: left in the
 * conversation, the file would be sent again with the next message and use
 * them up.
 */
export function isOverAllowance(refusal: AttachmentRefusal | null): boolean {
  return refusal?.reasonCode === "ATTACHMENT_OVER_ALLOWANCE";
}

/** Names the refused file and says why, as a failed upload's chip does. */
export function useAttachmentRefusalMessage(): (
  refusal: AttachmentRefusal,
) => string {
  const { t, i18n } = useTranslations();
  return ({
    reasonCode,
    filename,
    limitBytes = MAX_ATTACHMENT_BYTES,
    blockedUntil,
  }) =>
    t("aiAgent.attachmentUploadFailure", {
      fileName: `\u2068${filename ?? t("aiAgent.attachment")}\u2069`,
      reason: t(
        reasonCode === "ATTACHMENT_OVER_ALLOWANCE" && limitBytes === 0
          ? "aiAgent.attachmentOverAllowanceNoneFits"
          : REASON_KEYS[reasonCode],
        {
          limit: formatFileSize(limitBytes, i18n.language),
          date: formatDateTime(blockedUntil) ?? "",
        },
      ),
    });
}
