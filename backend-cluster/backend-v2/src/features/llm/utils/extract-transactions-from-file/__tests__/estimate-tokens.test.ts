import { EXTRACTION_MAX_OUTPUT_TOKENS } from "../../extraction-output-cap";
import { estimateFileParseTokens } from "../estimate-tokens";

const csv = (contentLength: number) =>
  estimateFileParseTokens({
    format: "csv",
    mediaType: "text/csv",
    contentLength,
  });

describe("estimateFileParseTokens", () => {
  it("holds a small export for less than the extraction's output cap alone", () => {
    expect(csv(2_048)).toBeLessThan(EXTRACTION_MAX_OUTPUT_TOKENS);
  });

  it("grows the reply with the export until it reaches the output cap", () => {
    const upload = (bytes: number) => Math.ceil(bytes / 3);
    // Below the cap, 3,000 more bytes hold more than their own prompt tokens.
    expect(csv(5_000) - csv(2_000)).toBeGreaterThan(upload(3_000));
    // At the cap, they add only the upload itself.
    const large = 1024 * 1024;
    expect(csv(large + 3_000) - csv(large)).toBe(upload(3_000));
  });
});
