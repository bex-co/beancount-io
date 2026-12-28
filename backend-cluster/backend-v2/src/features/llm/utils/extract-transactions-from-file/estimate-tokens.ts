import { EXTRACTION_MAX_OUTPUT_TOKENS } from "../extraction-output-cap";
import {
  estimateModelCallTokens,
  estimateUploadTokens,
} from "../estimate-model-call-tokens";
import { classifyFile, type FileCategory } from "../media-type-utils";
import {
  buildTransactionFileAnalysisPrompt,
  buildTransactionImageAnalysisPrompt,
  buildTransactionSystemPrompt,
  buildTransactionTextAnalysisPrompt,
} from "./prompts";

/** One row as the model writes it back: date, payee, description and amount as JSON, 30 to 40 tokens. */
const OUTPUT_TOKENS_PER_ROW = 40;
/**
 * A narrow export row: a date, a short memo and an amount with its line end.
 * A wider row, with balances and references the reply drops, is held for more
 * than it needs.
 */
const TEXT_ROW_BYTES = 40;
/** About as many rows as a statement page lists. */
const ROWS_PER_PAGE = 40;
/** The pages a statement PDF is held for: a month's statement runs a few. */
const STATEMENT_PDF_PAGES = 4;

/**
 * The reply a statement parse is held for: the rows its upload can hold, at
 * most the extraction's output cap. A text upload is counted in narrow rows,
 * an image as one page of rows and a PDF as a few.
 */
function estimateStatementOutputTokens(
  category: FileCategory,
  contentLength: number,
): number {
  const rows =
    category === "text"
      ? Math.ceil(contentLength / TEXT_ROW_BYTES)
      : (category === "image" ? 1 : STATEMENT_PDF_PAGES) * ROWS_PER_PAGE;
  return Math.min(rows * OUTPUT_TOKENS_PER_ROW, EXTRACTION_MAX_OUTPUT_TOKENS);
}

/**
 * What one statement parse is held against the AI allowance for: its prompt,
 * the upload, and a reply sized to the upload. The hold is settled to the
 * real usage, so a statement with more rows than expected is still charged
 * what it used.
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
    estimateUploadTokens(category, contentLength, STATEMENT_PDF_PAGES) +
    estimateStatementOutputTokens(category, contentLength)
  );
}
