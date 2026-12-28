import {
  type EntryWriteRun,
  replayedPreviewMessage,
  runIdempotentEntryWrite,
  sendCommit,
} from "@/features/ledger/utils/entry-write-idempotency";
import {
  ledgerHeadCommit,
  type UnansweredAppend,
} from "@/features/ledger/utils/unanswered-commit";
import { retryLostEntryWriteRace } from "@/features/ledger/utils/entry-write-race";
import {
  type BulkEntriesAttachment,
  EntryAddBulkEntriesRequest,
  Transaction,
  Commodity,
  Event,
  Price,
  Note,
  Balance,
  Open,
  Close,
  Pad,
  type BcioOptionsPublic,
  TOKEN_RULE_HINT,
  rethrowFavaError,
  unwrapFavaResponse,
} from "@/foundation/fava";
import { logger } from "@/shared/logger";
import { operationNotAllowedFromCause } from "@/features/ledger/utils/operation-not-allowed-from-cause";
import { BadUserInputError } from "@/shared/errors";
import { BudgetInterval } from "@/features/ledger/utils/budget-interval";
import {
  checkBudgetAccountsExist,
  withBudgetIssues,
} from "@/features/ledger/utils/budget-account-check";
import { assertBulkEntriesSize } from "@/features/ledger/utils/bulk-entries-cap";
import { routeEntry } from "@/features/ledger/utils/entry-file-resolver";
import { parseDirectiveDate } from "@/features/ledger/utils/directive-date";
import { decimalNumberRefusal } from "@/features/ledger/utils/decimal-number";
import { LEDGER_ENTRY_POINT } from "@/features/ledger/utils/ledger-entry-point";
import { directiveLimitExemptParams } from "@/features/ledger/operations/directive-limit-bypass";
import type { FavaApiClient } from "@/foundation/fava";
import type { IFavaClientFactory } from "@/foundation/clients/fava-client-factory";
import type { Identity } from "@/server/api/identity";
import { authorizeLedger } from "@/features/ledger/utils/authorize-ledger";
import type { IAuthorizationService } from "@/server/api/authorization";
import { AUTHORIZATION_ACTIONS } from "@/server/api/authorization/authorization-contract";
import {
  toReportedProjection,
  type ReportedProjection,
} from "@/features/ledger/utils/bean-check-errors";

type AmountInput = { number: string; currency: string };

type CostInput = AmountInput & { date?: string; label?: string };

type PostingInput = {
  /** Omitted on at most one posting per transaction; written elided. */
  units?: AmountInput;
  account: string;
  price?: AmountInput;
  cost?: CostInput;
  flag?: string;
  tags?: string[];
  links?: string[];
  meta?: Record<string, string>;
  totalPrice?: AmountInput;
  /** Twin (w23-routine/140): alias of totalPrice; folded before the writer runs. */
  total_price?: AmountInput;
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
  /** String-valued metadata written beneath the directive (w23-routine/m43). */
  meta?: Record<string, string>;
};

type PriceInput = {
  date: string;
  currency: string;
  amount: AmountInput;
  /** String-valued metadata written beneath the directive (w23-routine/m43). */
  meta?: Record<string, string>;
};

type NoteInput = {
  date: string;
  content: string;
  account: string;
  /** String-valued metadata written beneath the directive (w23-routine/m43). */
  meta?: Record<string, string>;
};

type BalanceInput = {
  date: string;
  account: string;
  amount: AmountInput;
  tolerance?: string;
  /** String-valued metadata written beneath the directive (w23-routine/m43). */
  meta?: Record<string, string>;
};

/**
 * The booking methods an `open` may name: the six beancount books with.
 * `AVERAGE` parses but stock refuses it on a reduction (w31-routine/146). Tracks the
 * IDL enum.
 */
type BookingMethod = NonNullable<Open["booking"]>;

type OpenInput = {
  date: string;
  account: string;
  currencies?: string[];
  booking?: BookingMethod;
  /** String-valued metadata written beneath the directive (w23-routine/m43). */
  meta?: Record<string, string>;
};

type CloseInput = {
  date: string;
  account: string;
  /** String-valued metadata written beneath the directive (w23-routine/m43). */
  meta?: Record<string, string>;
};

type PadInput = {
  date: string;
  account: string;
  /**
   * Optional only so its `source_account` twin can stand in (w23-routine/140); the
   * fold refuses a pad carrying neither, so the writer still sees one.
   */
  sourceAccount?: string;
  /** Twin (w23-routine/140): alias of sourceAccount; folded before the writer runs. */
  source_account?: string;
  /** String-valued metadata written beneath the directive (w23-routine/m43). */
  meta?: Record<string, string>;
};

type DocumentInput = {
  date: string;
  account: string;
  filename: string;
  tags?: string[];
  links?: string[];
  /** String-valued metadata written beneath the directive (w23-routine/m43). */
  meta?: Record<string, string>;
};

type EventInput = {
  date: string;
  type: string;
  description: string;
  /** String-valued metadata written beneath the directive (w23-routine/m43). */
  meta?: Record<string, string>;
};

type BudgetInput = {
  date: string;
  account: string;
  interval: string;
  amount: AmountInput;
};

/**
 * Discriminated union of all supported entry inputs. Every variant shares the
 * uniform `{ type, entry }` shape; `type` selects how `entry` is built into a
 * Fava directive and which file it is routed to.
 */
