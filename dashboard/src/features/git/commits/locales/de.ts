import type { TranslationEntry } from "@/i18n";

const deCommits: Record<string, TranslationEntry> = {
  "commits.versionHistory": {
    message: "Versionsverlauf",
    description: "Navigation menu item for version history/commits",
  },
  "commits.listTitle": {
    message: "Commits",
    description: "Title for commits list page",
  },
  "commits.detailTitle": {
    message: "Commit-Details",
    description: "Title for commit detail page",
  },
  "commits.filesChanged": {
    message: "geänderte Dateien",
    description: "Label for number of files changed in commit",
  },
  "commits.changes": {
    message: "Änderungen",
    description: "Heading for commit changes/diff section",
  },
  "commits.hunkStartsAt": {
    message:
      "Der Änderungsblock beginnt bei Zeile {oldLine} der alten Fassung und bei Zeile {newLine} der neuen Fassung.",
    description:
      "Accessible description of a source diff hunk's old and new starting lines",
  },
  "commits.addedLine": {
    message: "Hinzugefügte Zeile",
    description: "Accessible label for an added line in a source diff",
  },
  "commits.removedLine": {
    message: "Entfernte Zeile",
    description: "Accessible label for a removed line in a source diff",
  },
  "commits.noChanges": {
    message: "Keine Änderungen anzuzeigen",
    description: "Empty state when a commit has no diff content",
  },
  "commits.renamedWithoutChanges": {
    message: "Datei ohne Änderungen umbenannt",
    description:
      "Body of a diff file section for a file that was renamed with no content changes",
  },
  "commits.noLineChanges": {
    message: "Keine Zeilenänderungen anzuzeigen",
    description:
      "Body of a diff file section with no text changes, such as a file-mode or binary change",
  },
  "commits.noNewlineAtEnd": {
    message: "Kein Zeilenumbruch am Dateiende",
    description:
      "Diff note after a file's last line when that version lacks a final line break",
  },
  "commits.diffParseError": {
    message:
      "Die Differenz konnte nicht gelesen werden. Sie ist möglicherweise fehlerhaft.",
    description: "Error shown when commit diff content cannot be parsed",
  },
  "commits.loadLargeDiff": {
    message: "Große Differenz laden",
    description: "Button to load and display large commit diff (1000+ lines)",
  },
  "commits.loadOlder": {
    message: "Ältere Commits laden",
    description: "Button to load the next page of older commits",
  },
  "commits.selectedOutsideHistory": {
    message: "Der ausgewählte Commit liegt außerhalb des geladenen Verlaufs.",
    description:
      "Notice when the selected commit is absent from loaded history",
  },
  "commits.loadedOlder_one": {
    message: "{count} älterer Commit geladen",
    description:
      "Polite announcement after older commits are appended (one form)",
  },
  "commits.loadedOlder_other": {
    message: "{count} ältere Commits geladen",
    description:
      "Polite announcement after older commits are appended (other form)",
  },
  "commits.noCommits": {
    message: "Keine Commits gefunden",
    description: "Empty state for commits list",
  },
  "commits.notFound": {
    message: "Commit nicht gefunden",
    description: "Error message when commit doesn't exist",
  },
  "commits.selectCommitToView": {
    message: "Wählen Sie einen Commit aus, um Details anzuzeigen",
    description: "Placeholder text shown when no commit is selected",
  },
  "commits.loadingDiff": {
    message: "Differenz wird geladen...",
    description: "Loading state text when loading large diff",
  },
  "commits.largeDiffWarning": {
    message:
      "Warnung: Diese Differenz ist sehr groß ({totalLines} Zeilen). Syntaxhervorhebung wird aus Leistungsgründen deaktiviert.",
    description: "Warning message for very large diffs (10000+ lines)",
  },
  "commits.fileCount_one": {
    message: "{count} Datei",
    description:
      "Number of files a commit changed, in its metadata line (one form)",
  },
  "commits.fileCount_other": {
    message: "{count} Dateien",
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

export default deCommits;
