import { createAnthropic } from "@ai-sdk/anthropic";
import { createOpenAI } from "@ai-sdk/openai";
import { APICallError, wrapLanguageModel } from "ai";
import {
  type LanguageModelV4,
  type LanguageModelV4CallOptions,
} from "@ai-sdk/provider";
import { config } from "@/config/config";
import { ConfigurationError } from "@/shared/errors";
import { logger } from "@/shared/logger";
import { summarizeAiError } from "./ai-error-summary";

const fallbackLogger = logger.child({ module: "fallback-language-model" });

function isNonRetriableError(err: unknown): boolean {
  return APICallError.isInstance(err) && !err.isRetryable;
}

/** OpenAI's reasoning models, which write 100,000 tokens or more. */
const OPENAI_REASONING = /^(?:gpt-[5-9](?!.*-chat)|o\d)/;

/**
 * The most an OpenAI model writes in one reply. A model this does not know is
 * taken to write as little as GPT-4o.
 */
function openAiOutputLimit(modelId: string): number {
  if (OPENAI_REASONING.test(modelId)) return 100_000;
  return modelId.startsWith("gpt-4.1") ? 32_768 : 16_384;
}

/**
 * An OpenAI model that lowers a call's output cap to what it can write, as the
 * Anthropic provider does for its own. OpenAI refuses a higher one, which
 * would leave a large batch with no fallback.
 */
function withinOutputLimit(model: LanguageModelV4): LanguageModelV4 {
  return wrapLanguageModel({
    model,
    middleware: {
      specificationVersion: "v4",
      transformParams: async ({ params }) =>
        params.maxOutputTokens === undefined
          ? params
          : {
              ...params,
              maxOutputTokens: Math.min(
                params.maxOutputTokens,
                openAiOutputLimit(model.modelId),
              ),
            },
    },
  });
}

/**
 * A provider's failure as its log line reads it: the provider, its model and
 * the error's summary. The error itself holds the request it sent (the
 * prompt, so statement text, chat messages and signed upload URLs) and the
 * provider's raw reply, so it is never logged whole (w2/m2/007).
 */
function providerFailure(p: LanguageModelV4, err: unknown) {
  return {
    provider: p.provider,
    modelId: p.modelId,
    error: summarizeAiError(err),
  };
}

/**
 * The one refusal for "no LLM provider key" (ADR029 D5): a configuration
 * error, so REST answers 503 rather than 500, and every surface carries the
 * variables to set as the hint. It is not an `APICallError`, so neither the
 * AI SDK's retry loop nor the provider fallback below retries it.
 */
export function llmNotConfiguredError(): ConfigurationError {
  return new ConfigurationError(
    "LLM is not configured on this deployment",
    "Set ANTHROPIC_API_KEY or OPENAI_API_KEY (see .env.example)",
  );
}

/** The `provider` of the model returned when no key is set. */
export const UNCONFIGURED_PROVIDER = "unconfigured";

/**
 * Whether any direct provider credential is present. Callers that want a
 * clean domain error before doing real work (S3 reads, quota checks) test
 * this instead of waiting for the model to fail.
 */
export function isLlmConfigured(): boolean {
  return Boolean(config.anthropic.apiKey || config.openai.apiKey);
}

/**
 * Creates an Anthropic → OpenAI fallback LanguageModel from direct provider
 * credentials: `config.anthropic.apiKey` (primary, `ANTHROPIC_API_KEY`) and
 * `config.openai.apiKey` (fallback, `OPENAI_API_KEY`), calling the models in
 * `config.llm`. A provider is only included when its key is set, so the
 * fallback order is preserved. Connection-level failures
 * (rate limits, server errors) are caught before streaming begins, so the
 * next provider is tried transparently.
 *
 * Construction never throws (ADR 0011): with no key set this returns a model
 * whose calls fail with {@link llmNotConfiguredError}, so services can be
 * built — and the server can boot — without any LLM credential.
 */
export function createFallbackLanguageModel(): LanguageModelV4 {
  const anthropicKey = config.anthropic.apiKey;
  const openaiKey = config.openai.apiKey;

  const providers: LanguageModelV4[] = [];

  if (anthropicKey) {
    providers.push(createAnthropic({ apiKey: anthropicKey })(config.llm.model));
  }
  if (openaiKey) {
    providers.push(
      withinOutputLimit(
        createOpenAI({ apiKey: openaiKey })(config.llm.fallbackModel),
      ),
    );
  }

  if (providers.length === 0) {
    const fail = (): never => {
      throw llmNotConfiguredError();
    };
    const unconfigured: LanguageModelV4 = {
      specificationVersion: "v4",
      provider: UNCONFIGURED_PROVIDER,
      modelId: config.llm.model,
      supportedUrls: {},
      doGenerate: async () => fail(),
      doStream: async () => fail(),
    };
    return unconfigured;
  }

  const primary = providers[0];

  const model: LanguageModelV4 = {
    specificationVersion: "v4",
    get provider() {
      return primary.provider;
    },
    get modelId() {
      return primary.modelId;
    },
    get supportedUrls() {
      return primary.supportedUrls;
    },

    async doGenerate(options: LanguageModelV4CallOptions) {
      let lastError: unknown;
      for (let i = 0; i < providers.length; i++) {
        const p = providers[i];
        const isLast = i === providers.length - 1;
        try {
          return await p.doGenerate(options);
        } catch (err) {
          if (isLast && isNonRetriableError(err)) throw err;
          fallbackLogger.warn(
            "LLM provider failed in doGenerate, trying next",
            providerFailure(p, err),
          );
          lastError = err;
        }
      }
      throw lastError;
    },

    async doStream(options: LanguageModelV4CallOptions) {
      let lastError: unknown;
      for (let i = 0; i < providers.length; i++) {
        const p = providers[i];
        const isLast = i === providers.length - 1;
        try {
          return await p.doStream(options);
        } catch (err) {
          if (isLast && isNonRetriableError(err)) throw err;
          fallbackLogger.warn(
            "LLM provider failed in doStream, trying next",
            providerFailure(p, err),
          );
          lastError = err;
        }
      }
      throw lastError;
    },
  };

  return model;
}
