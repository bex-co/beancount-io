import { randomUUID } from "node:crypto";
import { freeSlot, takeSlot } from "@/foundation/redis/redis-admission";
import { CACHE_KEYS, TTL } from "@/shared/cache";
import { RateLimitedError } from "@/shared/errors";
import { logger } from "@/shared/logger";

const slotLogger = logger.child({ module: "pdf-parse-slots" });

/**
 * The PDFs the model may read at once for one account, statements and
 * receipts together (ADR 0011 D4). A PDF's length is unknown until it is
 * read, so the hold on the allowance counts a few pages whatever it has.
 */
const PDFS_AT_ONCE = 5;

/** The limit as the parse operations' descriptions state it. */
export const PDFS_AT_ONCE_RULE = `At most ${PDFS_AT_ONCE} PDFs of an account, statements and receipts together, are read at once; one more is refused with 429 until another is done.`;

/**
 * How long a slot outlives a process that died with it: longer than a parse,
 * whose model calls take a few minutes at most.
 */
const SLOT_LEASE_MS = TTL.MIN_10;

/** A parse usually ends within half a minute. */
const RETRY_AFTER_SECONDS = 30;

/**
 * Run `parse`, one of the account's PDF parses, in one of its slots, or
 * refuse when all are taken. Every instance shares the slots through Redis;
 * when that cannot say, the parse runs, as a push does without its daily
 * budget.
 */
export async function withPdfParseSlot<T>(
  userId: string,
  parse: () => Promise<T>,
): Promise<T> {
  const key = CACHE_KEYS.ai.pdfParsesByUser(userId);
  const slot = randomUUID();
  const taken = await takeSlot(key, slot, PDFS_AT_ONCE, SLOT_LEASE_MS);
  if (taken === false)
    throw new RateLimitedError(
      RETRY_AFTER_SECONDS,
      `${PDFS_AT_ONCE} other PDFs of this account are still being read. Try again shortly.`,
      {
        reasonCode: "PDF_PARSES_IN_PROGRESS",
        hint: `Send this PDF again when one of them is done; an account has at most ${PDFS_AT_ONCE} read at once.`,
      },
    );
  if (taken === undefined)
    slotLogger.warn("PDF parse slots unavailable, parse not limited", {
      userId,
    });
  try {
    return await parse();
  } finally {
    // Also when Redis did not answer: it may have taken the slot all the same.
    await freeSlot(key, slot);
  }
}
