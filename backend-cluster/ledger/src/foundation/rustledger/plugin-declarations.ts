import type { BeancountError, FileMap } from "@rustledger/wasm";
import { HANDLED_PLUGIN_NAMES } from "./plugins";
import { scanDirectives } from "./plugins/collect-plugins";
import { pluginError } from "./plugins/types";
import { loadedFiles } from "./source-slice";
import { withStockLines } from "./stock-lines";

/**
 * The most `plugin` declarations one ledger runs, counted across the files it
 * loads, in the order it loads them. Each one is a pass over the whole stream:
 * the engine runs one for every `beancount.plugins.*` line of every file, and
 * a ledger declares a plugin once, or a few times where one pass feeds the
 * next. Without a limit, the passes a load runs grow with its lines.
 */
export const MAX_PLUGIN_DECLARATIONS = 64;

/**
 * Of those, the most that name a Fava plugin this service runs, from the
 * entry point, where it reads them. Each such pass reads and sorts the stream
 * in TypeScript, several times what one of the engine's costs.
 */
export const MAX_PLUGIN_PASSES = 20;

interface Capped {
  files: FileMap;
  /** One error counting the declarations not run, on the first of them. */
  error: BeancountError | undefined;
}

/** Each map's capped files, by entry point: a query's parse caps it again. */
const capped = new WeakMap<FileMap, Map<string, Capped>>();

/** A line that opens with the keyword. */
const KEYWORD_LINE = withStockLines(/^\uFEFF?[ \t]*plugin/gmu);

/**
 * At most how many `plugin` declarations `source` holds: the lines that open
 * with the keyword. One in a string or a comment is counted too, which only
 * sends a ledger to the full read.
 */
const keywordLines = (source: string) =>
  source.match(KEYWORD_LINE)?.length ?? 0;

/**
 * `source` with each of `lines` (1-based, inclusive ranges) emptied to its
 * line break, so every other line keeps its number.
 */
function blankLines(
  source: string,
  lines: readonly { line: number; endLine: number }[],
): string {
  const rows = source.split("\n");
  for (const { line, endLine } of lines) {
    for (let at = line - 1; at < endLine; at += 1) {
      const row = rows[at]!;
      rows[at] =
        (at === 0 && row.startsWith("\uFEFF") ? "\uFEFF" : "") +
        (row.endsWith("\r") ? "\r" : "");
    }
  }
  return rows.join("\n");
}

/**
 * `files` as the engine and the Fava plugins may read them: the first
 * {@link MAX_PLUGIN_DECLARATIONS} `plugin` declarations of the files the entry
 * point loads, in load order, with at most {@link MAX_PLUGIN_PASSES} of the
 * entry point's that name a Fava plugin run here. Each one past them is
 * emptied in place, its lines kept, so every error stays on its line, and one
 * error on the first of them counts them. Declarations are read as Beancount's
 * lexer reads them (`scanDirectives`): `plugin` in a string or a comment is
 * none. A ledger under both limits is returned as it is.
 *
 * Every task that hands a ledger's files to the engine caps them first: what
 * it derives from them, a rewrite or a stream written out, holds no more.
 */
export function withPluginDeclarationsCapped(
  files: FileMap,
  entryPoint: string,
): Capped {
  const byEntryPoint = capped.get(files) ?? new Map<string, Capped>();
  capped.set(files, byEntryPoint);
  let result = byEntryPoint.get(entryPoint);
  if (result === undefined) {
    result = capPluginDeclarations(files, entryPoint);
    byEntryPoint.set(entryPoint, result);
  }
  return result;
}

function capPluginDeclarations(files: FileMap, entryPoint: string): Capped {
  const unchanged = { files, error: undefined };
  const declared = Object.values(files).reduce(
    (count, source) => count + keywordLines(source),
    0,
  );
  if (
    declared <= MAX_PLUGIN_DECLARATIONS &&
    keywordLines(files[entryPoint] ?? "") <= MAX_PLUGIN_PASSES
  ) {
    return unchanged;
  }
  let kept = 0;
  let favaKept = 0;
  const dropped: {
    file: string;
    lines: { line: number; endLine: number }[];
  }[] = [];
  for (const file of loadedFiles(files, entryPoint)) {
    if (!files[file]!.includes("plugin")) continue;
    const lines = [];
    for (const plugin of scanDirectives(files[file]!).plugins) {
      const fava = file === entryPoint && HANDLED_PLUGIN_NAMES.has(plugin.name);
      if (
        kept >= MAX_PLUGIN_DECLARATIONS ||
        (fava && favaKept >= MAX_PLUGIN_PASSES)
      ) {
        lines.push(plugin);
      } else {
        kept += 1;
        if (fava) favaKept += 1;
      }
    }
    if (lines.length > 0) dropped.push({ file, lines });
  }
  const first = dropped[0];
  if (first === undefined) return unchanged;
  const next = { ...files };
  for (const { file, lines } of dropped) {
    next[file] = blankLines(files[file]!, lines);
  }
  const ignored = dropped.reduce((count, { lines }) => count + lines.length, 0);
  return {
    files: next,
    error: pluginError(
      `Plugin declarations not run: ${ignored}. A ledger runs at most ${MAX_PLUGIN_DECLARATIONS} plugin declarations across its files, at most ${MAX_PLUGIN_PASSES} of them Fava plugins.`,
      {
        code: "TS_PLUGIN_PASSES_LIMIT",
        file: first.file,
        line: first.lines[0]!.line,
      },
    ),
  };
}
