import type { LLMClient } from "../llm-client";
import { callLLM } from "../call-llm";
import { prepareLlmMessage } from "../prepare-llm-message";
import {
  buildReceiptSystemPrompt,
  buildReceiptAnalysisPrompt,
} from "./prompts";
import { ServiceUnavailableError } from "@/shared/errors";
import { type ParsedTransaction, type TokenUsage } from "../../types";

export async function extractReceiptFromFile({
  llmClient,
  fileUrl,
  format,
  mediaType,
  maxBytes,
}: {
  llmClient: LLMClient;
  fileUrl: string;
  format: string;
  mediaType?: string;
  /** The most bytes of a text upload read; see `prepareLlmMessage`. */
  maxBytes: number;
}): Promise<{
  transaction: ParsedTransaction;
  tokenUsage: TokenUsage;
  /** The model that answered, as its provider reports it. */
  modelId?: string;
}> {
  const { system, messages } = await prepareLlmMessage({
    fileUrl,
    format,
    mediaType,
    maxBytes,
    prompts: {
      system: () => buildReceiptSystemPrompt(),
      text: () => {
        throw new ServiceUnavailableError(
          "Receipt parsing requires an image or PDF file",
        );
      },
      image: () => buildReceiptAnalysisPrompt(),
      file: () => buildReceiptAnalysisPrompt(),
    },
  });

  const result = await callLLM({
    llmClient,
    system,
    messages,
    dateOptional: true,
  });
  const txn = result.transactions[0];
  if (!txn) {
    throw new ServiceUnavailableError(
      "Receipt parsing (no transaction extracted)",
    );
  }
  return {
    transaction: txn,
    tokenUsage: result.tokenUsage,
    modelId: result.modelId,
  };
}
