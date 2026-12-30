import type { LLMClient } from "../../../utils/llm-client";

/**
 * A double for a function that calls the model (`extractReceiptFromFile`,
 * `categorizeTransactions`, …). It tells the client it is given that the
 * provider reported `tokens`, as a real call does, then answers `result`.
 */
export function answering<T>(tokens: number, result: T) {
  return async (
    given: LLMClient | { readonly llmClient: LLMClient },
  ): Promise<T> => {
    const client = "llmClient" in given ? given.llmClient : given;
    client.onAnswer?.({ tokens });
    return result;
  };
}