/** Refuse a metadata value that is not a string, naming its key. */
function assertStringMeta(
  index: number,
  field: string,
  meta: Readonly<Record<string, unknown>> | null | undefined,
): void {
  for (const [key, value] of Object.entries(meta ?? {})) {
    if (typeof value === "string") continue;
    const kind =
      value === null
        ? "null"
        : Array.isArray(value)
          ? "an array"
          : `a ${typeof value}`;
    throw new BadUserInputError(
      `entry ${index}: ${field}.${key} must be a string, not ${kind}`,
    );
  }
}

/** An optional field counts as set unless it is null or undefined. */
function isPresent<T>(value: T | null | undefined): value is T {
  return value !== undefined && value !== null;
}

/**
 * Fold one nested twin-key pair into its camelCase canonical (w23-routine/140),
 * following the top-level twin rules: null counts as missing (flag-alias),
 * identical twins merge, and two different values are refused rather than
 * guessed (object-key-alias). Amount twins compare as text — `10` and
 * `10.0` render different directive text, so they are different values.
 */
function resolveEntryKeyTwin<T>(options: {
  where: string;
  field: string;
  camelName: string;
  snakeName: string;
  camel?: T | null;
  snake?: T | null;
  isEqual: (a: T, b: T) => boolean;
}): T | undefined {
  const { where, field, camelName, snakeName, isEqual } = options;
  const camel = options.camel ?? undefined;
  const snake = options.snake ?? undefined;
  if (camel !== undefined && snake !== undefined && !isEqual(camel, snake)) {
    throw new BadUserInputError(
      `${where}: pass one ${field}, not ${camelName} and ${snakeName} with different values.`,
    );
  }
  return camel ?? snake;
}

/** Amount twins match only as identical text (see resolveEntryKeyTwin). */
function amountsEqual(a: AmountInput, b: AmountInput): boolean {
  return a.number === b.number && a.currency === b.currency;
}

/**
 * Fold every nested twin key a batch carries (w23-routine/140): pad
 * `source_account` and posting `total_price` into their camelCase
 * canonicals, dropping the alias keys. One fold point for REST, GraphQL,
 * MCP and the receipt workflow, so the four cannot disagree; entries
 * without twins pass through untouched.
 */
function normalizeEntryKeyTwins(
  inputs: LedgerEntryInput[],
): CanonicalLedgerEntryInput[] {
  return inputs.map((input, index) => {
    if (input.type === "pad") {
      const { sourceAccount, source_account, ...rest } = input.entry;
      const source = resolveEntryKeyTwin({
        where: `entry ${index}`,
        field: "source account",
        camelName: "sourceAccount",
        snakeName: "source_account",
        camel: sourceAccount,
        snake: source_account,
        isEqual: (a, b) => a === b,
      });
      if (source === undefined) {
        throw new BadUserInputError(
          `entry ${index}: sourceAccount is required — source_account works too.`,
        );
      }
      return { type: "pad", entry: { ...rest, sourceAccount: source } };
    }
    if (input.type === "transaction") {
      const postings = input.entry.postings.map((posting, postingIndex) => {
        if (!("total_price" in posting)) return posting;
        const totalPrice = resolveEntryKeyTwin({
          where: `entry ${index}`,
          field: `postings[${postingIndex}] total price`,
          camelName: "totalPrice",
          snakeName: "total_price",
          camel: posting.totalPrice,
          snake: posting.total_price,
          isEqual: amountsEqual,
        });
        const { total_price: _dropped, ...rest } = posting;
        return totalPrice === undefined ? rest : { ...rest, totalPrice };
      });
      if (postings.every((posting, i) => posting === input.entry.postings[i])) {
        return input;
      }
      return { type: "transaction", entry: { ...input.entry, postings } };
    }
    return input;
  });
}

/** Every amount an entry carries, with the field path a refusal names. */
function entryAmounts(
  input: LedgerEntryInput,
): ReadonlyArray<readonly [string, unknown]> {
  switch (input.type) {
    case "transaction":
      return input.entry.postings.flatMap((posting, index) => [
        ...(posting.units
          ? [[`postings[${index}].units.number`, posting.units.number] as const]
          : []),
        ...(posting.price
          ? [[`postings[${index}].price.number`, posting.price.number] as const]
          : []),
        ...(posting.cost
          ? [[`postings[${index}].cost.number`, posting.cost.number] as const]
          : []),
        ...(posting.totalPrice
          ? [
              [
                `postings[${index}].totalPrice.number`,
                posting.totalPrice.number,
              ] as const,
            ]
          : []),
      ]);
    case "balance":
      return [
        ["amount.number", input.entry.amount?.number],
        ...(isPresent(input.entry.tolerance)
          ? [["tolerance", input.entry.tolerance] as const]
          : []),
      ];
    case "price":
    case "budget":
      return [["amount.number", input.entry.amount?.number]];
    default:
      return [];
  }
}

export type LedgerEntryInput =
  | { type: "transaction"; entry: TransactionInput }
  | { type: "commodity"; entry: CommodityInput }
  | { type: "price"; entry: PriceInput }
  | { type: "note"; entry: NoteInput }
  | { type: "balance"; entry: BalanceInput }
  | { type: "open"; entry: OpenInput }
  | { type: "close"; entry: CloseInput }
  | { type: "pad"; entry: PadInput }
  | { type: "budget"; entry: BudgetInput }
  | { type: "document"; entry: DocumentInput }
  | { type: "event"; entry: EventInput };

/**
 * What the twin fold hands the writer (w23-routine/140): alias keys gone, the pad
 * source present. Canonical entries still satisfy `LedgerEntryInput`, so
 * helpers typed on the loose union keep working below.
 */
