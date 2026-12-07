import type { DirectiveJson, FileMap } from "@rustledger/wasm";
import { buildEntryIdMap } from "./entry-hash";
import { splitIntoBlocks } from "./source-slice";
import { withStockLines } from "./stock-lines";

/** A block that is a `pushmeta`/`popmeta` statement. */
const META_STACK_RE = /^(?:pushmeta|popmeta)[^\S\r\n]/u;
/** Any line that may start one, to skip files without a stack. */
const META_STACK_LINE_RE = withStockLines(/^(?:pushmeta|popmeta)[^\S\r\n]/mu);
/** A line that may start a `pushmeta`. */
const PUSHMETA_LINE_RE = withStockLines(/^pushmeta[^\S\r\n]/mu);
/** A pushed key; the lexer's key has two characters at least (w23-routine/237). */
const PUSHED_KEY_RE = withStockLines(
  /^pushmeta[^\S\r\n]+([a-z][A-Za-z0-9_-]+):/gmu,
);

/** Every key a `pushmeta` in `files` pushes. */
function pushedKeys(files: FileMap): Set<string> {
  const keys = new Set<string>();
  for (const source of Object.values(files)) {
    for (const [, key] of source.matchAll(PUSHED_KEY_RE)) keys.add(key);
  }
  return keys;
}

/** Whether any of `files` may hold a `pushmeta` statement. */
export function sourcePushesMeta(files: FileMap): boolean {
  return Object.values(files).some((source) => PUSHMETA_LINE_RE.test(source));
}

/**
 * Whether the engine gave a directive other than a transaction a key that a
 * `pushmeta` in `files` pushes (w31-routine/370). Beancount's grammar gives the
 * stack's metadata to transactions alone; rustledger 0.24 gives it to every
 * directive in the scope. Loose: a directive that writes such a key itself,
 * or one outside every scope, counts too, which only costs the second parse.
 */
export function mayHoldPushedMetaPastTransactions(
  directives: readonly DirectiveJson[],
  files: FileMap,
): boolean {
  const keys = pushedKeys(files);
  if (keys.size === 0) return false;
  return directives.some(
    (directive) =>
      directive.type !== "transaction" &&
      directive.meta !== undefined &&
      Object.keys(directive.meta).some((key) => keys.has(key)),
  );
}

/**
 * Whether a file pushes a key that one of its indented lines also writes, so
 * an entry may set a key its open `pushmeta` holds. Cheap and loose: a
 * posting's key or a key outside the scope is a false positive, which only
 * costs the second parse.
 */
export function sourceMayShadowPushedMeta(files: FileMap): boolean {
  return Object.values(files).some((source) => {
    const keys = [...source.matchAll(PUSHED_KEY_RE)].map(([, key]) => key);
    if (keys.length === 0) return false;
    return withStockLines(
      new RegExp(`^[ \\t]+(?:${keys.join("|")}):`, "mu"),
    ).test(source);
  });
}

/** `files` with every `pushmeta`/`popmeta` statement blanked, line for line. */
export function withoutMetaStacks(files: FileMap): FileMap {
  return Object.fromEntries(
    Object.entries(files).map(([file, source]) => {
      if (!META_STACK_LINE_RE.test(source)) return [file, source];
      const lines = source.split("\n");
      for (const block of splitIntoBlocks(source)) {
        if (!META_STACK_RE.test(block.text)) continue;
        for (let line = block.startLine; line < block.endLine; line += 1) {
          lines[line] = "";
        }
      }
      return [file, lines.join("\n")];
    }),
  );
}

/**
 * Read each entry's `pushmeta` as Beancount does, from a parse of the same
 * files without their `pushmeta` statements ({@link withoutMetaStacks}):
 *
 * - A transaction keeps its pushed keys and takes back the value of every key
 *   it writes itself. Beancount sets an entry's pushed keys first and its own
 *   on top, so inside `pushmeta k: "pushed"` an entry that writes `k: "own"`
 *   keeps `"own"`. rustledger 0.24 applies the stack last, so the pushed value
 *   won on every read and BQL `entry_meta` (w31-routine/028). Upstream fixed that in
 *   593b7d46 (#2853), which no release holds yet.
 * - Any other directive keeps only the metadata it writes (w31-routine/370). Beancount's
 *   grammar adds the stack's metadata when it builds a transaction and nowhere
 *   else, so a `note`, `event`, `price`, `balance`, `open` or other directive
 *   in the scope has none of it; rustledger 0.24 gives it to all of them. A
 *   pad's padding then copies its pad's metadata as stock's does (w31-routine/350).
 *
 * Every value comes from the engine; the two parses differ only in metadata,
 * which the entry hash excludes, so the same entry ID names one entry in both.
 * Updated in place: the directives are this parse's own, not yet shared.
 * Returns whether a directive other than a transaction lost a pushed key.
 */
export function readPushedMetaAsStock(
  directives: DirectiveJson[],
  unpushed: DirectiveJson[],
): boolean {
  const written = new Map<string, DirectiveJson["meta"]>();
  for (const [directive, id] of buildEntryIdMap(unpushed)) {
    written.set(id, directive.meta);
  }
  let dropped = false;
  for (const [directive, id] of buildEntryIdMap(directives)) {
    if (!written.has(id)) continue;
    const own = written.get(id) ?? {};
    if (directive.type === "transaction") {
      if (Object.keys(own).length === 0) continue;
      // A key keeps its place; only a value the push replaced changes.
      if (directive.meta === undefined) directive.meta = { ...own };
      else Object.assign(directive.meta, own);
      continue;
    }
    const meta = directive.meta;
    if (meta === undefined) continue;
    for (const key of Object.keys(meta)) {
      if (Object.hasOwn(own, key)) {
        meta[key] = own[key];
      } else {
        delete meta[key];
        dropped = true;
      }
    }
    // Empty metadata is an absent field on the engine's wire.
    if (Object.keys(meta).length === 0) delete directive.meta;
  }
  return dropped;
}
