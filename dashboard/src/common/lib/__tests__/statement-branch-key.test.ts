import { describe, expect, it } from "vitest";
import { keepStatementBranchKey } from "../statement-branch-key";

describe("keepStatementBranchKey", () => {
  it("keys the choices by the entry replaced, through a second replace too", () => {
    const first = keepStatementBranchKey({ __TSR_key: "k1" });
    expect(first).toEqual({ statementBranchKey: "k1" });
    expect(keepStatementBranchKey({ ...first, __TSR_key: "k2" })).toEqual(
      first,
    );
  });

  it("gives an entry whose state the router emptied a key of its own", () => {
    const first = keepStatementBranchKey({});
    expect(first.statementBranchKey).toMatch(/^[a-z0-9]+$/);
    expect(keepStatementBranchKey({}).statementBranchKey).not.toBe(
      first.statementBranchKey,
    );
    expect(keepStatementBranchKey({ ...first, __TSR_key: "k2" })).toEqual(
      first,
    );
  });

  // The state it returns is the entry's whole state: without these a filter
  // change on an account journal lost the reader's place on Back.
  it("carries the scroll keys, and none of the router's own", () => {
    const previous = {
      __TSR_index: 3,
      __TSR_key: "k3",
      key: "k3",
      listScrollKey: "k1",
      profileListScrollKey: "k0",
    };
    expect(keepStatementBranchKey(previous)).toStrictEqual({
      statementBranchKey: "k3",
      listScrollKey: "k1",
      profileListScrollKey: "k0",
    });
    expect(keepStatementBranchKey({ __TSR_key: "k1" })).toStrictEqual({
      statementBranchKey: "k1",
    });
  });
});
