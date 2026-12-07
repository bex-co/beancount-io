// Extracted verbatim from the donor branch's ledger-entry-service
// (rustledger-port:backend-cluster/backend-v2/src/features/ledger/service/ledger-entry-service.ts)
// so the engine's entry-build module has no service-layer dependency. The
// adapted entry service must import LedgerEntryInput from here.

type AmountInput = { number: string; currency: string };

/**
 * Lot basis `{number currency [, date] [, "label"]}`. Date and label stay
 * optional the way beancount parses them — `{100 USD}` is a dateless cost,
 * never defaulted (a defaulted date would change booking meaning).
 */
type CostInput = AmountInput & { date?: string; label?: string };

type PostingInput = {
  /**
   * Omitted on at most one posting per transaction: the amount is interpolated
   * for validation and the posting renders elided, as the user wrote it.
   */
  units?: AmountInput | null;
  account: string;
  price?: AmountInput;
  cost?: CostInput;
  flag?: string;
  tags?: string[];
  links?: string[];
  meta?: Record<string, string>;
  /** Total price (`@@`); exclusive with per-unit `price` (w23-routine/m6/t010). */
  totalPrice?: AmountInput;
};

type TransactionInput = {
  date: string;
  flag: string;
  payee?: string;
  narration?: string;
  postings: PostingInput[];
  tags?: string[];
  links?: string[];
  meta?: Record<string, string>;
};

type CommodityInput = {
  date: string;
  currency: string;
  /** String-valued metadata written under the directive (w23-routine/m43). */
  meta?: Record<string, string>;
};

type PriceInput = {
  date: string;
  currency: string;
  amount: AmountInput;
  /** String-valued metadata written under the directive (w23-routine/m43). */
  meta?: Record<string, string>;
};

type NoteInput = {
  date: string;
  content: string;
  account: string;
  /** String-valued metadata written under the directive (w23-routine/m43). */
  meta?: Record<string, string>;
};

type BalanceInput = {
  date: string;
  account: string;
  amount: AmountInput;
  tolerance?: string;
  /** String-valued metadata written under the directive (w23-routine/m43). */
  meta?: Record<string, string>;
};

/**
 * The booking methods an `open` may name (w23-routine/m6/t009): the six beancount
 * books with. `AVERAGE` parses but stock refuses it on a reduction (w31-routine/146).
 */
type BookingMethod =
  "STRICT" | "STRICT_WITH_SIZE" | "NONE" | "FIFO" | "LIFO" | "HIFO";

type OpenInput = {
  date: string;
  account: string;
  // Optional (w23-routine/106): stock beancount accepts a currency-less open.
  currencies?: string[];
  booking?: BookingMethod;
  /** String-valued metadata written under the directive (w23-routine/m43). */
  meta?: Record<string, string>;
};

type CloseInput = {
  date: string;
  account: string;
  /** String-valued metadata written under the directive (w23-routine/m43). */
  meta?: Record<string, string>;
};

type PadInput = {
  date: string;
  account: string;
  sourceAccount: string;
  /** String-valued metadata written under the directive (w23-routine/m43). */
  meta?: Record<string, string>;
};

type DocumentInput = {
  date: string;
  account: string;
  filename: string;
  tags?: string[];
  links?: string[];
  /** String-valued metadata written under the directive (w23-routine/m43). */
  meta?: Record<string, string>;
};

type EventInput = {
  date: string;
  type: string;
  description: string;
  /** String-valued metadata written under the directive (w23-routine/m43). */
  meta?: Record<string, string>;
};

type BudgetInput = {
  date: string;
  account: string;
  interval: string;
  amount: AmountInput;
};

/**
 * One value of a custom directive, tagged the way the bulk-entries contract
 * tags it (`kind`), which is NOT how the engine tags its own values (`type`).
 * The vocabularies differ too: the wire's `text` is beancount's quoted
 * `string`, and its `amount` carries `number`/`currency` as siblings where the
 * engine nests them under `value`. See `CustomDirectiveCreate` in
 * `idl/beancount-ledger.openapi.json`.
 */
export type CustomValueInput =
  | { kind: "account"; value: string }
  | { kind: "text"; value: string }
  | { kind: "number"; value: string | number }
  | { kind: "amount"; number: string | number; currency: string };

/**
 * A `custom` directive. This is how a budget reaches the bulk endpoint: the
 * contract has no `budget` entry type, so callers send
 * `custom` with `type: "budget"` and account/interval/amount as values.
 */
type CustomInput = {
  date: string;
  type: string;
  values?: CustomValueInput[];
};

/**
 * Discriminated union of all supported entry inputs. Every variant shares the
 * uniform `{ type, entry }` shape; `type` selects how `entry` is rendered to
 * beancount text (`entryInputToText`) and which file it is routed to.
 */
export type LedgerEntryInput =
  | { type: "transaction"; entry: TransactionInput }
  | { type: "commodity"; entry: CommodityInput }
  | { type: "price"; entry: PriceInput }
  | { type: "note"; entry: NoteInput }
  | { type: "balance"; entry: BalanceInput }
  | { type: "open"; entry: OpenInput }
  | { type: "close"; entry: CloseInput }
  | { type: "pad"; entry: PadInput }
  | { type: "custom"; entry: CustomInput }
  | { type: "budget"; entry: BudgetInput }
  | { type: "document"; entry: DocumentInput }
  | { type: "event"; entry: EventInput };
