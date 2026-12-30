import { requestPlatform } from "@/server/api/request-platform";
import { z } from "@/shared/zod-openapi-setup";
import { v1Route } from "@/server/rest/v1-route";
import { json } from "@/server/rest/v1-schemas";
import { resolveObjectKey } from "@/features/ledger/utils/object-key-alias";
import { PDFS_AT_ONCE_RULE } from "../service/pdf-parse-slots";
import {
  ledgerPathSchema,
  ledgerIdOf,
} from "@/features/ledger/api/rest/v1/schemas";

export const receiptParseResult = z.object({
  date: z.string().nullable(),
  payee: z.string(),
  description: z.string(),
  amount: z.number(),
  // Older gateways can omit the field until they serve the new contract.
  currency: z.string().nullable().optional(),
  sourceAccount: z.string().optional(),
  targetAccount: z.string().optional(),
});
export const receiptParseRoute = v1Route({
  method: "post",
  path: "/api-gateway/v1/ledgers/{owner}/{name}/import/parse-receipt",
  summary: "Parse a receipt and recommend ledger accounts",
  description: `Parse a caller-owned temporary image or PDF and recommend accounts from the selected ledger. Requires current content and asset read access; consumes extraction and recommendation tokens, also when the model's answer cannot be used. ${PDFS_AT_ONCE_RULE} No ledger write or preview.`,
  params: ledgerPathSchema,
  query: z.object({}).strict(),
  body: z
    .object({
      s3ObjectKey: z.string().optional(),
      // Twins (w23-routine/m11/t002): every key spelling works at every input.
      objectKey: z
        .string()
        .optional()
        .describe("Alias of s3ObjectKey, as the upload URL spells it."),
      receiptObjectKey: z
        .string()
        .optional()
        .describe("Alias of s3ObjectKey, as the insert path spells it."),
    })
    .strict(),
  responses: {
    200: json("Parsed receipt and account recommendations", receiptParseResult),
  },
  handler: ({ layers, config }, { identity, params, body, ctx }) =>
    layers.services.llm.parseReceipt(
      identity,
      resolveObjectKey(body),
      ledgerIdOf(params),
      requestPlatform(ctx.headers, identity, config),
    ),
});
