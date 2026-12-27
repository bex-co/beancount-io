import type {
  BeancountError,
  DirectiveJson,
  LedgerOptions,
} from "@rustledger/wasm";
import { pluginError, type PluginContext, type PluginFn } from "./types";
import { amortizeOver } from "./amortize-over";
import { newCopyBudget } from "./copy-budget";
import { forecast } from "./forecast";
import { linkDocuments } from "./link-documents";
import { tagDiscoveredDocuments } from "./tag-discovered-documents";
import { getDirectiveSourceId as sourceIdOf } from "./provenance";
export {
  bookedPlaceOf,
  captureDirectiveSourceIds,
  captureDirectiveSourceLocations,
  captureGeneratedDirectives,
  captureUnbookedDirectives,
  getDirectiveSourceId,
  getDirectiveSourceLocation,
  discoveredDocumentFile,
  inheritDirectiveSourceId,
  isDroppedDirective,
  isGeneratedDirective,
  isUnbookedDirective,
  locateDirective,
  markBookedPlaces,
  markDroppedDirective,
  markGeneratedDirective,
  markUnbookedDirective,
  restoreDirectiveSourceIds,
  restoreDirectiveSourceLocations,
  restoreGeneratedDirectives,
  restoreUnbookedDirectives,
  seedDirectiveSourceIds,
  stockKeptEntries,
  type DirectiveSourceLocation,
} from "./provenance";

export { pluginError };
export type { PluginContext, PluginFn };
export { collectLedgerPlugins } from "./collect-plugins";

/**
 * Registry of fava plugins reimplemented in the TypeScript post-parse layer,
 * keyed by their full `plugin "..."` name. Applied by {@link applyPlugins} after
 * the WASM parse (which reports each as one it cannot run).
 */
const PLUGIN_REGISTRY: Record<string, PluginFn> = {
  "fava.plugins.amortize_over": amortizeOver,
  "fava.plugins.forecast": forecast,
  "fava.plugins.link_documents": linkDocuments,
  "fava.plugins.tag_discovered_documents": tagDiscoveredDocuments,
};

/** The set of fava plugin names handled in TS (vs. merely stripped + warned). */
export const HANDLED_PLUGIN_NAMES: ReadonlySet<string> = new Set(
  Object.keys(PLUGIN_REGISTRY),
);

/** Small bounded Levenshtein distance for friendly plugin-name typo hints. */
function editDistance(left: string, right: string): number {
  let previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let leftIndex = 0; leftIndex < left.length; leftIndex += 1) {
    const current = [leftIndex + 1];
    for (let rightIndex = 0; rightIndex < right.length; rightIndex += 1) {
      current.push(
        Math.min(
          current[rightIndex] + 1,
          previous[rightIndex + 1] + 1,
          previous[rightIndex] +
            (left[leftIndex] === right[rightIndex] ? 0 : 1),
        ),
      );
    }
    previous = current;
  }
  return previous[right.length];
}

function closestHandledPlugin(name: string): string | undefined {
  if (name.length > 256) return undefined;
  const candidates = [...HANDLED_PLUGIN_NAMES]
    .map((candidate) => ({
      candidate,
      distance: editDistance(name, candidate),
    }))
    .sort((left, right) => left.distance - right.distance);
  return candidates[0]?.distance <= 2 ? candidates[0].candidate : undefined;
}

/**
 * Local "today" as `YYYY-MM-DD`, matching fava's `local_today()` and the
 * convention in `directive-filter.ts`. Used as the default `PluginContext.today`
 * for time-dependent plugins (amortize's future-filter and forecast's default
 * horizon) when a caller does not inject a fixed date.
 */
