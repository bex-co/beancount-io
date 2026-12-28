import type {
  BeancountError,
  DirectiveJson,
  LedgerOptions,
  Severity,
} from "@rustledger/wasm";
import type { WrittenMeta } from "../source-meta-quoting";
import type { CopyBudget } from "./copy-budget";

/** Injected request context for time-dependent and source-reading plugins. */
export interface PluginContext {
  /** Local "today" as an ISO `YYYY-MM-DD` string. */
  today: string;
  /**
   * How the source writes a metadata value, where the wire leaves out its
   * type (`link_documents`, w31-routine/345). Without it, every text value is read
   * as a string.
   */
  writtenMeta?: WrittenMeta;
  /**
   * The generated copies left to the whole ledger, which every pass of
   * `applyPlugins` draws from. Without it, a pass has a full budget of its own.
   */
  copyBudget?: CopyBudget;
}

/** A plugin transform's output: the (possibly rewritten) stream plus any errors. */
export interface PluginResult {
  directives: DirectiveJson[];
  errors: BeancountError[];
}

/**
 * A TypeScript reimplementation of a beancount/fava plugin — a pure transform
 * over the parsed `DirectiveJson[]` stream (the same post-parse pattern as
 * `collectDocuments`, `clampDirectives`, etc.). Runs AFTER the WASM parse; the
 * plugin's `plugin "..."` directive has already been stripped from the source so
 * the WASM does not emit `E8005`.
 */
export type PluginFn = (
  directives: DirectiveJson[],
  options: LedgerOptions,
  ctx: PluginContext,
) => PluginResult;

/** Build a `phase: "plugin"` {@link BeancountError}, optionally anchored to a line. */
export function pluginError(
  message: string,
  opts: {
    code?: string;
    severity?: Severity;
    file?: string | null;
    line?: number | null;
    hint?: string | null;
  } = {},
): BeancountError {
  return {
    message,
    code: opts.code ?? null,
    phase: "plugin",
    hint: opts.hint ?? null,
    file: opts.file ?? null,
    line: opts.line ?? null,
    column: null,
    end_line: null,
    end_column: null,
    severity: opts.severity ?? "error",
  };
}
