import {
  AISDKError,
  generateText,
  type GenerateTextResult,
  type ToolSet,
} from "ai";
import { logger } from "@/shared/logger";
import { createFallbackLanguageModel } from "../utils/fallback-language-model";
import { ModelCallError, summarizeAiError } from "./ai-error-summary";

const llmLogger = logger.child({ module: "llm-client" });

type GenerateTextParams = Parameters<typeof generateText>[0];

// Derive the Output interface type from generateText's params without importing the
// Output namespace (which TypeScript treats as a namespace value, not a type).
type OutputType = NonNullable<Parameters<typeof generateText>[0]["output"]>;
type BaseParams = Omit<Parameters<typeof generateText>[0], "model" | "output">;

/**
 * LLM client with automatic provider fallback (Anthropic → OpenAI).
 * Fallback is handled inside the LanguageModel returned by createFallbackLanguageModel.
 */
export class LLMClient {
  private readonly model: ReturnType<typeof createFallbackLanguageModel>;

  constructor() {
    this.model = createFallbackLanguageModel();
  }

  /** The model a call asks for first; the fallback provider may answer. */
  get modelId(): string {
    return typeof this.model === "string" ? this.model : this.model.modelId;
  }

  async generate<OUTPUT extends OutputType>(
    params: BaseParams & { output?: OUTPUT },
  ): Promise<GenerateTextResult<ToolSet, Record<string, unknown>, OUTPUT>> {
    llmLogger.debug("Generating with LLM");
    try {
      return (await generateText({
        ...(params as GenerateTextParams),
        model: this.model,
      })) as GenerateTextResult<ToolSet, Record<string, unknown>, OUTPUT>;
    } catch (err) {
      // An AI SDK error holds the request it sent and the provider's raw
      // reply; only its summary leaves this layer, for whichever boundary
      // logs or answers with it (w2/m2/007). Other errors (a configuration
      // refusal, an abort) pass through as they are.
      if (!AISDKError.isInstance(err)) throw err;
      const summary = summarizeAiError(err);
      llmLogger.warn("Model call failed", {
        modelId: this.modelId,
        error: summary,
      });
      throw new ModelCallError(summary);
    }
  }
}
