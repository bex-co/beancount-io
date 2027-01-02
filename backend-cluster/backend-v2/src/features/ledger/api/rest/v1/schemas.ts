import { z } from "@/shared/zod-openapi-setup";
import { JOURNAL_FILTER_DESCRIPTION } from "@/features/ledger/utils/journal-filter-description";
import { ACCOUNT_ONLY_DESCRIPTION } from "@/features/ledger/utils/account-filter-description";
import { FAVA_TIME_DESCRIPTION } from "@/features/ledger/utils/relative-time-description";
import { PREVIEW_FLAG_DESCRIPTION } from "@/features/ledger/utils/preview-flag-description";
import { createLedgerId } from "@/shared/str";
import {
  LEDGER_OWNER_PATTERN,
  LEDGER_NAME_PATTERN,
  LEDGER_OWNER_RULE,
  LEDGER_NAME_RULE,
} from "@/shared/ledger-slug";

/**
 * Shared request shapes for the v1 surface.
 *
 * The ledger is addressed as two path segments, `{owner}/{name}`, never as one
 * `{ledgerId}` (ADR 0006 D7). A ledger id is `owner/name`, so putting it in a
 * single segment means a URL-encoded `%2F` that has to survive Cloudflare and
 * Caddy unchanged; the existing `/api-gateway/ledgers/:ledgerId/...` route
 * depends on exactly that, and v1 does not copy it.
 */

export const ledgerPathSchema = z
  .object({
    owner: z.string().regex(LEDGER_OWNER_PATTERN, LEDGER_OWNER_RULE).openapi({
      description: "Ledger owner's username",
      example: "alice",
    }),
    name: z.string().regex(LEDGER_NAME_PATTERN, LEDGER_NAME_RULE).openapi({
      description: "Ledger (repository) name",
      example: "main-ledger",
    }),
  })
  .openapi("LedgerPath", {
    description: "The ledger, addressed as two path segments",
  });

export type LedgerPath = z.infer<typeof ledgerPathSchema>;

/** `owner/name` from the path, in the form the service layer takes. */
export const ledgerIdOf = (params: LedgerPath): string =>
  createLedgerId(params.owner, params.name);

/**
 * REST null tolerance: an explicit null on an optional field means the
 * same as omitting it, normalized once here so every field spells it alike.
 */
export const nullToUndefined = <Schema extends z.ZodTypeAny>(schema: Schema) =>
  schema.nullish().transform((value) => value ?? undefined);

/**
 * The m7 preview flag twins, spread into each previewable mutation input:
 * `dryRun` is primary on REST, `dry_run` the alias MCP pastes in.
 */
export const dryRunBody = {
  dryRun: nullToUndefined(z.boolean()).optional().openapi({
    description: PREVIEW_FLAG_DESCRIPTION,
  }),
  // Twin (w23-routine/m9/t002): MCP spells it dry_run.
  dry_run: nullToUndefined(z.boolean()).optional().openapi({
    description: "Alias of dryRun, as MCP spells it.",
  }),
};

/** The delete's `removeIncludes` twins, spread into the file delete body. */
export const removeIncludesBody = {
  removeIncludes: nullToUndefined(z.boolean()).optional().openapi({
    description:
      "Also drop the exact `include` lines of other ledger files that reach this file, in the same commit. Without it, deleting an included file is refused. Glob includes are left as they are.",
  }),
  remove_includes: nullToUndefined(z.boolean()).optional().openapi({
    description: "Alias of removeIncludes, as MCP spells it.",
  }),
};

/**
 * One bean-check error as REST v1 publishes it: the message, `file:line` when
 * the loader reports one, and the engine's stable error code and a hint when it
 * has them (matches `BeanCheckError` and MCP's `beanCheckErrorSchema`, w31-routine/502).
 */
export const beanCheckErrorSchema = z.strictObject({
  message: z.string(),
  source: z.string().optional(),
  code: z.string().optional(),
  hint: z.string().optional().openapi({
    description:
      "What to do about the error, where the ledger can tell, such as the date for a statement's closing balance.",
  }),
});

/**
 * The ledger's projection check for a structured write, flat as the append
 * result publishes it: the error counts before and after plus the errors
 * the write adds. Always computed — `allowInvalid` suppresses only the
 * refusal (w23-routine/161).
 */
export const writeProjectionShape = {
  errorsBefore: z.number().int(),
  errorsAfter: z.number().int(),
  newErrors: z.array(beanCheckErrorSchema),
  valid: z.boolean().openapi({
    description:
      "True only when the write adds no bean-check error. A dry run returns the new errors instead of refusing, so gate on this, not on the status.",
  }),
};

/**
 * The verdict of a write that previews by projection and commits by reading
 * the ledger back (rename, revert): the projection's fields, and the two that
 * say bean-check could not run (w23-routine/233).
 */
export const writeVerdictShape = {
  ...writeProjectionShape,
  checked: z.literal(false).optional().openapi({
    description:
      "Present, as false, when bean-check could not run, so the other fields say nothing; `checkError` says why.",
  }),
  checkError: z.string().optional(),
};

/** An optional `account`, with what it does on the read that takes it. */
export const accountQuery = (
  description: string,
  example = "Assets:Bank:Checking",
) => z.string().optional().openapi({ description, example });

/**
 * Fava's own narrowing expressions, as `/journal` already publishes them. A
 * read that keeps whole entries replaces `account` with its own text.
 */
export const filterQuerySchema = z
  .object({
    account: accountQuery(ACCOUNT_ONLY_DESCRIPTION),
    filter: z.string().optional().openapi({
      description: JOURNAL_FILTER_DESCRIPTION,
      example: "#travel",
    }),
    time: z.string().optional().openapi({
      description: FAVA_TIME_DESCRIPTION,
      example: "2026",
    }),
  })
  .strict();