type CanonicalPostingInput = Omit<PostingInput, "total_price">;
type CanonicalTransactionInput = Omit<TransactionInput, "postings"> & {
  postings: CanonicalPostingInput[];
};
type CanonicalPadInput = {
  date: string;
  account: string;
  sourceAccount: string;
  meta?: Record<string, string>;
};
type CanonicalLedgerEntryInput =
  | Exclude<LedgerEntryInput, { type: "pad" } | { type: "transaction" }>
  | { type: "pad"; entry: CanonicalPadInput }
  | { type: "transaction"; entry: CanonicalTransactionInput };

// Atomic on the ledger side (all-or-nothing commit) — no partial counts to report.
// `files` names the distinct ledger files the batch landed in, so MCP write
// results can say what they wrote (w2/m26).
export type AddBulkEntriesResult = {
  success: boolean;
  message?: string;
  dryRun: boolean;
  files?: string[];
  /**
   * The hash each committed entry now carries, in request order; empty when
   * they could not be resolved after the commit (w23-routine/060).
   */
  entryHashes?: string[];
  /**
   * Files the write routed to outside the include closure, now included
   * from the entry point in the same commit (w23-routine/062).
   */
  includedFiles?: string[];
  /** The sha of the commit the write made; absent on a preview (w23-routine/m42). */
  commit?: string;
  /**
   * Per-file entry text the batch would append; populated on dry runs only,
   * like the append preview's diff (w23-routine/m7/t002).
   */
  preview?: Array<{ path: string; text: string }>;
  /**
   * On a preview only: the requestId already committed this batch, so the
   * commit returns that result and writes nothing; `message` says so
   * (w31-routine/136).
   */
  replayed?: true;
  /**
   * The ledger's projection check for the batch, always reported — even
   * under `allowInvalid`, which suppresses only the refusal (w23-routine/161).
   */
  validation: ReportedProjection;
};

type BulkEntries = EntryAddBulkEntriesRequest["entries"];
type BulkEntry = BulkEntries[number];

/** The narrow slice of the Fava client this service drives. */
type LedgerEntryFavaClient = Pick<
  FavaApiClient,
  "entries" | "ledgers" | "reports" | "repo"
>;

/** Entry type → file-routing type passed to `routeEntry`. */
const ENTRY_FILE_TYPE: Record<
  LedgerEntryInput["type"],
  Parameters<typeof routeEntry>[0]
> = {
  transaction: "Transaction",
  commodity: "Commodity",
  price: "Price",
  note: "Note",
  balance: "Balance",
  open: "Open",
  close: "Close",
  pad: "Pad",
  budget: "Budget",
  document: "Document",
  event: "Event",
};

import type {
  AppendDirectiveTextInput,
  AppendDirectiveTextResult,
} from "@/features/ledger/utils/directive-text-contract";
import type { IDirectiveAppendWorkflow } from "@/features/ledger/workflow/directive-append-workflow";

export {
  MAX_APPENDED_DIRECTIVES,
  type AppendDirectiveTextInput,
  type AppendDirectiveTextResult,
} from "@/features/ledger/utils/directive-text-contract";

export interface ILedgerEntryService {
  addBulkEntries(
    identity: Identity,
    ledgerOwner: string,
    ledgerName: string,
    inputs: LedgerEntryInput[],
    platform: "web" | "mobile",
    allowInvalid?: boolean,
    /** Run every check the write would and commit nothing (w23-routine/m7/t002). */
    dryRun?: boolean,
    /** Retry key: the same id and request return the first result (w3-routine/m61). */
    requestId?: string | null,
  ): Promise<AddBulkEntriesResult>;

  /**
   * Append Beancount directive text to the ledger, in date order.
   *
   * The write path for agents that already speak Beancount: no structured
   * entry schema to learn and no string surgery through `editLedgerFiles`,
   * which is what put entries in `main.bean` out of order (w2/m28:t005).
   */
  appendDirectiveText(
    identity: Identity,
    ledgerOwner: string,
    ledgerName: string,
    input: AppendDirectiveTextInput,
    /** Retry key: the same id and request return the first result (w3-routine/m61). */
    requestId?: string | null,
  ): Promise<AppendDirectiveTextResult>;
}

/** Internal mutation primitive for workflows that authorize a composite action. */
export interface ILedgerEntryWriter {
  writeBulkEntries(
    userId: string,
    ledgerOwner: string,
    ledgerName: string,
    inputs: LedgerEntryInput[],
    platform: "web" | "mobile",
    allowInvalid?: boolean,
    /** Run every check the write would and commit nothing (w23-routine/058). */
    dryRun?: boolean,
    /**
     * Controls dry-run refusal behavior (w31-routine/092): caller previews return new
     * errors with `valid: false` instead of refusing (w23-routine/219), while internal
     * pre-write guards pass `{ refuseOnError: true }` so invalid entries throw
     * before any file creation, S3 promotion, or Git receipt commit.
     *
     * `attachments` are new files the entries' own commit creates, such as
     * the receipt a `document` entry names: the check counts each as present,
     * one revert of the commit removes it with the entries, and a refused
     * write stores none (w31-routine/430). A commit reports their paths after
     * the entry files.
     *
     * `run` is the write's `requestId` at work: its attempts that were never
     * answered, each as the commit it was worked out on. One that landed is
     * the result, and nothing is written again (w23-routine/548).
     */
    options?: {
      refuseOnError?: boolean;
      attachments?: BulkEntriesAttachment[];
      run?: EntryWriteRun<string>;
    },
  ): Promise<AddBulkEntriesResult>;
}

