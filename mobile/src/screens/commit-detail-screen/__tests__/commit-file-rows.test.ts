import { commitFileRows } from "../diff-utils";

/**
 * w21/132: FILES showed a rename as two "+0 −0" files, and an empty file's
 * creation looked the same as its deletion.
 */
const rename = [
  "diff --git a/qa-a.bean b/qa-c.bean",
  "similarity index 100%",
  "rename from qa-a.bean",
  "rename to qa-c.bean",
  "diff --git a/books.bean b/books.bean",
  "--- a/books.bean",
  "+++ b/books.bean",
  "@@ -1 +1,2 @@",
  " keep",
  "+rename from a line that reads like a header",
].join("\n");
const files = [
  { filename: "books.bean", additions: 1, deletions: 0 },
  { filename: "qa-a.bean", additions: 0, deletions: 0 },
  { filename: "qa-c.bean", additions: 0, deletions: 0 },
];

describe("commitFileRows", () => {
  it("collapses a rename into one row that names the old path", () => {
    expect(commitFileRows(files, rename)).toEqual([
      { ...files[0], status: "modified", previousFilename: null },
      { ...files[2], status: "renamed", previousFilename: "qa-a.bean" },
    ]);
  });

  it("tells an empty file's creation from its deletion", () => {
    const row = [{ filename: "qa/n.bean", additions: 0, deletions: 0 }];
    const header = "diff --git a/qa/n.bean b/qa/n.bean\n";
    expect(
      commitFileRows(row, `${header}new file mode 100644\n`)[0].status,
    ).toBe("added");
    expect(
      commitFileRows(row, `${header}deleted file mode 100644\n`)[0].status,
    ).toBe("removed");
  });

  it("keeps every row as an edit when the diff is missing", () => {
    expect(commitFileRows(files, null).map((row) => row.status)).toEqual([
      "modified",
      "modified",
      "modified",
    ]);
  });
});

/**
 * w23-routine/321: git quotes a path that holds `"`, `\` or a control
 * character, so the header never matched the server's unquoted filename and
 * the row fell back to an edit. Production diffs from the QA ledger, byte for
 * byte.
 */
const quotedDelete = {
  files: [
    { filename: 'qa-20261021-c"x.bean', additions: 0, deletions: 1 },
    { filename: "qa-20261021-p.bean", additions: 0, deletions: 1 },
  ],
  diff: [
    'diff --git "a/qa-20261021-c\\"x.bean" "b/qa-20261021-c\\"x.bean"',
    "deleted file mode 100644",
    "index 35585a9..0000000",
    '--- "a/qa-20261021-c\\"x.bean"',
    "+++ /dev/null",
    "@@ -1 +0,0 @@",
    "-; qa-20261021 c",
    "diff --git a/qa-20261021-p.bean b/qa-20261021-p.bean",
    "deleted file mode 100644",
    "index 2b50fd8..0000000",
    "--- a/qa-20261021-p.bean",
    "+++ /dev/null",
    "@@ -1 +0,0 @@",
    '-include "qa-20261021-c"x.bean"',
    "",
  ].join("\n"),
};
const quotedRename = {
  files: [
    { filename: 'qa-20261021-c"x.bean', additions: 0, deletions: 0 },
    { filename: "qa-20261021-p.bean", additions: 1, deletions: 1 },
  ],
  diff: [
    'diff --git a/qa-20261021-c.bean "b/qa-20261021-c\\"x.bean"',
    "similarity index 100%",
    "rename from qa-20261021-c.bean",
    'rename to "qa-20261021-c\\"x.bean"',
    "diff --git a/qa-20261021-p.bean b/qa-20261021-p.bean",
    "index 002d8b0..2b50fd8 100644",
    "--- a/qa-20261021-p.bean",
    "+++ b/qa-20261021-p.bean",
    "@@ -1 +1 @@",
    '-include "qa-20261021-c.bean"',
    '+include "qa-20261021-c"x.bean"',
    "",
  ].join("\n"),
};
const lineBreakAdd = {
  files: [{ filename: "qa-20261021-\nx.bean", additions: 1, deletions: 0 }],
  diff: [
    'diff --git "a/qa-20261021-\\nx.bean" "b/qa-20261021-\\nx.bean"',
    "new file mode 100644",
    "index 0000000..5283493",
    "--- /dev/null",
    '+++ "b/qa-20261021-\\nx.bean"',
    "@@ -0,0 +1 @@",
    "+; qa-20261021",
    "",
  ].join("\n"),
};
const lineBreakDelete = {
  files: [{ filename: "qa-20261021-\nx.bean", additions: 0, deletions: 1 }],
  diff: [
    'diff --git "a/qa-20261021-\\nx.bean" "b/qa-20261021-\\nx.bean"',
    "deleted file mode 100644",
    "index 5283493..0000000",
    '--- "a/qa-20261021-\\nx.bean"',
    "+++ /dev/null",
    "@@ -1 +0,0 @@",
    "-; qa-20261021",
    "",
  ].join("\n"),
};
const plainRename = {
  files: [
    { filename: "qa-20261021-d/inc2.bean", additions: 1, deletions: 1 },
    { filename: "qa-20261021-c.bean", additions: 0, deletions: 0 },
  ],
  diff: [
    "diff --git a/qa-20261021-b.bean b/qa-20261021-c.bean",
    "similarity index 100%",
    "rename from qa-20261021-b.bean",
    "rename to qa-20261021-c.bean",
    "diff --git a/qa-20261021-d/inc2.bean b/qa-20261021-d/inc2.bean",
    "index eb59deb..002d8b0 100644",
    "--- a/qa-20261021-d/inc2.bean",
    "+++ b/qa-20261021-d/inc2.bean",
    "@@ -1 +1 @@",
    '-include "qa-20261021-b.bean"',
    '+include "qa-20261021-c.bean"',
    "",
  ].join("\n"),
};
const plainAdd = {
  files: [
    { filename: "qa-20261021-c.bean", additions: 1, deletions: 0 },
    { filename: "qa-20261021-p.bean", additions: 1, deletions: 0 },
  ],
  diff: [
    "diff --git a/qa-20261021-c.bean b/qa-20261021-c.bean",
    "new file mode 100644",
    "index 0000000..35585a9",
    "--- /dev/null",
    "+++ b/qa-20261021-c.bean",
    "@@ -0,0 +1 @@",
    "+; qa-20261021 c",
    "diff --git a/qa-20261021-p.bean b/qa-20261021-p.bean",
    "new file mode 100644",
    "index 0000000..002d8b0",
    "--- /dev/null",
    "+++ b/qa-20261021-p.bean",
    "@@ -0,0 +1 @@",
    '+include "qa-20261021-c.bean"',
    "",
  ].join("\n"),
};

