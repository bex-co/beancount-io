import type { BeancountError } from "@rustledger/wasm";
import { isRawPluginProcessing } from "./option-validation";
import { collectLedgerPluginDeclarations } from "./plugins/collect-plugins";

const DOCUMENTS = "beancount.ops.documents";
const PAD = "beancount.ops.pad";
const BALANCE = "beancount.ops.balance";

/**
 * Beancount's own steps, which its loader runs around a ledger's plugins
 * (`loader.py` `PLUGINS_PRE`, `PLUGINS_POST`): `beancount.ops.documents`
 * before them, `beancount.ops.pad` and `beancount.ops.balance` after, each
 * by the functions its `__plugins__` lists. A ledger can name them as plugins
 * too, and under `option "plugin_processing_mode" "raw"`, which runs only the
 * plugins a ledger declares, that is how it turns one back on (w31-routine/371).
 */
export const OPS_PLUGIN_FUNCTIONS: ReadonlyMap<string, readonly string[]> =
  new Map([
    [DOCUMENTS, ["process_documents", "verify_document_files_exist"]],
    [PAD, ["pad"]],
    [BALANCE, ["check"]],
  ]);

/** Which of Beancount's own steps run on a ledger. */
export interface OpsSteps {
  /** `option "documents"` discovery, its missing root, and the missing-file check. */
  documents: boolean;
  /** The padding, and the pad errors (E2003, E2004). */
  pad: boolean;
  /** The balance verdicts (E2001, E2002). */
  balance: boolean;
  /** Whether balances are checked before any padding is inserted. */
  unpaddedBalances: boolean;
}

const EVERY_STEP: OpsSteps = {
  documents: true,
  pad: true,
  balance: true,
  unpaddedBalances: false,
};

/**
 * The steps Beancount runs on the ledger: every one by default; under raw
 * mode, those the entry point declares, in the order it declares them. So
 * `beancount.ops.balance` written above `beancount.ops.pad`, or without it,
 * checks each balance with no padding. A declaration with a config runs
 * nothing: stock calls the step's functions with an argument they do not
 * take (see `stripUnavailablePlugins`).
 *
 * In default mode a declared step runs a second time in stock, at its line:
 * a pad again reports `Unused Pad entry`, a balance its failure twice. The
 * parse runs each step once.
 */
export function opsSteps(
  files: Readonly<Record<string, string>>,
  entryPoint: string,
): OpsSteps {
  if (!isRawPluginProcessing(files, entryPoint)) return EVERY_STEP;
  const runs = collectLedgerPluginDeclarations(files[entryPoint])
    .filter((plugin) => plugin.config === null)
    .map((plugin) => plugin.name);
  const pad = runs.indexOf(PAD);
  const balance = runs.indexOf(BALANCE);
  return {
    documents: runs.includes(DOCUMENTS),
    pad: pad !== -1,
    balance: balance !== -1,
    unpaddedBalances: balance !== -1 && (pad === -1 || balance < pad),
  };
}

const PAD_CODES = new Set(["E2003", "E2004"]);
const BALANCE_CODES = new Set(["E2001", "E2002"]);

/**
 * `errors` without the engine's errors from a step that does not run: an
 * unused pad (E2003) and two pads before one balance (E2004) from the pad
 * step, a failed balance (E2001) and one past its explicit tolerance (E2002)
 * from the balance step. Unknown accounts and duplicate balances are
 * validation, which raw mode still runs.
 */
export function withoutSkippedSteps(
  errors: readonly BeancountError[],
  steps: OpsSteps,
): BeancountError[] {
  const skipped = new Set([
    ...(steps.pad ? [] : PAD_CODES),
    ...(steps.balance ? [] : BALANCE_CODES),
  ]);
  return errors.filter((error) => !skipped.has(error.code ?? ""));
}

/**
 * `errors` with the balance verdicts of `unpadded`, the errors of the ledger
 * checked without its pads, in place of their own.
 */
export function withUnpaddedBalanceVerdicts(
  errors: readonly BeancountError[],
  unpadded: readonly BeancountError[],
): BeancountError[] {
  const verdict = (error: BeancountError) =>
    BALANCE_CODES.has(error.code ?? "");
  return [
    ...errors.filter((error) => !verdict(error)),
    ...unpadded.filter(verdict),
  ];
}
