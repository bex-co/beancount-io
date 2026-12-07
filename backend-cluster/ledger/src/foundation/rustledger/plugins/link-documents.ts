import type {
  BeancountError,
  DirectiveJson,
  LedgerOptions,
  MetaValueJson,
} from "@rustledger/wasm";
import { getEntryAccounts } from "../directive-filter";
import { looksLikeMetaLiteral } from "../journal-serialize";
import type { WrittenMeta } from "../source-meta-quoting";
import type { SourceSyntax } from "../source-slice";
import { pluginError, type PluginContext, type PluginResult } from "./types";
import {
  getDirectiveSourceLocation,
  inheritDirectiveSourceId,
} from "./provenance";

/**
 * Port of Fava 1.31's `link_documents` plugin. Any entry carrying `document*`
 * string metadata (e.g. `document: "receipt.pdf"`), on the entry itself or on
 * one of a transaction's postings, is linked to matching `document`
 * directives: each matched document gains a `dok-<entry-date>` link and a
 * `#linked` tag, and the entry (when it supports links — a transaction, a
 * document or a note) gains the same `dok-<entry-date>` link. A referenced
 * document that matches nothing is an error at the referencing entry, as
 * fava's `DocumentError` is: stock `bean-check` refuses the ledger.
 *
 * Matching mirrors the Python plugin: a bare basename uses basename + account
 * overlap, while every metadata path is also resolved relative to the source
 * file containing the referencing entry and compared with each Document's
 * source-relative full path. An entry-level reference may be filed under any of
 * the entry's accounts (Fava's `get_entry_accounts`: a pad's two accounts, a
 * custom's account values); a posting-level one only under that posting's
 * account. Source locations are carried in the internal provenance sidecar
 * populated by the engine before plugins run.
 *
 * Python keeps a `document*` value only when it is a `str`. The wire gives a
 * number and a date as text, so a number- or date-shaped value is read from
 * the source ({@link PluginContext.writtenMeta}): written bare (`1001`,
 * `2026-01-04`, `2 + 3`) it is a `Decimal` or a date and names no document;
 * quoted, or a tag (`#1001`), it is a string (w31-routine/345).
 *
 * The journal reads use the same matching, with or without the plugin, to
 * name the file each value links to, as Fava's `statement_path` does
 * ({@link statementDocument}, w31-routine/389).
 */

type Document = Extract<DirectiveJson, { type: "document" }>;

/** A `document*` value Python holds as a `str`, and where its document may be filed. */
export interface DocumentReference {
  /** The metadata key: `document`, or another that starts with it. */
  key: string;
  /** A path from the entry's source file, or a document's basename. */
  value: string;
  /** The accounts a document it names by basename must be filed under. */
  accounts: string[];
  /** The posting the key is on, by position; absent for the entry's own. */
  posting?: number;
}

/**
 * An entry's `document*` references in written order: its own keys, filed
 * under any of the entry's accounts (Fava's `get_entry_accounts`: a pad's two
 * accounts, a custom's account values), then each posting's, filed under that
 * posting's account alone. A number- or date-shaped value counts only where
 * `writtenMeta` says the source wrote it as a string (w31-routine/345).
 */
export function documentReferences(
  entry: DirectiveJson,
  writtenMeta?: WrittenMeta,
): DocumentReference[] {
  const isString = (account?: string) => (key: string, value: string) =>
    !looksLikeMetaLiteral(value) ||
    isPythonString(writtenMeta?.(entry, key, account));
  const references: DocumentReference[] = stringMeta(
    entry.meta,
    isString(),
  ).map(([key, value]) => ({ key, value, accounts: getEntryAccounts(entry) }));
  if (entry.type === "transaction") {
    entry.postings.forEach((posting, position) => {
      stringMeta(posting.meta, isString(posting.account)).forEach(
        ([key, value]) =>
          references.push({
            key,
            value,
            accounts: [posting.account],
            posting: position,
          }),
      );
    });
  }
  return references;
}

/**
 * The stream's `document` directives, indexed for the two ways a reference
 * names one: the document's file is the reference resolved from the source
 * file of the entry that holds it, or the document has the reference as its
 * basename and is filed under one of its accounts. Both lookups give stream
 * positions in stream order.
 */
export function indexDocuments(directives: readonly DirectiveJson[]) {
  const byBasename = new Map<string, number[]>();
  const byFullname = new Map<string, number[]>();
  const add = (map: Map<string, number[]>, key: string, position: number) => {
    const positions = map.get(key) ?? [];
    positions.push(position);
    map.set(key, positions);
  };
  directives.forEach((directive, position) => {
    if (directive.type !== "document") return;
    add(byBasename, basename(directive.path), position);
    add(byFullname, resolveDirectivePath(directive, directive.path), position);
  });
  return {
    /**
     * Python looks a reference up by basename as written: one that holds a
     * directory names no document this way, only by its full path.
     */
    byBasename: ({ value, accounts }: DocumentReference): number[] =>
      value === basename(value)
        ? (byBasename.get(value) ?? []).filter((position) =>
            accounts.includes((directives[position] as Document).account),
          )
        : [],
    byFullname: (entry: DirectiveJson, { value }: DocumentReference) =>
      byFullname.get(resolveDirectivePath(entry, value)) ?? [],
  };
}

export type DocumentIndex = ReturnType<typeof indexDocuments>;

