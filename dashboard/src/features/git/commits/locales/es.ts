import type { TranslationEntry } from "@/i18n";

const esCommits: Record<string, TranslationEntry> = {
  "commits.versionHistory": {
    message: "Historial de versiones",
    description: "Navigation menu item for version history/commits",
  },
  "commits.listTitle": {
    message: "Commits",
    description: "Title for commits list page",
  },
  "commits.detailTitle": {
    message: "Detalles del commit",
    description: "Title for commit detail page",
  },
  "commits.filesChanged": {
    message: "archivos modificados",
    description: "Label for number of files changed in commit",
  },
  "commits.changes": {
    message: "Cambios",
    description: "Heading for commit changes/diff section",
  },
  "commits.hunkStartsAt": {
    message:
      "El bloque de cambios empieza en la línea {oldLine} de la versión anterior y en la línea {newLine} de la nueva.",
    description:
      "Accessible description of a source diff hunk's old and new starting lines",
  },
  "commits.addedLine": {
    message: "Línea añadida",
    description: "Accessible label for an added line in a source diff",
  },
  "commits.removedLine": {
    message: "Línea eliminada",
    description: "Accessible label for a removed line in a source diff",
  },
  "commits.noChanges": {
    message: "No hay cambios para mostrar",
    description: "Empty state when a commit has no diff content",
  },
  "commits.renamedWithoutChanges": {
    message: "Archivo renombrado sin cambios",
    description:
      "Body of a diff file section for a file that was renamed with no content changes",
  },
  "commits.noLineChanges": {
    message: "No hay cambios de líneas que mostrar",
    description:
      "Body of a diff file section with no text changes, such as a file-mode or binary change",
  },
  "commits.noNewlineAtEnd": {
    message: "Falta el salto de línea al final del archivo",
    description:
      "Diff note after a file's last line when that version lacks a final line break",
  },
  "commits.diffParseError": {
    message: "No se pudo interpretar la diferencia. Puede estar dañada.",
    description: "Error shown when commit diff content cannot be parsed",
  },
  "commits.loadLargeDiff": {
    message: "Cargar diferencia grande",
    description: "Button to load and display large commit diff (1000+ lines)",
  },
  "commits.loadOlder": {
    message: "Cargar commits anteriores",
    description: "Button to load the next page of older commits",
  },
  "commits.selectedOutsideHistory": {
    message: "El commit seleccionado está fuera del historial cargado.",
    description:
      "Notice when the selected commit is absent from loaded history",
  },
  "commits.loadedOlder_one": {
    message: "Se ha cargado {count} commit anterior",
    description:
      "Polite announcement after older commits are appended (one form)",
  },
  "commits.loadedOlder_many": {
    message: "Se han cargado {count} commits anteriores",
    description:
      "Polite announcement after older commits are appended (many form)",
  },
  "commits.loadedOlder_other": {
    message: "Se han cargado {count} commits anteriores",
    description:
      "Polite announcement after older commits are appended (other form)",
  },
  "commits.noCommits": {
    message: "No se encontraron commits",
    description: "Empty state for commits list",
  },
  "commits.notFound": {
    message: "Commit no encontrado",
    description: "Error message when commit doesn't exist",
  },
  "commits.selectCommitToView": {
    message: "Selecciona un commit para ver los detalles",
    description: "Placeholder text shown when no commit is selected",
  },
  "commits.loadingDiff": {
    message: "Cargando diferencia...",
    description: "Loading state text when loading large diff",
  },
  "commits.largeDiffWarning": {
    message:
      "Advertencia: Esta diferencia es muy grande ({totalLines} líneas). El resaltado de sintaxis se desactivará por rendimiento.",
    description: "Warning message for very large diffs (10000+ lines)",
  },
  "commits.fileCount_one": {
    message: "{count} archivo",
    description:
      "Number of files a commit changed, in its metadata line (one form)",
  },
  "commits.fileCount_many": {
    message: "{count} de archivos",
    description:
      "Number of files a commit changed, in its metadata line (many form)",
  },
  "commits.fileCount_other": {
    message: "{count} archivos",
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

export default esCommits;
