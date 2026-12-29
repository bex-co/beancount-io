import { config } from "@/config/config";
import { inlinedTextBytes } from "../inlined-text-bytes";

describe("inlinedTextBytes", () => {
  it.each([
    ["claude-sonnet-5", 1_048_576],
    ["claude-opus-4-6", 1_048_576],
    ["claude-opus-5-6", 1_048_576],
    ["claude-haiku-5-5", 1_048_576],
    ["claude-haiku-4-5", 204_800],
    ["claude-haiku-4-5-20251001", 204_800],
    ["claude-opus-4-20250514", 204_800],
    ["claude-3-5-sonnet-20241022", 204_800],
    ["gpt-4o", 131_072],
    ["some-new-model", 131_072],
  ])("gives %s at most %i bytes of text", (modelId, bytes) => {
    expect(inlinedTextBytes(modelId)).toBe(bytes);
  });

  it("knows the default primary model's size", () => {
    expect(inlinedTextBytes(config.llm.model)).toBe(1_048_576);
  });
});
