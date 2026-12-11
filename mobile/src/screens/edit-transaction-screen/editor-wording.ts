import { sourceKind } from "../transaction-detail-screen/selectors/select-source-slice";

/** The translation keys the editor speaks in, by what it edits. */
export type EditorWording = {
  title: string;
  saved: string;
  saveFailed: string;
  /** An emptied draft: no save, and the way to remove the entry instead. */
  empty: string;
  loadFailed: string;
  conflict: string;
  removed: string;
};

const TRANSACTION: EditorWording = {
  title: "editTransaction",
  saved: "editSuccess",
  saveFailed: "editFailed",
  empty: "editTransactionEmpty",
  loadFailed: "editTransactionLoadFailed",
  conflict: "editConflict",
  removed: "transactionDetailRemoved",
};

const ENTRY: EditorWording = {
  title: "editEntry",
  saved: "editEntrySuccess",
  saveFailed: "editEntryFailed",
  empty: "editEntryEmpty",
  loadFailed: "editEntryLoadFailed",
  conflict: "editEntryConflict",
  removed: "entryDetailRemoved",
};

/**
 * What the editor calls its entry: a pad opened from a padding entry's
 * **Edit entry** read "Edit Transaction" and pointed an empty save at a
 * Delete its screen does not have (w23-routine/343). The loaded slice decides,
 * so a cold link reads right too; until it loads, the kind the detail screen
 * opened it as. Text it cannot place stays a transaction, as on that screen.
 */
export function editorWording(
  slice: string | null | undefined,
  openedAs?: string | null,
): EditorWording {
  const kind = (slice ? sourceKind(slice) : null) ?? openedAs ?? null;
  return kind && kind !== "transaction" ? ENTRY : TRANSACTION;
}
