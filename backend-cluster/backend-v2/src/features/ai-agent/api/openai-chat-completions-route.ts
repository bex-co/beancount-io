import Router from "@koa/router";
import { z } from "zod";
import { type AppLayers } from "@/foundation/composition";
import type { AppConfig } from "@/config/config";
import { BadUserInputError } from "@/shared/errors";
import { requireOwnPage } from "@/server/rest/v1-route";
import { resolveAuthUser } from "../utils/route-guards";

/** The model `bea ask` sends, and the one a request naming none gets. */
const PROXY_DEFAULT_MODEL = "gpt-4o";

/**
 * The largest output cap a request may name, which bounds one call's output
 * spend. `bea ask` sends 1,500, the cap the proxy sends when a request names
 * none.
 */
const MAX_PROXY_OUTPUT_TOKENS = 4096;

const TOKEN_CAP_FIELDS = new Set(["max_tokens", "max_completion_tokens"]);

/**
 * The models the proxy forwards: `gpt-4o`, plus `LLM_FALLBACK_MODEL` when an
 * operator set it (a self-hosted gateway behind `OPENAI_BASE_URL` may serve
 * another model). Any other model is refused before quota or upstream work.
 */
function proxyModels(config: Pick<AppConfig, "llm">): string[] {
  return [...new Set([PROXY_DEFAULT_MODEL, config.llm.fallbackModel])];
}

const outputTokenCapSchema = z
  .number()
  .int()
  .positive()
  .max(MAX_PROXY_OUTPUT_TOKENS)
  .optional();

const chatMessageSchema = z.union([
  z.object({ role: z.literal("system"), content: z.string() }),
  z.object({ role: z.literal("user"), content: z.string() }),
  z.object({
    role: z.literal("assistant"),
    content: z.string().nullable().optional(),
    tool_calls: z
      .array(
        z.object({
          id: z.string(),
          type: z.literal("function"),
          function: z.object({ name: z.string(), arguments: z.string() }),
        }),
      )
      .optional(),
  }),
  z.object({
    role: z.literal("tool"),
    content: z.string(),
    tool_call_id: z.string(),
  }),
]);

const chatCompletionBodySchema = z
  .object({
    model: z.string().optional().default(PROXY_DEFAULT_MODEL),
    messages: z.array(chatMessageSchema).min(1),
    temperature: z.number().min(0).max(2).optional(),
    max_tokens: outputTokenCapSchema,
    max_completion_tokens: outputTokenCapSchema,
    tools: z
      .array(
        z.object({
          type: z.literal("function"),
          function: z.object({
            name: z.string(),
            description: z.string().optional(),
            parameters: z.record(z.string(), z.unknown()).optional(),
          }),
        }),
      )
      .optional(),
  })
  .refine(
    ({ max_tokens, max_completion_tokens }) =>
      max_tokens === undefined || max_completion_tokens === undefined,
    { message: "Specify only one output token cap" },
  );

export function setOpenAIChatCompletionsRoute(
  router: Router,
  layers: AppLayers,
  config: AppConfig,
): void {
  router.post(
    "/api-gateway/ai/openai/chat/completions",
    requireOwnPage(config),
    async (ctx) => {
      const { identity } = await resolveAuthUser(ctx, {
        models: layers.database.models,
        db: layers.database.db,
        config,
      });

      const parseResult = chatCompletionBodySchema.safeParse(ctx.request.body);
      if (!parseResult.success) {
        const field = parseResult.error.issues[0]?.path[0];
        if (typeof field === "string" && TOKEN_CAP_FIELDS.has(field)) {
          throw new BadUserInputError(
            `${field} must be a whole number from 1 to ${MAX_PROXY_OUTPUT_TOKENS}`,
            field,
          );
        }
        throw new BadUserInputError("Invalid request body");
      }
      const allowedModels = proxyModels(config);
      if (!allowedModels.includes(parseResult.data.model)) {
        throw new BadUserInputError(
          `This model proxy forwards only ${allowedModels.join(", ")}`,
          "model",
          `Omit model, or set it to ${allowedModels.join(" or ")}`,
        );
      }

      ctx.body = await layers.services.llm.invokeOpenAI(
        identity,
        parseResult.data,
      );
    },
  );
}
