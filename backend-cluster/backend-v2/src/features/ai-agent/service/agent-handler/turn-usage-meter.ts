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

/** What a call cut off before its provider reported usage is taken to cost. */
function estimateInterruptedCall(
  { prompt, tools }: LanguageModelV4CallOptions,
  output: string,
): number {
  const { text, fileTokens } = measurePrompt(
    { prompt, tools },
    AGENT_PDF_PAGES,
  );
  return fileTokens + estimateModelCallTokens(text, output, 0);
}

/**
 * Counts what a turn's model calls used as they run, so a turn cut off before
 * it ends can still be charged. A finished call counts what its provider
 * reported. The one in flight counts an estimate of its prompt and of what it
 * had written. A call the provider refused counts nothing.
 */
export class TurnUsageMeter {
  private finishedTokens = 0;
  private inFlight:
    | { options: LanguageModelV4CallOptions; output: string }
    | undefined;
  /** The model that answered last, as its provider reports it. */
  answeredBy: string | undefined;
  /** The model calls the turn has made, answered or not. */
  calls = 0;
  /** What the last finished call used, prompt and reply, as reported. */
  lastCallTokens = 0;

  tokens(): number {
    return (
      this.finishedTokens +
      (this.inFlight
        ? estimateInterruptedCall(this.inFlight.options, this.inFlight.output)
        : 0)
    );
  }

  /** `model`, with its streamed calls counted here. */
  wrap(model: LanguageModelV4): LanguageModelV4 {
    return wrapLanguageModel({
      model,
      middleware: {
        specificationVersion: "v4",
        wrapStream: async ({ doStream, params }) => {
          this.calls++;
          this.inFlight = { options: params, output: "" };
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
                  controller.enqueue(part);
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
