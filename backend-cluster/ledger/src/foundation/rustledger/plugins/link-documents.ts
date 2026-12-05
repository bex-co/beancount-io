import type {
  BeancountError,
  DirectiveJson,
  LedgerOptions,
  MetaValueJson,
} from "@rustledger/wasm";
import { getEntryAccounts } from "../directive-filter";
import { looksLikeMetaLiteral } from "../journal-serialize";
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
 * quoted, or a tag (`#1001`), it is a string (w31/345).
 */

type Document = Extract<DirectiveJson, { type: "document" }>;

export function linkDocuments(
  directives: DirectiveJson[],
  _options: LedgerOptions,
  ctx: PluginContext,
): PluginResult {
  // Index document directives by file basename → their positions in the stream.
  const byBasename = new Map<string, number[]>();
  const byFullname = new Map<string, number>();
  directives.forEach((directive, index) => {
    if (directive.type === "document") {
      const key = basename(directive.path);
      const positions = byBasename.get(key) ?? [];
      positions.push(index);
      byBasename.set(key, positions);
      byFullname.set(resolveDirectivePath(directive, directive.path), index);
    }
  });

  // Shallow-clone so we can rewrite documents/entries by position immutably.
  const out: DirectiveJson[] = directives.map((directive) => {
    const clone: DirectiveJson = { ...directive };
    inheritDirectiveSourceId(directive, clone);
    return clone;
  });
  const errors: BeancountError[] = [];

  directives.forEach((entry, index) => {
    // Each reference paired with the accounts its document may be filed under:
    // all of the entry's accounts, or just the account of the posting the
    // metadata was found on.
    const isString = (account?: string) => (key: string, value: string) =>
      !looksLikeMetaLiteral(value) ||
      isPythonString(ctx.writtenMeta?.(entry, key, account));
    const references = documentReferences(entry.meta, isString()).map(
      (docName) => ({ docName, accounts: getEntryAccounts(entry) }),
    );
    if (entry.type === "transaction") {
      entry.postings.forEach((posting) => {
        documentReferences(posting.meta, isString(posting.account)).forEach(
          (docName) =>
            references.push({ docName, accounts: [posting.account] }),
        );
      });
    }
    if (references.length === 0) return;

    const link = `dok-${entry.date}`;
    let linkedAny = false;

    references.forEach(({ docName, accounts }) => {
      // Python indexes `by_basename[disk_doc]` using the metadata value as-is:
      // a value containing a directory does NOT broaden to every document with
      // that basename. It is handled by the exact source-relative lookup below.
      const matches = (
        docName === basename(docName)
          ? (byBasename.get(docName) ?? []).filter((position) =>
              accounts.includes((directives[position] as Document).account),
            )
          : []
      ).slice();
      const exact = byFullname.get(resolveDirectivePath(entry, docName));
      if (exact !== undefined && !matches.includes(exact)) matches.push(exact);
      if (matches.length === 0) {
        const source = getDirectiveSourceLocation(entry);
        errors.push(
          pluginError(`Document not found: '${docName}'`, {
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
    // field the parse restores a note's written ones into (w31/341).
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
 * The values of a metadata map's `document*` keys that Python holds as a
 * `str`, in written order: text the wire gives, unless `isString` says the
 * source wrote a number or a date.
 */
function documentReferences(
  meta: Record<string, MetaValueJson> | undefined,
  isString: (key: string, value: string) => boolean,
): string[] {
  if (meta === undefined) return [];
  return Object.entries(meta).flatMap(([key, value]) =>
    key.startsWith("document") &&
    typeof value === "string" &&
    isString(key, value)
      ? [value]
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