export class LedgerEntryService implements ILedgerEntryService {
  constructor(
    private readonly writer: ILedgerEntryWriter,
    private readonly authorization: IAuthorizationService,
    private readonly directiveAppend: IDirectiveAppendWorkflow,
  ) {}

  async addBulkEntries(
    identity: Identity,
    ledgerOwner: string,
    ledgerName: string,
    inputs: LedgerEntryInput[],
    platform: "web" | "mobile",
    allowInvalid = false,
    dryRun = false,
    requestId?: string | null,
  ): Promise<AddBulkEntriesResult> {
    const ledgerId = `${ledgerOwner}/${ledgerName}`;
    await authorizeLedger(
      identity,
      ledgerId,
      AUTHORIZATION_ACTIONS.LEDGER_ENTRIES_WRITE,
      { authorization: this.authorization },
    );
    if (inputs.length === 0) {
      throw new BadUserInputError(
        "entries must contain at least one entry",
        "entries",
      );
    }
    // GraphQL's entries argument arrives unchecked, so the schema maxItems
    // alone would leave that surface uncapped (w23-routine/103).
    assertBulkEntriesSize(inputs, "added");
    // Fold nested twin keys (`source_account`, `total_price`) before hashing
    // the idempotency request so retries that switch spellings hash identically,
    // and conflicting or missing twins refuse before claiming a slot
    // (w31-routine/489).
    const normalizedInputs = normalizeEntryKeyTwins(inputs);
    const write = (run?: EntryWriteRun<string>) =>
      this.writer.writeBulkEntries(
        identity.userId,
        ledgerOwner,
        ledgerName,
        normalizedInputs,
        platform,
        allowInvalid,
        dryRun,
        { run },
      );
    // A dry run writes nothing, so there is nothing to make idempotent; its
    // id is still checked as the commit's would be. Nor can it lose a race:
    // only a commit is run again on fresh content (w31-routine/007).
    return runIdempotentEntryWrite({
      userId: identity.userId,
      ledgerId,
      operation: "bulkEntries",
      committed: (result) => result.success,
      requestId,
      preview: dryRun
        ? {
            // Nothing lands, so the preview carries no files, hashes or text.
            replay: (first) => ({
              success: true,
              dryRun: true,
              replayed: true,
              message: replayedPreviewMessage(first.commit),
              files: [],
              entryHashes: [],
              preview: [],
              validation: first.validation,
            }),
          }
        : undefined,
      request: { inputs: normalizedInputs, allowInvalid },
      write: dryRun
        ? write
        : (run) => retryLostEntryWriteRace(() => write(run)),
    });
  }

  async appendDirectiveText(
    identity: Identity,
    ledgerOwner: string,
    ledgerName: string,
    input: AppendDirectiveTextInput,
    requestId?: string | null,
  ): Promise<AppendDirectiveTextResult> {
    // The same canonical action `addBulkEntries` selects: appending text and
    // appending structured entries are one capability in two dialects, and
    // giving them different authority would make the dialect the ceiling.
    await authorizeLedger(
      identity,
      `${ledgerOwner}/${ledgerName}`,
      AUTHORIZATION_ACTIONS.LEDGER_ENTRIES_WRITE,
      { authorization: this.authorization },
    );
    // The coordination itself lives in a workflow that drives the repository
    // service, so the append is guarded exactly like every other write to
    // these files rather than by a second implementation of the same rules
    // (w2/012). This service keeps the authorization decision.
    const ledgerId = `${ledgerOwner}/${ledgerName}`;
    const write = (run?: EntryWriteRun<UnansweredAppend>) =>
      this.directiveAppend.appendDirectiveText({
        identity,
        ledgerId,
        input,
        run,
      });
    return runIdempotentEntryWrite({
      userId: identity.userId,
      ledgerId,
      operation: "appendText",
      committed: (result) => result.success,
      requestId,
      preview: input.dryRun
        ? {
            replay: (first) => ({
              success: true,
              message: replayedPreviewMessage(first.commit),
              dryRun: true,
              count: first.count,
              wrote: [],
              entryHashes: [],
              diff: [],
              errorsBefore: first.errorsBefore,
              errorsAfter: first.errorsAfter,
              newErrors: first.newErrors,
              valid: first.valid,
              appendedUnsorted: [],
            }),
          }
        : undefined,
      request: {
        text: input.text,
        path: input.path,
        allowInvalid: input.allowInvalid === true,
      },
      // Inside the id's claim: a retry is the same write, not a second one.
      write: input.dryRun
        ? write
        : (run) => retryLostEntryWriteRace(() => write(run)),
    });
  }
}

/** What the ledger answers for a batch it committed or checked. */
interface WrittenEntries {
  entryHashes: string[];
  includedFiles: string[];
  preview: Array<{ path: string; text: string }>;
  validation: ReportedProjection;
  commit?: string;
}

class FavaLedgerEntryWriter implements ILedgerEntryWriter {
  private readonly logger = logger.child({ module: "ledger-entry-service" });

  constructor(private readonly favaClientFactory: IFavaClientFactory) {}

