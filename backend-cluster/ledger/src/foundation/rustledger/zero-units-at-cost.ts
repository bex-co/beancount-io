import BigNumber from "bignumber.js";
import type { BeancountError, DirectiveJson, FileMap } from "@rustledger/wasm";
import { bodyLines, entryLocator, indexBlocks } from "./block-index";
import { bookErrorEntryKey, transactionEntryKey } from "./book-errors";
import { bookedNumber } from "./decimal-context";
import { SOURCE_DATE } from "./source-date";
import { withStockLines } from "./stock-lines";

type Posting = Extract<
  DirectiveJson,
  { type: "transaction" }
>["postings"][number];

/**
 * A posting line held at cost, after its flag if it has one: its account, what
 * it writes before the `{`, and the cost spec up to its `}`.
 */
const COSTED_POSTING =
  /^\s+(?:[*!&#?%]\s*|[PSTCURM]\s+)?(\S+)\s+([^;{]*)\{([^}]*)/u;
const STRING = withStockLines(/"(?:[^"\\]|\\.)*"/gu);
/** Units written as one plain number and a commodity: `0`, `-0.00`, `1,000`. */
const PLAIN_UNITS = /^[-+]?(\d[\d,]*(?:\.\d*)?)\s+(\S+)$/u;
const DATE = new RegExp(SOURCE_DATE, "gu");
/**
 * A number in a cost spec once its dates are out: `5 USD`, `# 5 USD`,
 * `{5 USD}` (a total), `(1+4) USD`.
 */
const COST_NUMBER = /(?:^|[\s,#({+*/-])\.?\d/u;

/**
 * Whether booked `posting` holds zero units at a cost with a number. A posting
 * whose units the engine could not fill has an empty number (`QAR {10 # 5
 * USD}` beside a cash leg it cannot balance); it holds no zero, and reading it
 * must not throw, or the whole ledger fails to load (w31-routine/218).
 */
const zeroAtCost = (posting: Posting): boolean =>
  posting.cost?.number !== undefined &&
  posting.units !== undefined &&
  bookedNumber(posting.units.number)?.isZero() === true;

/**
 * Whether `line` may write booked `posting`: a posting to its account held at
 * a cost with a number, with zero units of its commodity. Units written as an
 * expression (`(1-1) VTI`) are not evaluated, so such a line may be it.
 */
function mayWrite(line: string, posting: Posting): boolean {
  const found = COSTED_POSTING.exec(line.replace(STRING, '""'));
  if (found === null || found[1] !== posting.account) return false;
  if (!COST_NUMBER.test(found[3]!.replace(DATE, " "))) return false;
  const plain = PLAIN_UNITS.exec(found[2]!.trim());
  return (
    plain === null ||
    (plain[2] === posting.units?.currency &&
      new BigNumber(plain[1]!.replace(/,/gu, "")).isZero())
  );
}

/**
 * Stock Beancount refuses a posting held at cost whose units are zero. After
 * booking it checks every posting with a cost: `Amount is zero: "0 VTI"`, on
 * the posting's line (`booking_full.py`). rustledger 0.24.0 raises the sibling
 * rule, `E4005` "Cost is negative", but not this one, and books the posting as
 * an empty lot, so a ledger bean-check refuses read as clean on every surface
 * (w31-routine/140). Stock keeps the entry and its posting, so this reports the error
 * and books nothing differently.
 *
 * The booked stream tells the cases apart: `0 VTI {5 USD}` books with a cost
 * number and is the error, while `0 VTI {}`, a date or a label alone book with
 * none, and stock accepts them. Stock books before plugins run, so
 * `directives` is the stream before them.
 *
 * Each error is placed on the posting's line: in the first unclaimed dated
 * block that day, in include order, holding a line that may write it. A
 * posting not found there takes its block's first line, and one whose block is
 * not found has no place. Since 0.25 the engine raises it in its own words
 * (E4006, "… held at a cost in posting to …"), which give way to stock's in
 * `engine-compat.ts` (w6/m14); the live check in `scripts/verify-rustledger.ts`
 * shows when the engine says what stock says.
 */
export function zeroUnitsAtCostErrors(
  directives: readonly DirectiveJson[],
  files: FileMap,
  entryPoint: string,
): BeancountError[] {
  return postingErrors(directives, files, entryPoint, {
    pick: zeroAtCost,
    writes: mayWrite,
    error: (posting) => ({
      message: `Amount is zero: "${posting.units!.number} ${posting.units!.currency}"`,
      code: "ZERO_UNITS_AT_COST",
    }),
  });
}

/** Stock's error for units left out at a cost with no per-unit number. */
const TOTAL_ONLY = "Cannot infer per-unit cost only from total";

/**
 * The engine's refusal of a posting whose units it cannot fill, the account
 * captured: "interpolation failed: cannot interpolate the units number for
 * the Assets:Broker posting: a total cost `{{...}}` contributes the same
 * weight whatever the units are, …".
 */
const UNITS_NOT_FILLED =
  /^interpolation failed: cannot interpolate the units number for the (\S+) posting: /u;

/**
 * Whether the engine left booked `posting`'s units empty at a cost whose
 * per-unit number is zero: a total `{{55 USD}}`, `{0 # 500 USD}` or `{0 USD}`.
 */
function unfilledAtTotalOnly(posting: Posting): boolean {
  const number = posting.cost?.number;
  if (posting.units?.number !== "" || number === undefined) return false;
  switch (number.kind) {
    case "total":
      return true;
    case "compound":
      return bookedNumber(number.per_unit)?.isZero() === true;
    case "per_unit":
      return bookedNumber(number.value)?.isZero() === true;
    default:
      return false;
  }
}

/** A posting line to `posting`'s account, at a cost, that writes only its currency before the `{`. */
function mayLeaveOut(line: string, posting: Posting): boolean {
  const found = COSTED_POSTING.exec(line.replace(STRING, '""'));
  return (
    found !== null &&
    found[1] === posting.account &&
    found[2]!.trim() === posting.units?.currency
  );
}

/**
 * Stock cannot fill the units a posting leaves out at a cost whose per-unit
 * number is zero (`Assets:Broker  QAR {{55 USD}}`, `QAR {0 # 500 USD}`,
 * `QAR {0 USD}`): `interpolate_group` reports "Cannot infer per-unit cost only
 * from total" on the posting's line and books none of its group. The engine
 * refuses it too, with its own words on the transaction's line, and leaves
 * the units empty (w31-routine/218). This reports stock's error in their place, found
 * from the booked stream, so a plugin's revalidation that drops the engine's
 * error does not drop it; `replaces` tells the engine's error for the same
 * posting. The transaction stays not booked (`unbookedTransactions`). Stock
 * then fails in validation on the posting it kept; nothing here does.
 */
export function totalOnlyCostErrors(
  directives: readonly DirectiveJson[],
  files: FileMap,
  entryPoint: string,
): {
  errors: BeancountError[];
  replaces: (error: BeancountError) => boolean;
} {
  const refused = new Set<string>();
  const errors = postingErrors(directives, files, entryPoint, {
    pick: unfilledAtTotalOnly,
    writes: mayLeaveOut,
    error: (posting, directive) => {
      refused.add(`${transactionEntryKey(directive)}\u0000${posting.account}`);
      return { message: TOTAL_ONLY, code: "BOOK" };
    },
  });
  return {
    errors,
    replaces: (error) => {
      if (refused.size === 0) return false;
      const key = bookErrorEntryKey(error);
      const account = UNITS_NOT_FILLED.exec(error.message.trim())?.[1];
      return (
        key !== undefined &&
        account !== undefined &&
        refused.has(`${key}\u0000${account}`)
      );
    },
  };
}

type Transaction = Extract<DirectiveJson, { type: "transaction" }>;

/**
 * An error for each posting of `directives` that `pick` names, placed on its
 * line: in the first unclaimed dated block that day, in include order,
 * holding a line that `writes` it. A posting not found there takes its
 * block's first line, and one whose block is not found has no place.
 */
function postingErrors(
  directives: readonly DirectiveJson[],
  files: FileMap,
  entryPoint: string,
  rule: {
    pick: (posting: Posting) => boolean;
    writes: (line: string, posting: Posting) => boolean;
    error: (
      posting: Posting,
      directive: Transaction,
    ) => Pick<BeancountError, "message" | "code">;
  },
): BeancountError[] {
  let locate: ReturnType<typeof entryLocator> | undefined;
  let index: ReturnType<typeof indexBlocks> | undefined;
  const errors: BeancountError[] = [];
  for (const directive of directives) {
    if (directive.type !== "transaction") continue;
    const picked = directive.postings.filter(rule.pick);
    if (picked.length === 0) continue;
    locate ??= entryLocator(files, entryPoint);
    index ??= indexBlocks(files);
    const at = locate(directive.date, (line) => rule.writes(line, picked[0]!));
    const block = at === null ? undefined : index.at(at.file, at.line);
    const lines = block === undefined ? [] : bodyLines(block);
    for (const posting of picked) {
      const found = lines.findIndex(({ text }) => rule.writes(text, posting));
      const line = found === -1 ? at?.line : lines.splice(found, 1)[0]!.line;
      errors.push({
        ...rule.error(posting, directive),
        phase: "validate",
        hint: null,
        file: at?.file ?? null,
        line: line ?? null,
        column: at ? 1 : null,
        end_line: null,
        end_column: null,
        severity: "error",
      });
    }
  }
  return errors;
}