function statuses(commit: {
  files: { filename: string; additions: number; deletions: number }[];
  diff: string;
}) {
  return commitFileRows(commit.files, commit.diff).map((row) => [
    row.filename,
    row.status,
    row.previousFilename,
  ]);
}

describe("commitFileRows with quoted paths", () => {
  it("reads what the commit did to a file whose name git quotes", () => {
    expect(statuses(quotedDelete)).toEqual([
      ['qa-20261021-c"x.bean', "removed", null],
      ["qa-20261021-p.bean", "removed", null],
    ]);
    expect(statuses(quotedRename)).toEqual([
      ['qa-20261021-c"x.bean', "renamed", "qa-20261021-c.bean"],
      ["qa-20261021-p.bean", "modified", null],
    ]);
    expect(statuses(lineBreakAdd)).toEqual([
      ["qa-20261021-\nx.bean", "added", null],
    ]);
    expect(statuses(lineBreakDelete)).toEqual([
      ["qa-20261021-\nx.bean", "removed", null],
    ]);
  });

  it("leaves plain paths as they were", () => {
    expect(statuses(plainRename)).toEqual([
      ["qa-20261021-d/inc2.bean", "modified", null],
      ["qa-20261021-c.bean", "renamed", "qa-20261021-b.bean"],
    ]);
    expect(statuses(plainAdd)).toEqual([
      ["qa-20261021-c.bean", "added", null],
      ["qa-20261021-p.bean", "added", null],
    ]);
  });

  it("names a rename's quoted old path once, unquoted", () => {
    const files = [
      { filename: 'qa-c"x.bean', additions: 0, deletions: 0 },
      { filename: "qa-c.bean", additions: 0, deletions: 0 },
    ];
    const diff = [
      'diff --git "a/qa-c\\"x.bean" b/qa-c.bean',
      "similarity index 100%",
      'rename from "qa-c\\"x.bean"',
      "rename to qa-c.bean",
      "",
    ].join("\n");
    expect(commitFileRows(files, diff)).toEqual([
      { ...files[1], status: "renamed", previousFilename: 'qa-c"x.bean' },
    ]);
  });

  it("decodes escapes and octal UTF-8 bytes in a quoted path", () => {
    const filename = 'qa-café\t\\"\u{1f389}.bean';
    const header =
      'diff --git "a/qa-caf\\303\\251\\t\\\\\\"\\360\\237\\216\\211.bean" ' +
      '"b/qa-caf\\303\\251\\t\\\\\\"\\360\\237\\216\\211.bean"';
    const rows = commitFileRows(
      [{ filename, additions: 0, deletions: 0 }],
      `${header}\nnew file mode 100644\n`,
    );
    expect(rows[0].status).toBe("added");
  });

  it("keeps a quoted path whose bytes are not UTF-8 as an edit", () => {
    const rows = commitFileRows(
      [{ filename: "qa-�.bean", additions: 0, deletions: 0 }],
      'diff --git "a/qa-\\377.bean" "b/qa-\\377.bean"\nnew file mode 100644\n',
    );
    expect(rows[0].status).toBe("modified");
  });
});
