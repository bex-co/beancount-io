import { EXTRACTION_MAX_OUTPUT_TOKENS } from "../extraction-output-cap";
import {
  estimateModelCallTokens,
  estimateUploadTokens,
} from "../estimate-model-call-tokens";
import { classifyFile } from "../media-type-utils";
import {
  buildTransactionFileAnalysisPrompt,
  buildTransactionImageAnalysisPrompt,
  buildTransactionSystemPrompt,
  buildTransactionTextAnalysisPrompt,
} from "./prompts";

/**
 * What one statement parse is held against the AI allowance for: its prompt,
 * the upload, and the extraction's whole output cap, since how many rows a
 * statement has is unknown until the model has read it.
 */
export function estimateFileParseTokens({
  format,
  mediaType,
  contentLength,
}: {
  format: string;
  mediaType?: string;
  contentLength: number;
}): number {
  const category = classifyFile(format, mediaType);
  const prompt =
    category === "text"
      ? buildTransactionTextAnalysisPrompt(format, "")
      : category === "image"
        ? buildTransactionImageAnalysisPrompt()
        : buildTransactionFileAnalysisPrompt(format);
  return (
    estimateModelCallTokens(buildTransactionSystemPrompt(format), prompt, 0) +
    estimateUploadTokens(category, contentLength) +
    EXTRACTION_MAX_OUTPUT_TOKENS
  );
}