  /**
   * Build every entry into its Fava directive, route each to its target file,
   * ensure those files exist, then commit them atomically via the single
   * canonical bulk endpoint. All-or-nothing: throws on any failure.
   */
  async writeBulkEntries(
    userId: string,
    ledgerOwner: string,
    ledgerName: string,
    rawInputs: LedgerEntryInput[],
    platform: "web" | "mobile",
    allowInvalid = false,
    dryRun = false,
    options?: {
      refuseOnError?: boolean;
      attachments?: BulkEntriesAttachment[];
      run?: EntryWriteRun<string>;
    },
  ): Promise<AddBulkEntriesResult> {
    const refuseOnError = options?.refuseOnError === true;
    const attachments = options?.attachments ?? [];
    const run = dryRun ? undefined : options?.run;
    // Nested twins fold here, before any validation or build reads them.
    const inputs = normalizeEntryKeyTwins(rawInputs);
    const ledgerId = `${ledgerOwner}/${ledgerName}`;
    // At most one posting per transaction may omit its amount; the ledger
    // enforces this again at the trust boundary, but refusing here names the
    // entry before any file is read or committed, on every surface at once.
    inputs.forEach((input, index) => {
      // Metadata values are strings. REST and MCP refuse anything else in
      // their schemas; GraphQL's JSON object took a posting `qn: 7`, rendered
      // `qn: undefined undefined`, and wrote typed metadata no other surface
      // accepts (w1/220). Every directive may carry it (w23-routine/m43).
      assertStringMeta(
        index,
        "meta",
        "meta" in input.entry ? input.entry.meta : undefined,
      );
      if (input.type !== "transaction") return;
      input.entry.postings.forEach((posting, postingIndex) =>
        assertStringMeta(index, `postings[${postingIndex}].meta`, posting.meta),
      );
      const elided = input.entry.postings.filter(
        (posting) => posting.units === undefined || posting.units === null,
      ).length;
      if (elided > 1) {
        throw new BadUserInputError(
          `entry ${index}: at most one posting may omit its amount, found ${elided}`,
        );
      }
      // A price without units has no meaning, and the ledger would render the
      // posting elided with the price silently gone. Refuse it here, naming
      // the posting, on every surface at once (w23-routine/079).
      input.entry.postings.forEach((posting, postingIndex) => {
        const hasUnits = isPresent(posting.units);
        const hasPrice = isPresent(posting.price);
        if (hasPrice && !hasUnits) {
          throw new BadUserInputError(
            `entry ${index}: postings[${postingIndex}].price needs units; a posting without an amount can't carry a price`,
          );
        }
        const hasCost = isPresent(posting.cost);
        if (hasCost && !hasUnits) {
          throw new BadUserInputError(
            `entry ${index}: postings[${postingIndex}].cost needs units; a posting without an amount can't carry a cost`,
          );
        }
        // The cost date is rendered raw into `{…, date}`, so a non-date
        // ("yesterday") would commit text no parser loads — worse under
        // `allowInvalid`, which bypasses the parse error (w23-routine/174).
        const costDate = posting.cost?.date;
        if (isPresent(costDate)) {
          parseDirectiveDate(
            costDate,
            `entry ${index}: postings[${postingIndex}].cost.date`,
            TOKEN_RULE_HINT,
          );
        }
        // A total price is still a price: it needs units, and it excludes
        // the per-unit price (w23-routine/m6/t010).
        const hasTotalPrice = isPresent(posting.totalPrice);
        if (hasTotalPrice && !hasUnits) {
          throw new BadUserInputError(
            `entry ${index}: postings[${postingIndex}].totalPrice needs units; a posting without an amount can't carry a total price`,
          );
        }
        if (hasTotalPrice && hasPrice) {
          throw new BadUserInputError(
            `entry ${index}: postings[${postingIndex}].totalPrice excludes price; a posting can't carry both`,
          );
        }
        // Posting tags/links have no beancount slot — rendering them
        // commits stock-invalid bytes the checker waves through — so
        // refuse them here, on every surface at once, like the price
        // checks above (w23-routine/171). The ledger refuses again at the trust
        // boundary. Empty lists are a no-op and pass.
        if (isPresent(posting.tags) && posting.tags.length > 0) {
          throw new BadUserInputError(
            `entry ${index}: postings[${postingIndex}].tags refused; beancount postings have no tag slot, put tags on the transaction instead`,
          );
        }
        if (isPresent(posting.links) && posting.links.length > 0) {
          throw new BadUserInputError(
            `entry ${index}: postings[${postingIndex}].links refused; beancount postings have no link slot, put links on the transaction instead`,
          );
        }
      });
    });
    // A malformed amount was a 500 in the ledger, reported as "service
    // unavailable, retry", or was committed as unparseable text. Refuse it
    // here, naming the field, on GraphQL, REST and MCP at once. The refusal
    // states the number's rule, as the token refusals state theirs, so it
    // carries their hint (w31-routine/457).
    inputs.forEach((input, index) => {
      for (const [field, value] of entryAmounts(input)) {
        const refusal = decimalNumberRefusal(value);
        if (refusal) {
          throw new BadUserInputError(
            `entry ${index}: ${field} ${JSON.stringify(value)} ${refusal}`,
            undefined,
            TOKEN_RULE_HINT,
          );
        }
      }
    });
    // Refused before any file is read, and whether or not the ledger routes
    // by date — the router throws on a date that is not on the calendar. The
    // refusal states the form, as the ledger's token refusals state theirs,
    // so it carries their hint (w31-routine/453).
    const dates = inputs.map((input, index) =>
      parseDirectiveDate(
        input.entry.date,
        `entry ${index}: date`,
        TOKEN_RULE_HINT,
      ),
    );
    const favaApiClient = await this.favaClientFactory.getPublicApiClient(
      ledgerId,
      userId,
    );
    const fiscalBudgets = inputs.flatMap((input, index) => {
      if (input.type !== "budget") return [];
      const { interval } = input.entry;
      return interval === BudgetInterval.FISCAL_YEAR ||
        interval === BudgetInterval.FISCAL_QUARTER
        ? [{ index, interval }]
        : [];
    });
    if (fiscalBudgets.length > 0) {
      const { fiscal_year_end: end } = await unwrapFavaResponse(
        favaApiClient.reports.getLedgerFavaOptions(ledgerOwner, ledgerName),
        "get ledger fava options",
      );
      // Fava finds the start in a non-leap year, so 02-28 starts March 1.
      const firstDay = new Date(
        Date.UTC(2001, (end.month - 1) % 12, end.day + 1),
      ).getUTCDate();
      for (const { index, interval } of fiscalBudgets) {
        const field = `entries.${index}.entry.interval`;
        if (end.month === 12 && end.day === 31) {
          throw new BadUserInputError(
            `entry ${index}: budget interval ${interval} requires a fiscal-year-end other than 12-31`,
            field,
          );
        }
        if (interval === BudgetInterval.FISCAL_QUARTER && firstDay !== 1) {
          throw new BadUserInputError(
            `entry ${index}: budget interval ${interval} requires a fiscal-year-end whose fiscal year starts on the first of a month`,
            field,
          );
        }
      }
    }
    // A commit is refused for the first budget on an unopened account, on
    // one every account under it is closed by its date (w1/468), or in a
    // currency its opens forbid (w1/444); a preview and an allowInvalid
    // write report each as a new error with `valid:false` instead
    // (w23-routine/221, w31-routine/587), like every other bean-check finding.
    const budgetIssues = await checkBudgetAccountsExist({
      favaApiClient,
      ledgerOwner,
      ledgerName,
      budgets: inputs.flatMap((input, index) =>
        input.type === "budget"
          ? [
              {
                index,
                account: input.entry.account,
                currency: input.entry.amount.currency,
                date: input.entry.date,
              },
            ]
          : [],
      ),
      openedInCall: inputs.flatMap((input, index) =>
        input.type === "open"
          ? [
              {
                account: input.entry.account,
                date: input.entry.date,
                currencies: input.entry.currencies ?? [],
                where: `entry ${index} of this call`,
              },
            ]
          : [],
      ),
      closedInCall: inputs.flatMap((input, index) =>
        input.type === "close"
          ? [
              {
                account: input.entry.account,
                date: input.entry.date,
                where: `entry ${index} of this call`,
              },
            ]
          : [],
      ),
      field: "entries",
      itemLabel: "entry",
    });
    if (!allowInvalid && (!dryRun || refuseOnError) && budgetIssues[0]) {
      throw budgetIssues[0];
    }

    // Fetch routing options once for the whole batch.
    const bcioData = await this.fetchBcioOptions(
      favaApiClient,
      ledgerOwner,
      ledgerName,
    );
    const budgetRoots = inputs.some(
      (input) => input.type === "budget" && !input.entry.account.includes(":"),
    )
      ? await this.fetchBudgetRoots(favaApiClient, ledgerOwner, ledgerName)
      : [];

    const routes = inputs.map((input, index) =>
      bcioData
        ? routeEntry(ENTRY_FILE_TYPE[input.type], dates[index], bcioData)
        : undefined,
    );
    const entries: BulkEntries = inputs.map((input, index) =>
      this.buildEntry(input, routes[index]?.path, budgetRoots),
    );

    // Each distinct target file must exist before committing; a dry run
    // creates nothing, and the ledger checks a missing one as empty.
    const distinctFiles = [
      ...new Set(
        entries
          .map((entry) => entry.filename)
          .filter((filename): filename is string => Boolean(filename)),
      ),
    ];
    // A routed file with an unportable path is refused, naming its
    // option, when the write would create it. A preview asks after that file
    // alone, so it is refused as its commit is (w31-routine/451).
    const newFileRefusals = new Map(
      routes.flatMap((route) =>
        route?.newFileRefusal
          ? [[route.path, route.newFileRefusal] as const]
          : [],
      ),
    );
    const missing: string[] = [];
    for (const filename of dryRun
      ? [...newFileRefusals.keys()]
      : distinctFiles) {
      if (
        !(await this.fileExists(
          favaApiClient,
          ledgerOwner,
          ledgerName,
          filename,
        ))
      ) {
        const refusal = newFileRefusals.get(filename);
        if (refusal) throw refusal;
        missing.push(filename);
      }
    }
    if (missing.length > 0) {
      // Ask the ledger first: a refused write (unbalanced, a new bean-check
      // error, the directive limit) must not leave an empty routed file and a
      // "chore: create file" commit behind (w21/683, w31-routine/092).
      await this.addEntries(
        favaApiClient,
        ledgerOwner,
        ledgerName,
        entries,
        platform,
        allowInvalid,
        true,
        { refuseOnError: true, attachments },
      );
      for (const filename of missing) {
        await this.createFile(favaApiClient, ledgerOwner, ledgerName, filename);
      }
    }

    const add = (asDryRun: boolean, base?: string) =>
      this.addEntries(
        favaApiClient,
        ledgerOwner,
        ledgerName,
        entries,
        platform,
        allowInvalid,
        asDryRun,
        { refuseOnError, attachments, base },
      );
    const written = run
      ? await this.addOnce(run, favaApiClient, ledgerOwner, ledgerName, add)
      : await add(dryRun);
    const { entryHashes, includedFiles, preview, commit } = written;
    const validation = withBudgetIssues(written.validation, budgetIssues);

    const noun = inputs.length === 1 ? "entry" : "entries";
    // A routed file nothing included is included from the entry point in the
    // same commit (w23-routine/062); the result says so. A preview would include it.
    const included =
      includedFiles.length > 0
        ? `; ${LEDGER_ENTRY_POINT} ${dryRun ? "would include" : "now includes"} ${includedFiles.join(", ")}`
        : "";
    return {
      success: true,
      dryRun,
      message: dryRun
        ? `Would add ${inputs.length} ${noun} successfully${included}`
        : `Added ${inputs.length} ${noun} successfully${included}`,
      // Nothing landed on a dry run; the preview carries where it would.
      files: dryRun
        ? []
        : [...distinctFiles, ...attachments.map(({ path }) => path)],
      entryHashes,
      ...(includedFiles.length > 0 && { includedFiles }),
      ...(commit && { commit }),
      ...(dryRun && { preview }),
      validation,
    };
  }

