import type { DirectiveJson } from "@rustledger/wasm";
import { documentFilePath } from "./document-validation";
import {
  documentReferences,
  indexDocuments,
  statementDocument,
} from "./plugins/link-documents";
import type { WrittenMeta } from "./source-meta-quoting";

type Document = Extract<DirectiveJson, { type: "document" }>;

/** Each `document*` key to the repository file of the document its value names. */
type DocumentFileMap = Record<string, string>;

/** The document files an entry's `document*` metadata names. */
export interface EntryDocumentFiles {
  /** The entry's own keys. */
  entry?: DocumentFileMap;
  /** Each posting's keys, by the posting's position. */
  postings?: ReadonlyMap<number, DocumentFileMap>;
}

/**
 * The `document` entry each `document*` metadata value names, so a journal
 * row can link a receipt as Fava 1.31's journal does (w31-routine/389). Fava links
 * such a value to `statement_path`, which takes the first `document` in
 * ledger order whose file is the value resolved from the entry's own source
 * file, or that has the value as its basename and is filed under one of the
 * entry's accounts. It does so with or without `fava.plugins.link_documents`,
 * and so does this. The matching is the plugin's ({@link indexDocuments}).
 *
 * The answer is the document's repository-relative file, as its own journal
 * row's `filename` gives it. A value that matches nothing, or that Python
 * does not hold as a `str` (a bare `2024-01-05`), names no file.
 *
 * Each value is resolved on its own: an entry's under the entry's accounts, a
 * posting's under that posting's account, as the plugin files them. Fava's
 * link asks `statement_path` for the entry and the key alone, so a posting
 * whose key the entry or an earlier posting also writes opens that value's
 * document there; here each posting names its own.
 */
export function entryDocumentFiles(
  directives: readonly DirectiveJson[],
  writtenMeta?: WrittenMeta,
): Map<DirectiveJson, EntryDocumentFiles> {
  const found = new Map<DirectiveJson, EntryDocumentFiles>();
  if (!directives.some((directive) => directive.type === "document")) {
    return found;
  }
  const documents = indexDocuments(directives);
  directives.forEach((entry) => {
    const files: {
      entry?: DocumentFileMap;
      postings?: Map<number, DocumentFileMap>;
    } = {};
    for (const reference of documentReferences(entry, writtenMeta)) {
      const position = statementDocument(documents, entry, reference);
      if (position === undefined) continue;
      const file = documentFilePath(directives[position] as Document);
      if (reference.posting === undefined) {
        (files.entry ??= {})[reference.key] = file;
      } else {
        files.postings ??= new Map();
        const keys = files.postings.get(reference.posting) ?? {};
        keys[reference.key] = file;
        files.postings.set(reference.posting, keys);
      }
    }
    if (files.entry !== undefined || files.postings !== undefined) {
      found.set(entry, files);
    }
  });
  return found;
}
