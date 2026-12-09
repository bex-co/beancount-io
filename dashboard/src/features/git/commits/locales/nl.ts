import type { TranslationEntry } from "@/i18n";

const nlCommits: Record<string, TranslationEntry> = {
  "commits.versionHistory": {
    message: "Versiegeschiedenis",
    description: "Navigation menu item for version history/commits",
  },
  "commits.listTitle": {
    message: "Commits",
    description: "Title for commits list page",
  },
  "commits.detailTitle": {
    message: "Commitdetails",
    description: "Title for commit detail page",
  },
  "commits.filesChanged": {
    message: "gewijzigde bestanden",
    description: "Label for number of files changed in commit",
  },
  "commits.changes": {
    message: "Wijzigingen",
    description: "Heading for commit changes/diff section",
  },
  "commits.hunkStartsAt": {
    message:
      "Het wijzigingsblok begint op regel {oldLine} van de oude versie en op regel {newLine} van de nieuwe versie.",
    description:
      "Accessible description of a source diff hunk's old and new starting lines",
  },
  "commits.addedLine": {
    message: "Toegevoegde regel",
    description: "Accessible label for an added line in a source diff",
  },
  "commits.removedLine": {
    message: "Verwijderde regel",
    description: "Accessible label for a removed line in a source diff",
  },
  "commits.noChanges": {
    message: "Geen wijzigingen om weer te geven",
    description: "Empty state when a commit has no diff content",
  },
  "commits.renamedWithoutChanges": {
    message: "Bestand hernoemd zonder wijzigingen",
    description:
      "Body of a diff file section for a file that was renamed with no content changes",
  },
  "commits.noLineChanges": {
    message: "Geen regelwijzigingen om te tonen",
    description:
      "Body of a diff file section with no text changes, such as a file-mode or binary change",
  },
  "commits.noNewlineAtEnd": {
    message: "Geen nieuwe regel aan het einde van het bestand",
    description:
      "Diff note after a file's last line when that version lacks a final line break",
  },
  "commits.diffParseError": {
    message: "Het verschil kon niet worden gelezen. Het is mogelijk ongeldig.",
    description: "Error shown when commit diff content cannot be parsed",
  },
  "commits.loadLargeDiff": {
    message: "Groot verschil laden",
    description: "Button to load and display large commit diff (1000+ lines)",
  },
  "commits.loadOlder": {
    message: "Oudere commits laden",
    description: "Button to load the next page of older commits",
  },
  "commits.selectedOutsideHistory": {
    message: "De geselecteerde commit staat buiten de geladen geschiedenis.",
    description:
      "Notice when the selected commit is absent from loaded history",
  },
  "commits.loadedOlder_one": {
    message: "{count} oudere commit geladen",
    description:
      "Polite announcement after older commits are appended (one form)",
  },
  "commits.loadedOlder_other": {
    message: "{count} oudere commits geladen",
    description:
      "Polite announcement after older commits are appended (other form)",
  },
  "commits.noCommits": {
    message: "Geen commits gevonden",
    description: "Empty state for commits list",
  },
  "commits.notFound": {
    message: "Commit niet gevonden",
    description: "Error message when commit doesn't exist",
  },
  "commits.selectCommitToView": {
    message: "Selecteer een commit om details te bekijken",
    description: "Placeholder text shown when no commit is selected",
  },
  "commits.loadingDiff": {
    message: "Verschil laden...",
    description: "Loading state text when loading large diff",
  },
  "commits.largeDiffWarning": {
    message:
      "Waarschuwing: Dit verschil is zeer groot ({totalLines} regels). Syntaxismarkering wordt uitgeschakeld voor prestaties.",
    description: "Warning message for very large diffs (10000+ lines)",
  },
  "commits.fileCount_one": {
    message: "{count} bestand",
    description:
      "Number of files a commit changed, in its metadata line (one form)",
  },
  "commits.fileCount_other": {
    message: "{count} bestanden",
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

export default nlCommits;
