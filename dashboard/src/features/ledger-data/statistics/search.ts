import { z } from "zod";

export const LAST_ENTRY_SORTS = [
  "account-asc",
  "account-desc",
  "date-asc",
  "date-desc",
] as const;

export const DEFAULT_LAST_ENTRY_SORT = "account-asc";

export const statisticsSearchSchema = z.object({
  lastEntrySort: z.enum(LAST_ENTRY_SORTS).optional().catch(undefined),
});