  private buildEntry(
    input: CanonicalLedgerEntryInput,
    filename: string | undefined,
    /** The roots a budget is written on as text; see `fetchBudgetRoots`. */
    budgetRoots: readonly string[],
  ): BulkEntry {
    switch (input.type) {
      case "transaction": {
        const { entry } = input;
        const item: Transaction = {
          date: entry.date,
          flag: entry.flag,
          payee: entry.payee ?? undefined,
          narration: entry.narration ?? undefined,
          postings: entry.postings.map((posting) => ({
            // An omitted amount stays omitted: the ledger interpolates it for
            // validation and renders the posting elided (w2/m26).
            ...(posting.units
              ? {
                  units: {
                    number: posting.units.number,
                    currency: posting.units.currency,
                  },
                }
              : {}),
            account: posting.account,
            price: posting.price
              ? {
                  number: posting.price.number,
                  currency: posting.price.currency,
                }
              : null,
            totalPrice: posting.totalPrice
              ? {
                  number: posting.totalPrice.number,
                  currency: posting.totalPrice.currency,
                }
              : null,
            cost: posting.cost
              ? {
                  number: posting.cost.number,
                  currency: posting.cost.currency,
                  ...(posting.cost.date ? { date: posting.cost.date } : {}),
                  ...(posting.cost.label ? { label: posting.cost.label } : {}),
                }
              : null,
            flag: posting.flag ?? undefined,
            tags: posting.tags ?? undefined,
            links: posting.links ?? undefined,
            meta: posting.meta ?? undefined,
          })),
          tags: entry.tags ?? undefined,
          links: entry.links ?? undefined,
          meta: entry.meta ?? undefined,
        };
        return { type: "transaction", item, filename };
      }
      case "commodity": {
        const item: Commodity = {
          date: input.entry.date,
          currency: input.entry.currency,
          meta: input.entry.meta ?? undefined,
        };
        return { type: "commodity", item, filename };
      }
      case "price": {
        const { entry } = input;
        const item: Price = {
          date: entry.date,
          currency: entry.currency,
          amount: {
            number: entry.amount.number,
            currency: entry.amount.currency,
          },
          meta: entry.meta ?? undefined,
        };
        return { type: "price", item, filename };
      }
      case "note": {
        const item: Note = {
          date: input.entry.date,
          account: input.entry.account,
          comment: input.entry.content,
          meta: input.entry.meta ?? undefined,
        };
        return { type: "note", item, filename };
      }
      case "balance": {
        const item: Balance = {
          date: input.entry.date,
          account: input.entry.account,
          amount: input.entry.amount,
          tolerance: input.entry.tolerance ?? undefined,
          meta: input.entry.meta ?? undefined,
        };
        return { type: "balance", item, filename };
      }
      case "open": {
        const item: Open = {
          date: input.entry.date,
          account: input.entry.account,
          // The Fava contract requires the array; absent renders bare (w23-routine/106).
          currencies: input.entry.currencies ?? [],
          booking: input.entry.booking ?? undefined,
          meta: input.entry.meta ?? undefined,
        };
        return { type: "open", item, filename };
      }
      case "close": {
        const item: Close = {
          date: input.entry.date,
          account: input.entry.account,
          meta: input.entry.meta ?? undefined,
        };
        return { type: "close", item, filename };
      }
      case "pad": {
        const item: Pad = {
          date: input.entry.date,
          account: input.entry.account,
          sourceAccount: input.entry.sourceAccount,
          meta: input.entry.meta ?? undefined,
        };
        return { type: "pad", item, filename };
      }
      case "budget": {
        const { entry } = input;
        return {
          type: "custom",
          item: {
            date: entry.date,
            type: "budget",
            values: [
              {
                kind: budgetRoots.includes(entry.account) ? "text" : "account",
                value: entry.account,
              },
              { kind: "text", value: entry.interval },
              {
                kind: "amount",
                number: entry.amount.number,
                currency: entry.amount.currency,
              },
            ],
          },
          filename,
        };
      }
      case "document": {
        const { entry } = input;
        return {
          type: "document",
          item: {
            date: entry.date,
            account: entry.account,
            filename: entry.filename,
            tags: entry.tags ?? undefined,
            links: entry.links ?? undefined,
            meta: entry.meta ?? undefined,
          },
          filename,
        };
      }
      case "event": {
        const item: Event = {
          date: input.entry.date,
          type: input.entry.type,
          description: input.entry.description,
          meta: input.entry.meta ?? undefined,
        };
        return { type: "event", item, filename };
      }
    }
  }

