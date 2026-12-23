import type {
  LanguageModelV4,
  LanguageModelV4CallOptions,
  LanguageModelV4StreamPart,
} from "@ai-sdk/provider";
import { wrapLanguageModel } from "ai";
import {
  estimateModelCallTokens,
  estimateUploadTokens,
} from "@/features/llm/utils/estimate-model-call-tokens";
import { classifyFile } from "@/features/llm/utils/media-type-utils";

/** The pages expected of a PDF whose reading was cut off. */
const INTERRUPTED_PDF_PAGES = 4;

/** What a call cut off before its provider reported usage is taken to cost. */
function estimateInterruptedCall(
  { prompt, tools }: LanguageModelV4CallOptions,
  output: string,
): number {
  let uploadTokens = 0;
  const text = JSON.stringify({ prompt, tools }, (_key, value: unknown) => {
    const part = value as {
      type?: unknown;
      mediaType?: unknown;
      data?: { type: string; data?: Uint8Array | string };
    } | null;
    if (part?.type !== "file" || typeof part.mediaType !== "string")
      return value;
    uploadTokens += estimateUploadTokens(
      classifyFile("", part.mediaType),
      part.data?.data?.length ?? 0,
      INTERRUPTED_PDF_PAGES,
    );
    return undefined;
  });
  return uploadTokens + estimateModelCallTokens(text, output, 0);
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
        this.finishedTokens +=
          (part.usage.inputTokens.total ?? 0) +
          (part.usage.outputTokens.total ?? 0);
        this.inFlight = undefined;
        break;
    }
  }
}