export function localTodayStr(): string {
  const now = new Date();
  const pad = (value: number): string => String(value).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/**
 * The most errors the plugin passes list for one ledger. Every pass reports
 * each entry it refuses, copies included, so the list would otherwise grow with
 * the passes too; the last error counts the rest.
 */
export const MAX_PLUGIN_ERRORS = 10_000;

/**
 * The most plugin passes one ledger runs. A ledger names each plugin once, or
 * a few times where one pass feeds the next; each pass reads and sorts the
 * whole stream, so a run of repeated `plugin` lines would cost without bound.
 * The passes past it are not run, and one error counts them.
 */
export const MAX_PLUGIN_PASSES = 20;

/**
 * Apply the registered TS plugins to the parsed directive stream, in the order
 * the plugins were declared (beancount runs plugins ordered, threading each
 * output into the next). Declared names not in the registry are skipped here
 * (native plugins already ran in the WASM; unsupported fava plugins are surfaced
 * as errors by the caller via {@link skippedPluginError}).
 *
 * Each plugin invocation is fault-isolated: plugins transform user-authored
 * ledger data, so a thrown exception must degrade to a `phase: "plugin"` ledger
 * error (code `TS_PLUGIN_FAILED`) — never crash the report pipeline. A failed
 * plugin leaves the directive stream exactly as it was before that plugin ran;
 * subsequent plugins still run over that stream.
 *
 * The passes share one {@link newCopyBudget}: a copy one pass generates can be
 * the source of the next one's, so a limit per pass would not bound the ledger.
 * At most {@link MAX_PLUGIN_PASSES} of them run.
 */
export function applyPlugins(
  declared: string[],
  directives: DirectiveJson[],
  options: LedgerOptions,
  ctx: PluginContext,
  registry: Record<string, PluginFn> = PLUGIN_REGISTRY,
): { directives: DirectiveJson[]; errors: BeancountError[] } {
  let current = directives;
  const errors: BeancountError[] = [];
  let unlisted = 0;
  let passes = 0;
  const report = (found: BeancountError[]): void => {
    const listed = found.slice(0, MAX_PLUGIN_ERRORS - errors.length);
    errors.push(...listed);
    unlisted += found.length - listed.length;
  };
  const ledgerCtx: PluginContext = { ...ctx, copyBudget: newCopyBudget() };
  declared.forEach((name) => {
    const fn = Object.hasOwn(registry, name) ? registry[name] : undefined;
    if (fn === undefined) return;
    passes += 1;
    if (passes > MAX_PLUGIN_PASSES) return;
    try {
      const result = fn(current, options, ledgerCtx);
      current = sortPluginOutput(current, result.directives);
      report(result.errors);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      report([
        pluginError(
          `Plugin "${name}" failed and was skipped; its effects were not applied. (${message})`,
          { code: "TS_PLUGIN_FAILED" },
        ),
      ]);
    }
  });
  if (passes > MAX_PLUGIN_PASSES) {
    errors.push(
      pluginError(
        `Plugin passes not run: ${passes - MAX_PLUGIN_PASSES}. A ledger runs at most ${MAX_PLUGIN_PASSES} plugin passes.`,
        { code: "TS_PLUGIN_PASSES_LIMIT" },
      ),
    );
  }
  if (unlisted > 0) {
    errors.push(
      pluginError(`Plugin errors not listed: ${unlisted}.`, {
        code: "TS_PLUGIN_ERRORS_UNLISTED",
      }),
    );
  }
  return { directives: current, errors };
}

const DIRECTIVE_SORT_ORDER: Partial<Record<DirectiveJson["type"], number>> = {
  open: -2,
  balance: -1,
  document: 1,
  close: 2,
};

/**
 * Beancount sorts the complete stream by `data.entry_sortkey` after every
 * plugin. Preserve the raw stream's source order as the `lineno` equivalent;
 * plugin clones inherit the same source ID through the provenance sidecar.
 */
function sortPluginOutput(
  input: DirectiveJson[],
  output: DirectiveJson[],
): DirectiveJson[] {
  const sourceOrder = new Map<string, number>();
  input.forEach((directive, index) => {
    const sourceId = sourceIdOf(directive);
    if (sourceId !== undefined && !sourceOrder.has(sourceId)) {
      sourceOrder.set(sourceId, index);
    }
  });

  return output
    .map((directive, outputOrder) => ({
      directive,
      outputOrder,
      sourceOrder: sourceOrder.get(sourceIdOf(directive) ?? "") ?? outputOrder,
    }))
    .sort((left, right) => {
      const dateOrder = left.directive.date.localeCompare(right.directive.date);
      if (dateOrder !== 0) return dateOrder;
      const typeOrder =
        (DIRECTIVE_SORT_ORDER[left.directive.type] ?? 0) -
        (DIRECTIVE_SORT_ORDER[right.directive.type] ?? 0);
      if (typeOrder !== 0) return typeOrder;
      const sourceOrderDifference = left.sourceOrder - right.sourceOrder;
      return sourceOrderDifference !== 0
        ? sourceOrderDifference
        : left.outputOrder - right.outputOrder;
    })
    .map((item) => item.directive);
}

/**
 * The error (code `TS_PLUGIN_SKIPPED`) for a stripped fava plugin that has no
 * TS reimplementation, on its `plugin` line, shown instead of the raw engine
 * `E8005`. Stock cannot import the module, so `bean-check` refuses the ledger,
 * as it does an unknown `beancount.plugins.*` name.
 */
export function skippedPluginError(
  name: string,
  line: number,
  entryPoint: string,
): BeancountError {
  const suggestion = closestHandledPlugin(name);
  return pluginError(
    `Plugin "${name}" is not supported by the in-process engine and was skipped; its effects were not applied.`,
    {
      code: "TS_PLUGIN_SKIPPED",
      file: entryPoint,
      line,
      hint:
        suggestion === undefined
          ? "Reimplement this plugin in the TypeScript engine, or remove it from the ledger."
          : `Did you mean "${suggestion}"? Correct the declaration or remove the unsupported plugin.`,
    },
  );
}
