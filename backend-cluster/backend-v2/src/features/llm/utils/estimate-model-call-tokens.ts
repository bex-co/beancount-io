import { classifyFile, type FileCategory } from "./media-type-utils";

/** Fewer characters per token than typical English text, so the estimate errs high. */
const PROMPT_CHARS_PER_TOKEN = 3;
/** One answered item: a suggestion object with its one-sentence reasoning. */
const OUTPUT_TOKENS_PER_ITEM = 60;
/**
 * Room to think before a reply: thinking counts toward a call's output cap on
 * current Claude models.
 */
const THINKING_TOKENS = 16_384;
/** The structured-output schema and the reply's framing. */
const FIXED_OVERHEAD_TOKENS = 200;
/**
 * A photo as the models read it. Both scale a large photo down first: Claude
 * to about 1.15 megapixels, about 1,600 tokens; GPT-4o to fewer.
 */
const IMAGE_UPLOAD_TOKENS = 1_600;
/** One PDF page, read as its text plus a picture of the page. */
const PDF_PAGE_TOKENS = 2_500;

/**
 * A deliberately generous estimate of what one structured model call costs:
 * the prompt it sends plus an output allowance per item it answers. The AI
 * allowance holds this before the call and settles to the real usage after.
 */
export function estimateModelCallTokens(
  system: string,
  prompt: string,
  items: number,
): number {
  return (
    Math.ceil((system.length + prompt.length) / PROMPT_CHARS_PER_TOKEN) +
    FIXED_OVERHEAD_TOKENS +
    items * OUTPUT_TOKENS_PER_ITEM
  );
}

/**
 * The most a call that answers `items` items may write (`maxOutputTokens`):
 * the allowance per item its hold counts, and room to think. A full batch of
 * 500 rows is about 20,000 tokens of the 46,384 this gives it.
 */
export function suggestionOutputCap(items: number): number {
  return THINKING_TOKENS + items * OUTPUT_TOKENS_PER_ITEM;
}

/**
 * What an upload adds to the model call that reads it: a text upload is sent
 * whole (its bytes counted as prompt characters), an image as the provider
 * scales it, and a PDF page by page. A PDF's page count is unknown until the
 * model reads it, so the caller names how many pages to expect.
 */
export function estimateUploadTokens(
  category: FileCategory,
  contentLength: number,
  pdfPages: number,
): number {
  if (category === "text")
    return Math.ceil(contentLength / PROMPT_CHARS_PER_TOKEN);
  return category === "image"
    ? IMAGE_UPLOAD_TOKENS
    : pdfPages * PDF_PAGE_TOKENS;
}

/** What a text file's text adds to a prompt it is inlined in, sent as JSON. */
export function estimateInlinedTextTokens(text: string): number {
  return Math.ceil(JSON.stringify(text).length / PROMPT_CHARS_PER_TOKEN);
}

/**
 * A model call's prompt as the JSON text it is sent as, without its file
 * parts, and what those add: each is counted as an upload of its type
 * (`estimateUploadTokens`) instead of by its bytes or its URL. `prompt` is in
 * the AI SDK's message shape or a provider call's. A file's length is that of
 * the data it carries; a linked one carries none, so a linked PDF counts
 * `pdfPages` pages.
 */
export function measurePrompt(
  prompt: unknown,
  pdfPages: number,
): { text: string; fileTokens: number } {
  let fileTokens = 0;
  const text = JSON.stringify(prompt, (_key, value: unknown) => {
    const part = value as {
      type?: unknown;
      mediaType?: unknown;
      data?: { data?: { length: number } };
    } | null;
    if (part?.type !== "file" || typeof part.mediaType !== "string")
      return value;
    fileTokens += estimateUploadTokens(
      classifyFile("", part.mediaType),
      part.data?.data?.length ?? 0,
      pdfPages,
    );
    return undefined;
  });
  return { text, fileTokens };
}
