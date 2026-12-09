import type { DirectiveJson, PostingJson } from "@rustledger/wasm";
import { buildEntryIdMap } from "../entry-hash";

export interface DirectiveSourceLocation {
  /** Repository-relative file containing the original source directive. */
  filename: string;
  /** One-based line number of the directive's source block. */
  lineno: number;
  /** Parallel to this transaction's postings, when source lines were requested. */
  postingLines?: Array<number | null>;
}

/**
 * Source identity carried across post-parse plugin rewrites. A WeakMap keeps the
 * provenance internal (it never leaks into Beancount metadata/JSON) and lets the
 * cached directive objects be collected normally.
 */
const sourceIds = new WeakMap<DirectiveJson, string>();
const sourceLocations = new WeakMap<DirectiveJson, DirectiveSourceLocation>();
// Booking can split or reorder postings. Keep a line on the posting object
// itself so a change of order cannot assign its line to a different posting.
const postingSourceLines = new WeakMap<PostingJson, number>();

function setDirectiveSourceLocation(
  directive: DirectiveJson,
  location: DirectiveSourceLocation,
): void {
  sourceLocations.set(directive, location);
  if (directive.type !== "transaction" || location.postingLines === undefined)
    return;
  const { postingLines } = location;
  directive.postings.forEach((posting, index) => {
    const line = postingLines[index];
    if (line != null) postingSourceLines.set(posting, line);
  });
}

export function getPostingSourceLine(posting: PostingJson): number | undefined {
  return postingSourceLines.get(posting);
}
/**
 * Directives a plugin or the pad pass made from another one: a copy shares its
 * source's identity (so a click on it reaches the source's text), which is why
 * a client has to be told it is a copy before offering to edit or delete it.
 * A directive a plugin only rewrites in place (links, tags) is not one. A
 * document found in an `option "documents"` folder has no source text at all,
 * and is marked too (w21/738).
 */
const generatedDirectives = new WeakSet<DirectiveJson>();
/**
 * Transactions the engine could not book (no matching lot, an amount it cannot
 * interpolate). Beancount books none of their postings; here they stay in the
 * stream so the journal and Entry Context can still open them, and every
 * balance read skips them (w21/678). A sale that fails in one currency group
 * of a transaction with others is no such transaction: stock books the other
 * groups, and so does the snapshot (w31-routine/201).
 */
const unbookedDirectives = new WeakSet<DirectiveJson>();
/**
 * The unbooked transactions Beancount refuses before it books them: its
 * `categorize_by_currency` cannot put a posting in a currency group, or finds
 * a second posting with no amount. Stock keeps a transaction whose sale fails,
 * with no postings, but leaves these out of its entries, so they give no
 * payee, narration, tag, link or year either (w31-routine/215).
 */
const uncategorizedDirectives = new WeakSet<DirectiveJson>();

/** Seed source IDs and optional locations on the raw pre-plugin stream. */
export function seedDirectiveSourceIds(
  directives: DirectiveJson[],
  locationsById?: ReadonlyMap<string, DirectiveSourceLocation>,
): void {
  const ids = buildEntryIdMap(directives);
  directives.forEach((directive) => {
    const id = ids.get(directive);
    if (id === undefined) return;
    sourceIds.set(directive, id);
    const location = locationsById?.get(id);
    if (location !== undefined) setDirectiveSourceLocation(directive, location);
  });
}

/** Copy a directive's original source identity onto a plugin-generated clone. */
export function inheritDirectiveSourceId(
  source: DirectiveJson,
  output: DirectiveJson,
): void {
  const id = sourceIds.get(source);
  if (id !== undefined) sourceIds.set(output, id);
  const location = sourceLocations.get(source);
  if (location !== undefined) sourceLocations.set(output, location);
  // A rewrite of a copy (a link added to it) is still a copy.
  if (generatedDirectives.has(source)) generatedDirectives.add(output);
}

/** Record that `output` was generated from the directive it inherited its source from. */
export function markGeneratedDirective(output: DirectiveJson): void {
  generatedDirectives.add(output);
}

/** Whether a directive is a copy a plugin or the pad pass generated. */
export function isGeneratedDirective(directive: DirectiveJson): boolean {
  return generatedDirectives.has(directive);
}

/**
 * The repository path of a document an `option "documents"` folder supplied,
 * else null: a generated `document` with no source of its own (a link or tag
 * rewrite of one is still one). It has no line in any ledger file, so Entry
 * Context shows it with no text, and an edit or delete of it is refused
 * naming the file to rename, move or delete instead (w5/m15).
 */
export function discoveredDocumentFile(
  directive: DirectiveJson,
): string | null {
  return directive.type === "document" &&
    generatedDirectives.has(directive) &&
    !sourceIds.has(directive)
    ? directive.path
    : null;
}

/** Record that the engine reported a booking error for this transaction. */
export function markUnbookedDirective(directive: DirectiveJson): void {
  unbookedDirectives.add(directive);
}

