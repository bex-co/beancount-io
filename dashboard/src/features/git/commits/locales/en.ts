import type { TranslationEntry } from "@/i18n";

const enCommits: Record<string, TranslationEntry> = {
  "commits.versionHistory": {
    message: "Version History",
    description: "Navigation menu item for version history/commits",
  },
  "commits.listTitle": {
    message: "Commits",
    description: "Title for commits list page",
  },
  "commits.detailTitle": {
    message: "Commit Details",
    description: "Title for commit detail page",
  },
  "commits.filesChanged": {
    message: "files changed",
    description: "Label for number of files changed in commit",
  },
  "commits.changes": {
    message: "Changes",
    description: "Heading for commit changes/diff section",
  },
  "commits.hunkStartsAt": {
    message: "Diff hunk starts at old line {oldLine} and new line {newLine}.",
    description:
      "Accessible description of a source diff hunk's old and new starting lines",
  },
  "commits.addedLine": {
    message: "Added line",
    description: "Accessible label for an added line in a source diff",
  },
  "commits.removedLine": {
    message: "Removed line",
    description: "Accessible label for a removed line in a source diff",
  },
  "commits.noChanges": {
    message: "No changes to display",
    description: "Empty state when a commit has no diff content",
  },
  "commits.renamedWithoutChanges": {
    message: "File renamed without changes",
    description:
      "Body of a diff file section for a file that was renamed with no content changes",
  },
  "commits.noLineChanges": {
    message: "No line changes to show",
    description:
      "Body of a diff file section with no text changes, such as a file-mode or binary change",
  },
  "commits.noNewlineAtEnd": {
    message: "No newline at end of file",
    description:
      "Diff note after a file's last line when that version lacks a final line break",
  },
  "commits.diffParseError": {
    message: "The diff could not be read. It may be malformed.",
    description: "Error shown when commit diff content cannot be parsed",
  },
  "commits.loadLargeDiff": {
    message: "Load Large Diff",
    description: "Button to load and display large commit diff (1000+ lines)",
  },
  "commits.loadOlder": {
    message: "Load older commits",
    description: "Button to load the next page of older commits",
  },
  "commits.selectedOutsideHistory": {
    message: "The selected commit is outside the loaded history.",
    description:
      "Notice when the selected commit is absent from loaded history",
  },
  "commits.loadedOlder_one": {
    message: "Loaded {count} older commit",
    description:
      "Polite announcement after older commits are appended (one form)",
  },
  "commits.loadedOlder_other": {
    message: "Loaded {count} older commits",
    description:
      "Polite announcement after older commits are appended (other form)",
  },
  "commits.noCommits": {
    message: "No commits found",
    description: "Empty state for commits list",
  },
  "commits.notFound": {
    message: "Commit not found",
    description: "Error message when commit doesn't exist",
  },
  "commits.selectCommitToView": {
    message: "Select a commit to view details",
    description: "Placeholder text shown when no commit is selected",
  },
  "commits.loadingDiff": {
    message: "Loading diff...",
    description: "Loading state text when loading large diff",
  },
  "commits.largeDiffWarning": {
    message:
      "Warning: This diff is very large ({totalLines} lines). Syntax highlighting will be disabled for performance.",
    description: "Warning message for very large diffs (10000+ lines)",
  },
  "commits.fileCount_one": {
    message: "{count} file",
    description:
      "Number of files a commit changed, in its metadata line (one form)",
  },
  "commits.fileCount_other": {
    message: "{count} files",
    description:
      "Number of files a commit changed, in its metadata line (other form)",
  },
  "commits.additions": {
    message: "+{count}",
    description: "Label showing number of lines added",
  },
  "commits.deletions": {
    message: "-{count}",
    description: "Label showing number of lines deleted",
  },
};

export default enCommits;
