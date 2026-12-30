import type { LLMClient } from "../llm-client";
import { callLLM } from "../call-llm";
import { prepareLlmMessage } from "../prepare-llm-message";
import {
  buildReceiptSystemPrompt,
  buildReceiptAnalysisPrompt,
} from "./prompts";
import { ServiceUnavailableError } from "@/shared/errors";
import type { ParsedTransaction } from "../../types";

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
}): Promise<{ transaction: ParsedTransaction }> {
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

  const { transactions } = await callLLM({
    llmClient,
    system,
    messages,
    dateOptional: true,
  });
  const txn = transactions[0];
  if (!txn) {
    throw new ServiceUnavailableError(
      "Receipt parsing (no transaction extracted)",
    );
  }
  return { transaction: txn };
}