/** Whether a transaction failed booking and is not part of any balance. */
export function isUnbookedDirective(directive: DirectiveJson): boolean {
  return unbookedDirectives.has(directive);
}

/** Record that stock refuses this unbooked transaction before booking it. */
export function markUncategorizedDirective(directive: DirectiveJson): void {
  uncategorizedDirectives.add(directive);
}

/** Whether stock leaves this transaction out of its entries altogether. */
export function isUncategorizedDirective(directive: DirectiveJson): boolean {
  return uncategorizedDirectives.has(directive);
}

/**
 * The entries as stock keeps them, for a report: a transaction it refuses
 * before booking is gone, and one whose booking fails stays with no postings.
 * Such a sale is in no balance or posting count, but it is still an entry and
 * still dates the report's span (w31-routine/312). The copy keeps the marks.
 */
export function stockKeptEntries(
  directives: readonly DirectiveJson[],
): DirectiveJson[] {
  const kept: DirectiveJson[] = [];
  for (const directive of directives) {
    if (directive.type !== "transaction" || !isUnbookedDirective(directive)) {
      kept.push(directive);
    } else if (!isUncategorizedDirective(directive)) {
      const empty: DirectiveJson = { ...directive, postings: [] };
      inheritDirectiveSourceId(directive, empty);
      unbookedDirectives.add(empty);
      kept.push(empty);
    }
  }
  return kept;
}

/** Serialize which transactions stock cannot categorize, parallel to the input. */
export function captureUncategorizedDirectives(
  directives: readonly DirectiveJson[],
): boolean[] {
  return directives.map((directive) => uncategorizedDirectives.has(directive));
}

/** Restore the uncategorized marks on the fresh objects from postMessage. */
export function restoreUncategorizedDirectives(
  directives: readonly DirectiveJson[],
  captured: readonly boolean[],
): void {
  directives.forEach((directive, index) => {
    if (captured[index] === true) uncategorizedDirectives.add(directive);
  });
}

/** Serialize which directives failed booking, parallel to the input. */
export function captureUnbookedDirectives(
  directives: readonly DirectiveJson[],
): boolean[] {
  return directives.map((directive) => unbookedDirectives.has(directive));
}

/** Restore the not-booked marks on the fresh objects created by postMessage. */
export function restoreUnbookedDirectives(
  directives: readonly DirectiveJson[],
  captured: readonly boolean[],
): void {
  directives.forEach((directive, index) => {
    if (captured[index] === true) unbookedDirectives.add(directive);
  });
}

/** Original pre-plugin entry ID for a directive, when it has source provenance. */
export function getDirectiveSourceId(
  directive: DirectiveJson,
): string | undefined {
  return sourceIds.get(directive);
}

/** Original source file/line for a directive, including plugin-generated clones. */
export function getDirectiveSourceLocation(
  directive: DirectiveJson,
): DirectiveSourceLocation | undefined {
  return sourceLocations.get(directive);
}

/** Serialize provenance before directives cross a worker structured clone. */
export function captureDirectiveSourceIds(
  directives: readonly DirectiveJson[],
): Array<string | null> {
  return directives.map((directive) => sourceIds.get(directive) ?? null);
}

/** Serialize which directives are generated copies, parallel to the input. */
export function captureGeneratedDirectives(
  directives: readonly DirectiveJson[],
): boolean[] {
  return directives.map((directive) => generatedDirectives.has(directive));
}

/** Restore the generated marks on the fresh objects created by postMessage. */
export function restoreGeneratedDirectives(
  directives: readonly DirectiveJson[],
  captured: readonly boolean[],
): void {
  directives.forEach((directive, index) => {
    if (captured[index] === true) generatedDirectives.add(directive);
  });
}

/** Restore provenance on the fresh directive objects created by postMessage. */
export function restoreDirectiveSourceIds(
  directives: readonly DirectiveJson[],
  captured: readonly (string | null)[],
): void {
  directives.forEach((directive, index) => {
    const id = captured[index];
    if (id !== undefined && id !== null) sourceIds.set(directive, id);
  });
}

/** Serialize source locations, parallel to the input, across a worker clone. */
export function captureDirectiveSourceLocations(
  directives: readonly DirectiveJson[],
  excludeGenerated = false,
): Array<DirectiveSourceLocation | null> {
  return directives.map((directive) => {
    if (excludeGenerated && isGeneratedDirective(directive)) return null;
    const source = sourceLocations.get(directive);
    if (source === undefined) return null;
    if (source.postingLines === undefined || directive.type !== "transaction")
      return source;
    return {
      ...source,
      postingLines: directive.postings.map(
        (posting) => getPostingSourceLine(posting) ?? null,
      ),
    };
  });
}

/** Restore source locations on the fresh directive objects from postMessage. */
export function restoreDirectiveSourceLocations(
  directives: readonly DirectiveJson[],
  captured: readonly (DirectiveSourceLocation | null)[],
): void {
  directives.forEach((directive, index) => {
    const location = captured[index];
    if (location !== undefined && location !== null)
      setDirectiveSourceLocation(directive, location);
  });
}
