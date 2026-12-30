import type {
  LanguageModelV4,
  LanguageModelV4CallOptions,
  LanguageModelV4StreamPart,
} from "@ai-sdk/provider";
import { wrapLanguageModel } from "ai";
import {
  estimateModelCallTokens,
  measurePrompt,
} from "@/features/llm/utils/estimate-model-call-tokens";
import { AGENT_PDF_PAGES } from "./beancount-agent";

/** The model call a turn is waiting on. */
interface CallInFlight {
  options: LanguageModelV4CallOptions;
  /** What it has written so far. */
  output: string;
  /** The input its provider stated when the reply opened; 0 when it did not. */
  statedInput: number;
}

/**
 * What a call cut off before its provider reported usage is taken to cost: an
 * estimate of its prompt, or the input the provider stated when that is more
 * (a PDF is estimated at a few pages, whatever it has), and of its output.
 */
function interruptedCallTokens({
  options: { prompt, tools },
  output,
  statedInput,
}: CallInFlight): number {
  const { text, fileTokens } = measurePrompt(
    { prompt, tools },
    AGENT_PDF_PAGES,
  );
  return Math.max(
    fileTokens + estimateModelCallTokens(text, output, 0),
    statedInput + estimateModelCallTokens("", output, 0),
  );
}

/**
 * The input tokens a provider's raw stream chunk states, cached ones
 * included. Anthropic states them as the reply opens (`message_start`); OpenAI
 * reports usage only at the end, which the `finish` part carries.
 */
function inputStatedBy(rawChunk: unknown): number {
  const usage = (
    rawChunk as {
      message?: { usage?: Record<string, unknown> | null } | null;
    } | null
  )?.message?.usage;
  return [
    usage?.input_tokens,
    usage?.cache_read_input_tokens,
    usage?.cache_creation_input_tokens,
  ].reduce<number>((sum, n) => sum + (typeof n === "number" ? n : 0), 0);
}

/**
 * Counts what a turn's model calls used as they run, so a turn cut off before
 * it ends can still be charged. A finished call counts what its provider
 * reported. The one in flight counts its prompt, estimated or as the provider
 * stated it, and an estimate of what it had written. A call the provider
 * refused counts nothing.
 */
export class TurnUsageMeter {
  private finishedTokens = 0;
  private inFlight: CallInFlight | undefined;
  /** The model that answered last, as its provider reports it. */
  answeredBy: string | undefined;
  /** The model calls the turn has made, answered or not. */
  calls = 0;
  /** What the last finished call used, prompt and reply, as reported. */
  lastCallTokens = 0;

  tokens(): number {
    return (
      this.finishedTokens +
      (this.inFlight ? interruptedCallTokens(this.inFlight) : 0)
    );
  }

  /** `model`, with its streamed calls counted here. */
  wrap(model: LanguageModelV4): LanguageModelV4 {
    return wrapLanguageModel({
      model,
      middleware: {
        specificationVersion: "v4",
        transformParams: async ({ params }) => ({
          ...params,
          includeRawChunks: true,
        }),
        wrapStream: async ({ doStream, params }) => {
          this.calls++;
          this.inFlight = { options: params, output: "", statedInput: 0 };
          let result;
          try {
            result = await doStream();
          } catch (err) {
            this.inFlight = undefined;
            throw err;
          }
          return {
            ...result,
            stream: result.stream.pipeThrough(
              new TransformStream<
                LanguageModelV4StreamPart,
                LanguageModelV4StreamPart
              >({
                transform: (part, controller) => {
                  this.count(part);
                  // Asked for by this meter alone.
                  if (part.type !== "raw") controller.enqueue(part);
                },
              }),
            ),
          };
        },
      },
    });
  }

  private count(part: LanguageModelV4StreamPart): void {
    switch (part.type) {
      case "raw":
        if (this.inFlight)
          this.inFlight.statedInput ||= inputStatedBy(part.rawValue);
        break;
      case "response-metadata":
        this.answeredBy = part.modelId ?? this.answeredBy;
        break;
      case "text-delta":
      case "reasoning-delta":
      case "tool-input-delta":
        if (this.inFlight) this.inFlight.output += part.delta;
        break;
      case "finish":
        this.lastCallTokens =
          (part.usage.inputTokens.total ?? 0) +
          (part.usage.outputTokens.total ?? 0);
        this.finishedTokens += this.lastCallTokens;
        this.inFlight = undefined;
        break;
    }
  }
}