  /**
   * The ledger's own income and expense roots, on which a budget is written
   * as text: `custom "budget" "Expenses" "monthly" 3200 USD`. An account token
   * has two parts at least, so stock Beancount cannot read a bare `Expenses`
   * and the ledger refuses to write one, while Fava 1.31, `bea` and the Budget
   * pages key a budget by its first value's text, quoted or not
   * (w31-routine/450). Any other single word stays a token and is refused:
   * budgets cover income and expenses (w21/304), and a renamed root
   * (`option "name_expenses" "Gastos"`) replaces the English one.
   */
  private async fetchBudgetRoots(
    favaApiClient: LedgerEntryFavaClient,
    ledgerOwner: string,
    ledgerName: string,
  ): Promise<string[]> {
    const { name_income, name_expenses } = await unwrapFavaResponse(
      favaApiClient.reports.getLedgerOptions(ledgerOwner, ledgerName),
      "get ledger options",
    );
    return [name_income, name_expenses];
  }

  private async fetchBcioOptions(
    favaApiClient: LedgerEntryFavaClient,
    ledgerOwner: string,
    ledgerName: string,
  ): Promise<BcioOptionsPublic | undefined> {
    const bcioResponse = await favaApiClient.reports
      .getLedgerBcioOptions(ledgerOwner, ledgerName)
      .catch(rethrowFavaError("get the ledger's Beancount.io options"));
    return bcioResponse.data.success ? bcioResponse.data.data : undefined;
  }

