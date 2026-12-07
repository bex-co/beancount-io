import { unifiedDiff } from "@/shared/unified-diff";

describe("unifiedDiff", () => {
  // A trailing newline ends the last line rather than starting an empty one
  // (w23-routine/005): a two-line file is two `+` lines, not three.
  it("renders a creation as all additions", () => {
    expect(unifiedDiff("new.bean", null, "a\nb\n")).toBe(
      "--- a/new.bean\n+++ b/new.bean\n@@ -0,0 +1,2 @@\n+a\n+b\n",
    );
  });

  it("renders a deletion as all removals", () => {
    expect(unifiedDiff("old.bean", "a\nb\n", null)).toBe(
      "--- a/old.bean\n+++ b/old.bean\n@@ -1,2 +0,0 @@\n-a\n-b\n",
    );
  });

  it("deletes a one-line file as one removed line", () => {
    expect(unifiedDiff("one-line.bean", "; text\n", null)).toBe(
      "--- a/one-line.bean\n+++ b/one-line.bean\n@@ -1,1 +0,0 @@\n-; text\n",
    );
  });

  it("marks a last line that has no newline the way git does", () => {
    expect(unifiedDiff("old.bean", "a\nb", null)).toBe(
      "--- a/old.bean\n+++ b/old.bean\n@@ -1,2 +0,0 @@\n-a\n-b\n" +
        "\\ No newline at end of file\n",
    );
  });

  it("shows adding a final newline as a change to the last line", () => {
    expect(unifiedDiff("main.bean", "a\nb", "a\nb\n")).toBe(
      "--- a/main.bean\n+++ b/main.bean\n@@ -1,2 +1,2 @@\n a\n-b\n" +
        "\\ No newline at end of file\n+b\n",
    );
  });

  it("renders a one-line change with context and hunk header", () => {
    const before = ["1", "2", "3", "4", "5", "6", "7", ""].join("\n");
    const after = ["1", "2", "3", "FOUR", "5", "6", "7", ""].join("\n");
    expect(unifiedDiff("main.bean", before, after)).toBe(
      "--- a/main.bean\n" +
        "+++ b/main.bean\n" +
        "@@ -1,7 +1,7 @@\n" +
        " 1\n 2\n 3\n-4\n+FOUR\n 5\n 6\n 7\n",
    );
  });

  it("returns an empty string when nothing changed", () => {
    expect(unifiedDiff("same.bean", "a\nb", "a\nb")).toBe("");
  });

  it("splits distant changes into separate hunks", () => {
    const before = Array.from({ length: 20 }, (_, i) => `line${i}`).join("\n");
    const afterLines = before.split("\n");
    afterLines[1] = "CHANGED-ONE";
    afterLines[18] = "CHANGED-TWO";
    const diff = unifiedDiff("big.bean", before, afterLines.join("\n"));
    expect(diff.match(/@@/g)).toHaveLength(4); // two headers × "@@" pairs
    expect(diff).toContain("-line1\n+CHANGED-ONE");
    expect(diff).toContain("-line18\n+CHANGED-TWO");
  });

  // `git diff -U3`: a hunk opens with at most three context lines, even where
  // more equal lines lead up to it — before the first change, or after a gap
  // wide enough to split two hunks.
  it("opens every hunk with three lines of context, as git does", () => {
    const before = Array.from({ length: 20 }, (_, i) => `${i + 1}\n`);
    const after = [...before];
    after[4] = "FIVE\n";
    after[14] = "FIFTEEN\n";
    expect(unifiedDiff("main.bean", before.join(""), after.join(""))).toBe(
      "--- a/main.bean\n+++ b/main.bean\n" +
        "@@ -2,7 +2,7 @@\n 2\n 3\n 4\n-5\n+FIVE\n 6\n 7\n 8\n" +
        "@@ -12,7 +12,7 @@\n 12\n 13\n 14\n-15\n+FIFTEEN\n 16\n 17\n 18\n",
    );
  });

  // w31-routine/361: the preview cap counts the change, not the file. A ledger file
  // past 10,000 lines still previews a small write as its own hunk.
  const lines = (count: number, label = "line") =>
    Array.from({ length: count }, (_, i) => `${label} ${i + 1}\n`).join("");

  it("previews one line appended to an 11,000-line file as one hunk", () => {
    const big = lines(11_000);
    expect(unifiedDiff("big.bean", big, `${big}appended\n`)).toBe(
      "--- a/big.bean\n+++ b/big.bean\n" +
        "@@ -10998,3 +10998,4 @@\n" +
        " line 10998\n line 10999\n line 11000\n+appended\n",
    );
  });

  it("previews a one-line change in the middle of a 100,000-line file", () => {
    const after = lines(100_000).replace("line 50000\n", "CHANGED\n");
    expect(unifiedDiff("big.bean", lines(100_000), after)).toBe(
      "--- a/big.bean\n+++ b/big.bean\n" +
        "@@ -49997,7 +49997,7 @@\n" +
        " line 49997\n line 49998\n line 49999\n-line 50000\n+CHANGED\n" +
        " line 50001\n line 50002\n line 50003\n",
    );
  });

  it("still refuses to render a whole-file rewrite past the budget", () => {
    expect(unifiedDiff("big.bean", lines(11_000), lines(11_000, "new"))).toBe(
      "--- a/big.bean\n+++ b/big.bean\n" +
        "@@ too large to preview (11000 → 11000 lines) @@\n",
    );
  });

  it("renders a creation up to 10,000 lines, and names both sizes past it", () => {
    const created = unifiedDiff("new.bean", null, lines(10_000));
    expect(created.startsWith("--- a/new.bean\n+++ b/new.bean\n")).toBe(true);
    expect(created).toContain("@@ -0,0 +1,10000 @@\n+line 1\n");
    expect(created.endsWith("+line 10000\n")).toBe(true);
    expect(unifiedDiff("new.bean", null, lines(10_001))).toBe(
      "--- a/new.bean\n+++ b/new.bean\n" +
        "@@ too large to preview (0 → 10001 lines) @@\n",
    );
    expect(unifiedDiff("old.bean", lines(10_001), null)).toBe(
      "--- a/old.bean\n+++ b/old.bean\n" +
        "@@ too large to preview (10001 → 0 lines) @@\n",
    );
  });

  // The budget counts rendered lines, context included: 9,994 added lines
  // plus three lines of context on each side is exactly 10,000.
  it("counts context lines toward the budget", () => {
    const shared = lines(10, "shared");
    const insert = (count: number) =>
      unifiedDiff(
        "big.bean",
        shared + shared,
        shared + lines(count, "new") + shared,
      );
    expect(insert(9_994)).toContain("@@ -8,6 +8,10000 @@\n");
    expect(insert(9_995)).toBe(
      "--- a/big.bean\n+++ b/big.bean\n" +
        "@@ too large to preview (20 → 10015 lines) @@\n",
    );
  });
});
