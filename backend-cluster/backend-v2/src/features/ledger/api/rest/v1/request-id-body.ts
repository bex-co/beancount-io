import { maxChars } from "@/server/rest/v1-schemas";
import {
  ENTRY_REQUEST_ID_DESCRIPTION,
  ENTRY_REQUEST_ID_MAX,
} from "@/features/ledger/utils/entry-write-idempotency";

/** Every REST entry write's optional retry key (w3-routine/m61); null reads as absent. */
export const requestIdBody = maxChars(ENTRY_REQUEST_ID_MAX)
  .min(1)
  .nullish()
  .openapi({ description: ENTRY_REQUEST_ID_DESCRIPTION });
