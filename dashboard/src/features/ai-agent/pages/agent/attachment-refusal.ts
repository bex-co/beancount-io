import { useTranslations } from "@/common/hooks/use-translations";
import {
  isRecord,
  readErrorEnvelope,
} from "@/common/lib/errors/error-envelope";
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
} as const;

export interface AttachmentRefusal {
  reasonCode: keyof typeof REASON_KEYS;
  /** The refused file's name as the user gave it, cut short when long. */
  filename?: string;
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
  const { reasonCode, filename } = metadata;
  if (typeof reasonCode !== "string" || !Object.hasOwn(REASON_KEYS, reasonCode))
    return null;
  return {
    reasonCode: reasonCode as AttachmentRefusal["reasonCode"],
    ...(typeof filename === "string" && { filename }),
  };
}

/** Names the refused file and says why, as a failed upload's chip does. */
export function useAttachmentRefusalMessage(): (
  refusal: AttachmentRefusal,
) => string {
  const { t, i18n } = useTranslations();
  return ({ reasonCode, filename }) =>
    t("aiAgent.attachmentUploadFailure", {
      fileName: `\u2068${filename ?? t("aiAgent.attachment")}\u2069`,
      reason: t(REASON_KEYS[reasonCode], {
        limit: formatFileSize(MAX_ATTACHMENT_BYTES, i18n.language),
      }),
    });
}
