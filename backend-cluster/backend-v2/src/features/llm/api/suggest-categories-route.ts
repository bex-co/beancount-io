import { requestPlatform } from "@/server/api/request-platform";
import { z } from "@/shared/zod-openapi-setup";
import { v1Route } from "@/server/rest/v1-route";
import { json } from "@/server/rest/v1-schemas";
import {
  ledgerPathSchema,
  ledgerIdOf,
} from "@/features/ledger/api/rest/v1/schemas";
import { jsonQuery } from "@/features/ledger/api/rest/v1/journal-reads";
import { MAX_SUGGEST_TRANSACTIONS } from "../utils/suggest-categories-cap";

const transactionToCategorizeSchema = z
  .object({
    rowIndex: z.number().int(),
    date: z.string(),
    payee: z.string(),
    description: z.string(),
    amount: z.number(),
  })
  .strict();

export const categorySuggestionSchema = z.object({
  rowIndex: z.number().int(),
  targetAccount: z.string(),
  confidence: z.number(),
  source: z.string(),
  reasoning: z.string().optional(),
});

/** The MCP resource carries the same array as one JSON-encoded query parameter. */
export const suggestCategoriesQuery = z.object({
  transactions: jsonQuery(
    z.array(transactionToCategorizeSchema),
    "JSON-encoded array of {rowIndex, date, payee, description, amount}",
    "transactions",
  ),
});

export const suggestCategoriesRoute = v1Route({
  method: "post",
  path: "/api-gateway/v1/ledgers/{owner}/{name}/import/suggest-categories",
  summary: "Suggest transaction categories from the ledger",
  description: `Suggest a target account for each supplied transaction using the ledger's open accounts and recent transaction history. At least 1 and at most ${MAX_SUGGEST_TRANSACTIONS} transactions per call; split a larger import into several calls. Requires assisted-categorization authority on the ledger and consumes AI quota, also when the model's answer cannot be used. Returns suggestions without writing entries.`,
  params: ledgerPathSchema,
  query: z.object({}).strict(),
  body: z
    .object({
      // The bounds are published here and enforced in LLMService, so REST,
      // GraphQL and MCP refuse an empty or over-cap batch with the same error.
      transactions: z.array(transactionToCategorizeSchema).openapi({
        minItems: 1,
        maxItems: MAX_SUGGEST_TRANSACTIONS,
        description: `Transactions to categorize; at least 1 and at most ${MAX_SUGGEST_TRANSACTIONS} per call`,
      }),
    })
    .strict(),
  responses: {
    200: json("Category suggestions", z.array(categorySuggestionSchema)),
  },
  handler: ({ layers, config }, { identity, params, body, ctx }) =>
    layers.services.llm.suggestCategories(
      identity,
      ledgerIdOf(params),
      body.transactions,
      requestPlatform(ctx.headers, identity, config),
    ),
});
