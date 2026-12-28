/**
 * The most one extraction may write. Thinking counts toward this cap on
 * current Claude models, and a long statement is thousands of tokens of JSON
 * on its own.
 */
export const EXTRACTION_MAX_OUTPUT_TOKENS = 16384;
