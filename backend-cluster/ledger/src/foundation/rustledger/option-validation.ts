import type { BeancountError } from "@rustledger/wasm";
import { scanDirectives } from "./plugins/collect-plugins";
import { isValidLeafAccount } from "./stock-account-names";

/**
 * Reconcile the engine's option-value checks with Beancount's.
 *
 * Beancount's own defaults trip two of rustledger's checks, which gave a ledger
 * copied from the Beancount docs or the bean-example a permanent bell badge and
 * red error rows for options `bean-check` accepts (w21/308):
 *
 * - `[E7002] Invalid leaf account name: 'Opening-Balances'` for
 *   `option "account_previous_balances"` (and `account_rounding`,
 *   `account_current_earnings`, …). Beancount joins the value under the Equity
 *   root and checks it with `is_valid_leaf`: each part an uppercase letter or a
 *   digit first, then letters, digits and hyphens. The engine rejects the
 *   hyphen and a leading digit. The error is dropped only when the quoted leaf
 *   IS valid there; a genuinely bad one (`rounding`, `my rounding`) stays, and
 *   so does a caseless or titlecase start (`收益`, `ǅx`), which the engine
 *   reports and stock refuses too (w31-routine/251). The parse puts stock's own
 *   `Error for option …` in its place (`stock-account-names.ts`), which also
 *   covers a later part the engine does not check (`Earnings:本期`).
 * - `[E7007] Option 'account_rounding' is accepted for compatibility but has no
 *   effect`: a compatibility notice, not an error. It is kept, as a warning.
 *
 * Two more spellings `bean-check` loads without a word read red under
 * rustledger 0.24 (w31-routine/139): a scalar option set twice, an error, and a
 * `render_commas` or `infer_tolerance_from_cost` value other than `TRUE`,
 * `FALSE`, `1` or `0`. Since 0.25 the engine warns of the first itself and
 * reads the second as stock does (w6/m14). It also warns, with its code and
 * line (`E7011`), of a boolean option value it reads as false, such as
 * `render_commas "maybe"` or `" TRUE"`; stock reads each as false too, without
 * a word, so that warning is dropped (w6/m14). A bad booking method never reaches
 * the engine: `parseableFiles` hands it the method stock applies, and the
 * parse reports stock's error (w31-routine/246).
 *
 * None of these errors carries a source line (their `code` is null; the code
 * is a tag in the message), so they are told apart by that tag, as the
 * document checks are.
 */

const INVALID_LEAF = /^\[E7002\] Invalid leaf account name: '([^']*)'/u;
const NO_EFFECT = "[E7007] Option '";
const READS_AS_FALSE =
  /^Value "[\s\S]*" for option "[^"]*" is not a boolean beancount recognizes/u;

export function reconcileOptionErrors(
  errors: readonly BeancountError[],
): BeancountError[] {
  return errors.flatMap((error): BeancountError[] => {
    const leaf = INVALID_LEAF.exec(error.message)?.[1];
    if (leaf !== undefined && isValidLeafAccount(leaf)) return [];
    if (error.code === "E7011" && READS_AS_FALSE.test(error.message)) return [];
    if (error.message.startsWith(NO_EFFECT)) {
      return [{ ...error, severity: "warning" }];
    }
    return [error];
  });
}

/** An engine option error: its `[E70xx]` tag leads the message and `code` is null. */
const OPTION_ERROR = /^\[(E70\d\d)\] ([\s\S]*)$/u;

/**
 * The options the engine renamed, by new name: its E7004 "Renamed to 'X'."
 * quotes only the new name, so the old ones are what a line declares. The
 * engine (rustledger 0.24.0) renames exactly this one.
 */
const RENAMED_OPTIONS: Readonly<Record<string, readonly string[]>> = {
  tolerance_multiplier: ["inferred_tolerance_multiplier"],
};

/**
 * Put option errors on the `option` line they are about, with their code.
 *
 * The engine reports `[E7001] Invalid option "bogus_option"` with no file, line
 * or code (the code is a tag in the message), so the row could not be opened in
 * the editor and no banner listed it, where Beancount names the option's file
 * and line. The option is found from the names and values the message quotes: a
 * line naming it and carrying the quoted value wins, then one naming it, then one
 * whose value was quoted (a bad account leaf names no option); among equals the
 * last line, which is the one that wins (and the one a duplicate is reported
 * on). An error that matches no line is left as it was. The `[E7006]` document
 * root error has its own reconciliation and is not touched (w21/309).
 */
export function locateOptionErrors(
  errors: readonly BeancountError[],
  files: Readonly<Record<string, string>>,
  entryPoint: string,
): BeancountError[] {
  const content = files[entryPoint];
  if (content === undefined) return [...errors];
  let options: ReturnType<typeof scanDirectives>["options"] | undefined;
  return errors.map((error) => {
    if (error.file || error.code) return error;
    const tagged = OPTION_ERROR.exec(error.message);
    if (!tagged || tagged[1] === "E7006") return error;
    options ??= scanDirectives(content).options;
    const quoted = new Set(
      [...tagged[2].matchAll(/"([^"]*)"|'([^']*)'/gu)].map(
        (match) => match[1] ?? match[2],
      ),
    );
    // A renamed option's error quotes only the new name; the line declares
    // an old one (w1/209).
    for (const name of [...quoted]) {
      for (const old of RENAMED_OPTIONS[name] ?? []) quoted.add(old);
    }
    let best: { line: number; score: number } | null = null;
    for (const option of options) {
      const score =
        (quoted.has(option.name) ? 2 : 0) + (quoted.has(option.value) ? 1 : 0);
      if (score > 0 && (best === null || score >= best.score)) {
        best = { line: option.line, score };
      }
    }
    // Unplaced, the error still carries its code rather than a tag in the
    // message (w1/209).
    if (best === null) return { ...error, code: tagged[1], message: tagged[2] };
    return {
      ...error,
      code: tagged[1],
      message: tagged[2],
      file: entryPoint,
      line: best.line,
      column: error.column ?? 1,
    };
  });
}

/**
 * Whether the entry point sets `option "plugin_processing_mode" "raw"` (the
 * last declaration wins, as in Beancount). Raw mode runs only the declared
 * plugins, so Beancount's own documents, pad and balance steps run only when
 * the ledger names their `beancount.ops` modules. The engine accepts the
 * option and ignores it (w21/656), so the parse undoes the steps that do not
 * run itself (`ops-plugins.ts`, w31-routine/371).
 */
export function isRawPluginProcessing(
  files: Readonly<Record<string, string>>,
  entryPoint: string,
): boolean {
  const content = files[entryPoint];
  if (content === undefined || !content.includes("option")) {
    return false;
  }
  const mode = scanDirectives(content)
    .options.filter((option) => option.name === "plugin_processing_mode")
    .at(-1);
  return mode?.value === "raw";
}