/**
 * The position of the document a reference names, as Fava 1.31's
 * `statement_path` finds the file its journal links a `document*` value to:
 * the first document in stream order that either lookup matches. `undefined`
 * is Fava's `StatementNotFoundError`.
 */
export function statementDocument(
  documents: DocumentIndex,
  entry: DirectiveJson,
  reference: DocumentReference,
): number | undefined {
  const [byName] = documents.byBasename(reference);
  const [byPath] = documents.byFullname(entry, reference);
  if (byName === undefined || byPath === undefined) return byName ?? byPath;
  return Math.min(byName, byPath);
}

export function linkDocuments(
  directives: DirectiveJson[],
  _options: LedgerOptions,
  ctx: PluginContext,
): PluginResult {
  const documents = indexDocuments(directives);

  // Shallow-clone so we can rewrite documents/entries by position immutably.
  const out: DirectiveJson[] = directives.map((directive) => {
    const clone: DirectiveJson = { ...directive };
    inheritDirectiveSourceId(directive, clone);
    return clone;
  });
  const errors: BeancountError[] = [];

  directives.forEach((entry, index) => {
    const references = documentReferences(entry, ctx.writtenMeta);
    if (references.length === 0) return;

    const link = `dok-${entry.date}`;
    let linkedAny = false;

    references.forEach((reference) => {
      const matches = [...documents.byBasename(reference)];
      // Python's `by_fullname` keeps the last document with that file.
      const exact = documents.byFullname(entry, reference).at(-1);
      if (exact !== undefined && !matches.includes(exact)) matches.push(exact);
      if (matches.length === 0) {
        const source = getDirectiveSourceLocation(entry);
        errors.push(
          pluginError(`Document not found: '${reference.value}'`, {
            file: source?.filename,
            line: source?.lineno,
          }),
        );
        return;
      }
      matches.forEach((position) => {
        const doc = out[position] as Document;
        const linkedDocument: Document = {
          ...doc,
          links: addToSet(doc.links, link),
          tags: addToSet(doc.tags, "linked"),
        };
        inheritDirectiveSourceId(directives[position], linkedDocument);
        out[position] = linkedDocument;
      });
      linkedAny = true;
    });

    // Fava links every entry that has `links`: in Beancount 3 a note has
    // them too. The engine's note has none, so its links ride the same
    // field the parse restores a note's written ones into (w31-routine/341).
    if (
      linkedAny &&
      (entry.type === "transaction" ||
        entry.type === "document" ||
        entry.type === "note")
    ) {
      const linkable = out[index];
      const linkedEntry = {
        ...linkable,
        links: addToSet((linkable as SourceSyntax).links, link),
      } as DirectiveJson;
      inheritDirectiveSourceId(entry, linkedEntry);
      out[index] = linkedEntry;
    }
  });

  return { directives: out, errors };
}

/**
 * The `document*` keys of a metadata map whose values Python holds as a
 * `str`, in written order: text the wire gives, unless `isString` says the
 * source wrote a number or a date.
 */
function stringMeta(
  meta: Record<string, MetaValueJson> | undefined,
  isString: (key: string, value: string) => boolean,
): [key: string, value: string][] {
  if (meta === undefined) return [];
  return Object.entries(meta).flatMap(([key, value]) =>
    key.startsWith("document") &&
    typeof value === "string" &&
    isString(key, value)
      ? [[key, value] as [string, string]]
      : [],
  );
}

/**
 * Whether Python reads a value written as `written` as a `str`: quoted, a tag,
 * an account or a currency. One that starts like a number or a date is a
 * `Decimal`, a date or an amount. A value the source does not show is taken
 * as the string the wire gives.
 */
function isPythonString(written: string | undefined): boolean {
  return written === undefined || !/^[-+(.\d]/u.test(written);
}

function basename(path: string): string {
  const slash = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return slash === -1 ? path : path.slice(slash + 1);
}

/** POSIX-style `normpath`, with Windows separators accepted as input. */
function normalizePath(path: string): string {
  const absolute = path.startsWith("/");
  const parts: string[] = [];
  path
    .replaceAll("\\", "/")
    .split("/")
    .forEach((part) => {
      if (part === "" || part === ".") return;
      if (part === "..") {
        if (parts.length > 0 && parts[parts.length - 1] !== "..") parts.pop();
        else if (!absolute) parts.push(part);
        return;
      }
      parts.push(part);
    });
  const normalized = parts.join("/");
  return absolute ? `/${normalized}` : normalized;
}

function dirname(path: string): string {
  const normalized = path.replaceAll("\\", "/");
  const slash = normalized.lastIndexOf("/");
  return slash === -1 ? "" : normalized.slice(0, slash);
}

/** Resolve a document reference from the directive's original source file. */
function resolveDirectivePath(
  directive: DirectiveJson,
  reference: string,
): string {
  if (reference.startsWith("/") || /^[A-Za-z]:[\\/]/u.test(reference)) {
    return normalizePath(reference);
  }
  const sourceFile = getDirectiveSourceLocation(directive)?.filename;
  const parent = sourceFile === undefined ? "" : dirname(sourceFile);
  return normalizePath(parent ? `${parent}/${reference}` : reference);
}

/** Union preserving order, no duplicates (port of fava's `add_to_set`). */
function addToSet(existing: string[] | undefined, value: string): string[] {
  const next = existing ? [...existing] : [];
  if (!next.includes(value)) next.push(value);
  return next;
}
