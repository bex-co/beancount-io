import { describe, expect, it } from "vitest";
import {
  displayableMetadataEntries,
  metadataValueText,
} from "../journal-metadata-entries";

describe("Journal metadata", () => {
  it("keeps user keys that start like a source location", () => {
    const meta = {
      filename: "main.bean",
      lineno: 17,
      __x__: "internal",
      linenote: "Imported from the monthly statement",
      "filename-orig": "receipt.pdf",
      "lineno-ref": 42,
    };

    expect(displayableMetadataEntries(meta)).toEqual([
      ["linenote", meta.linenote],
      ["filename-orig", meta["filename-orig"]],
      ["lineno-ref", meta["lineno-ref"]],
    ]);
  });

  it.each([
    [null, ""],
    [false, "false"],
    [0, "0"],
    ["receipt.pdf", "receipt.pdf"],
  ])("renders %s as %j", (value, text) => {
    expect(metadataValueText(value)).toBe(text);
  });
});