  private async fileExists(
    favaApiClient: LedgerEntryFavaClient,
    ledgerOwner: string,
    ledgerName: string,
    filename: string,
  ): Promise<boolean> {
    const existsResponse = await favaApiClient.ledgers
      .getLedgerFile(ledgerOwner, ledgerName, { path: filename })
      .catch(rethrowFavaError("check for the ledger file"));
    return Boolean(existsResponse.data.success && existsResponse.data.data);
  }

  private async createFile(
    favaApiClient: LedgerEntryFavaClient,
    ledgerOwner: string,
    ledgerName: string,
    filename: string,
  ): Promise<void> {
    this.logger.info("Creating missing ledger file", {
      filename,
      ledgerOwner,
      ledgerName,
    });
    await unwrapFavaResponse(
      favaApiClient.ledgers.createLedgerFile(ledgerOwner, ledgerName, {
        path: filename,
        content: "",
        message: "chore: create file",
      }),
      "create ledger file before inserting entry",
      (cause) =>
        operationNotAllowedFromCause(
          "create ledger file before inserting entry",
          cause,
        ),
    );
  }

  /**
   * The commit of a write with a `requestId`: the one an unanswered attempt
   * already made, or a new one. Each attempt is worked out on the commit the
   * ledger was at, so asking for it again there finds exactly that write. The
   * new one's `base` is read first: an attempt that lands after it was asked
   * about has then changed a file since, and the ledger refuses this one.
   */
  private async addOnce(
    run: EntryWriteRun<string>,
    favaApiClient: LedgerEntryFavaClient,
    ledgerOwner: string,
    ledgerName: string,
    add: (dryRun: boolean, base?: string) => Promise<WrittenEntries>,
  ): Promise<WrittenEntries> {
    const base = await ledgerHeadCommit(favaApiClient, ledgerOwner, ledgerName);
    for (const earlier of run.unanswered) {
      const landed = await add(true, earlier);
      if (landed.commit) return landed;
    }
    return base ? sendCommit(run, base, () => add(false, base)) : add(false);
  }

  /**
   * Commit a batch of already-built entries via the canonical bulk endpoint.
   * All-or-nothing: throws on any failure.
   */
  private async addEntries(
    favaApiClient: LedgerEntryFavaClient,
    ledgerOwner: string,
    ledgerName: string,
    entries: BulkEntries,
    platform: "web" | "mobile" = "web",
    allowInvalid = false,
    dryRun = false,
    options?: {
      refuseOnError?: boolean;
      attachments?: BulkEntriesAttachment[];
      base?: string;
    },
  ): Promise<WrittenEntries> {
    const previewing = dryRun && options?.refuseOnError !== true;
    const written = await unwrapFavaResponse(
      favaApiClient.entries.addBulkEntries(
        ledgerOwner,
        ledgerName,
        {
          entries,
          // A caller preview returns the new bean-check errors and a `valid`
          // flag instead of refusing, as the append preview does (w1/037,
          // w23-routine/219); a commit and an internal pre-write guard (w21/683,
          // w23-routine/058, w31-routine/092) respect `allowInvalid` so invalid entries are
          // refused before any file or receipt is written.
          allowInvalid: allowInvalid || previewing,
          ...(dryRun && { dryRun }),
          ...(options?.base && { base: options.base }),
          ...(options?.attachments &&
            options.attachments.length > 0 && {
              attachments: options.attachments,
            }),
        },
        directiveLimitExemptParams(platform),
      ),
      "add entries",
      (cause) => operationNotAllowedFromCause("add entries", cause),
    );
    // A ledger service older than w23-routine/060 answers `null`.
    const result = written as Partial<typeof written> | null;
    return {
      entryHashes: result?.entry_hashes ?? [],
      includedFiles: result?.included_files ?? [],
      ...(result?.commit && { commit: result.commit }),
      preview: (result?.preview ?? []).map((file) => ({
        path: file.path,
        text: file.text,
      })),
      validation: toReportedProjection({
        errors_before: result?.errors_before,
        errors_after: result?.errors_after,
        new_errors: result?.new_errors,
      }),
    };
  }
}

/** Composition-only writer used after a protected boundary has authorized. */
export function createLedgerEntryWriter(
  favaClientFactory: IFavaClientFactory,
): ILedgerEntryWriter {
  return new FavaLedgerEntryWriter(favaClientFactory);
}
