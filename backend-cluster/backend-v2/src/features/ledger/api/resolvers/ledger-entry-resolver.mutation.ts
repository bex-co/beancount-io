import { RequestIdArg } from "./request-id-arg";
import { GraphQLJSONObject } from "graphql-scalars";
import {
  Arg,
  Ctx,
  Field,
  Mutation,
  ObjectType,
  InputType,
  Resolver,
  registerEnumType,
} from "type-graphql";
import { Authenticated } from "@/server/graphql/authenticated";
import { IContext } from "@/server/graphql/context";
import { BadUserInputError } from "@/shared/errors";
import { parseLedgerId } from "@/shared/str";
import type {
  ILedgerEntryService,
  LedgerEntryInput,
} from "@/features/ledger/service/ledger-entry-service";
import {
  BALANCE_TOLERANCE_DESCRIPTION,
  DIRECTIVE_META_DESCRIPTION,
  OPEN_BOOKING_DESCRIPTION,
  PAD_SOURCE_DESCRIPTION,
  POSTING_COST_DESCRIPTION,
  POSTING_LINKS_DESCRIPTION,
  POSTING_META_DESCRIPTION,
  POSTING_PRICE_DESCRIPTION,
  POSTING_TAGS_DESCRIPTION,
  POSTING_TOTAL_PRICE_DESCRIPTION,
} from "@/features/ledger/utils/entry-field-descriptions";
import { PREVIEW_FLAG_DESCRIPTION } from "@/features/ledger/utils/preview-flag-description";
import {
  ALLOW_INVALID_NAMES,
  DRY_RUN_NAMES,
  resolveFlagAlias,
} from "@/features/ledger/utils/flag-alias";
import { COMMIT_SHA_DESCRIPTION } from "@/features/ledger/utils/commit-revert";
import {
  BudgetInterval,
  BUDGET_INTERVAL_DESCRIPTION,
} from "@/features/ledger/utils/budget-interval";

registerEnumType(BudgetInterval, {
  name: "BudgetInterval",
  description: BUDGET_INTERVAL_DESCRIPTION,
});

export enum LedgerEntryType {
  TRANSACTION = "transaction",
  COMMODITY = "commodity",
  PRICE = "price",
  NOTE = "note",
  BALANCE = "balance",
  OPEN = "open",
  CLOSE = "close",
  PAD = "pad",
  BUDGET = "budget",
  DOCUMENT = "document",
  EVENT = "event",
}

registerEnumType(LedgerEntryType, {
  name: "LedgerEntryType",
  description:
    "Discriminator selecting which entry payload to add. custom, query, option, and plugin are deliberately excluded — add them as raw text via file writes",
});

enum BookingMethod {
  STRICT = "STRICT",
  STRICT_WITH_SIZE = "STRICT_WITH_SIZE",
  NONE = "NONE",
  FIFO = "FIFO",
  LIFO = "LIFO",
  HIFO = "HIFO",
}

registerEnumType(BookingMethod, {
  name: "BookingMethod",
  description: "Booking method for the account",
});

/** What a write created, for a follow-up read, edit or delete (w23-routine/060). */
const ENTRY_HASHES_DESCRIPTION =
  "The hash each committed entry now carries, in request order, for getLedgerEntryContext and the source-slice update and delete; empty on a dry run, or when it could not be resolved after the commit";

@ObjectType()
class EntryPreviewFile {
  @Field(() => String)
  path: string;

  @Field(() => String)
  text: string;
}

@ObjectType()
class AddLedgerEntryResponse {
  @Field(() => Boolean)
  success: boolean;

  @Field(() => String, { nullable: true })
  message?: string;

  @Field(() => Boolean)
  dryRun: boolean;

  @Field(() => [String], { description: ENTRY_HASHES_DESCRIPTION })
  entryHashes: string[];

  @Field(() => [EntryPreviewFile], {
    description: "Per-file entry text; populated on dry runs only",
  })
  preview: EntryPreviewFile[];

  @Field(() => String, {
    nullable: true,
    description: COMMIT_SHA_DESCRIPTION,
  })
  commit?: string;

  @Field(() => Number)
  errorsBefore: number;

  @Field(() => Number)
  errorsAfter: number;

  @Field(() => [DirectiveTextError])
  newErrors: DirectiveTextError[];

  @Field(() => Boolean, {
    description:
      "True only when the write adds no bean-check error. A dry run returns the new errors instead of refusing, so gate on this, not on success.",
  })
  valid: boolean;
}

/** The `meta` field of every directive input: one set of options, one description. */
const DIRECTIVE_META_FIELD = {
  nullable: true,
  description: DIRECTIVE_META_DESCRIPTION,
} as const;

@InputType()
class LedgerAmountInput {
  @Field(() => String)
  number: string;

  @Field(() => String)
  currency: string;
}

@InputType()
class LedgerCostInput {
  @Field(() => String)
  number: string;

  @Field(() => String)
  currency: string;

  @Field(() => String, { nullable: true })
  date?: string;

  @Field(() => String, { nullable: true })
  label?: string;
}

@InputType()
class LedgerPostingInput {
  @Field(() => LedgerAmountInput, {
    nullable: true,
    description:
      "Posting amount; omit on at most one posting per transaction to elide it",
  })
  units?: LedgerAmountInput;

  @Field(() => String)
  account: string;

  @Field(() => LedgerAmountInput, {
    nullable: true,
    description: POSTING_PRICE_DESCRIPTION,
  })
  price?: LedgerAmountInput;

  @Field(() => LedgerAmountInput, {
    nullable: true,
    description: POSTING_TOTAL_PRICE_DESCRIPTION,
  })
  totalPrice?: LedgerAmountInput;

  // Twin (w23-routine/140): the service folds both spellings, refusing a split pair.
  @Field(() => LedgerAmountInput, {
    nullable: true,
    description: "Alias of totalPrice.",
  })
  total_price?: LedgerAmountInput;

  @Field(() => LedgerCostInput, {
    nullable: true,
    description: POSTING_COST_DESCRIPTION,
  })
  cost?: LedgerCostInput;

  @Field(() => String, { nullable: true })
  flag?: string;

  @Field(() => [String], {
    nullable: true,
    description: POSTING_TAGS_DESCRIPTION,
  })
  tags?: string[];

  @Field(() => [String], {
    nullable: true,
    description: POSTING_LINKS_DESCRIPTION,
  })
  links?: string[];

  @Field(() => GraphQLJSONObject, {
    nullable: true,
    description: POSTING_META_DESCRIPTION,
  })
  meta?: Record<string, string>;
}

@InputType()
class LedgerTransactionInput {
  @Field(() => String)
  date: string;

  @Field(() => String)
  flag: string;

  @Field(() => String, { nullable: true })
  payee?: string;

  @Field(() => String, { nullable: true })
  narration?: string;

  @Field(() => [LedgerPostingInput])
  postings: LedgerPostingInput[];

  @Field(() => [String], { nullable: true })
  tags?: string[];

  @Field(() => [String], { nullable: true })
  links?: string[];

  @Field(() => GraphQLJSONObject, DIRECTIVE_META_FIELD)
  meta?: Record<string, string>;
}

@InputType()
class LedgerCommodityInput {
  @Field(() => String)
  date: string;

  @Field(() => String)
  currency: string;

  @Field(() => GraphQLJSONObject, DIRECTIVE_META_FIELD)
  meta?: Record<string, string>;
}

@InputType()
class LedgerPriceInput {
  @Field(() => String)
  date: string;

  @Field(() => String)
  currency: string;

  @Field(() => LedgerAmountInput)
  amount: LedgerAmountInput;

  @Field(() => GraphQLJSONObject, DIRECTIVE_META_FIELD)
  meta?: Record<string, string>;
}

@InputType()
class LedgerNoteInput {
  @Field(() => String)
  date: string;

  @Field(() => String)
  content: string;

  @Field(() => String)
  account: string;

  @Field(() => GraphQLJSONObject, DIRECTIVE_META_FIELD)
  meta?: Record<string, string>;
}

@InputType()
class LedgerBalanceInput {
  @Field(() => String)
  date: string;

  @Field(() => String)
  account: string;

  @Field(() => LedgerAmountInput)
  amount: LedgerAmountInput;

  @Field(() => String, {
    nullable: true,
    description: BALANCE_TOLERANCE_DESCRIPTION,
  })
  tolerance?: string;

  @Field(() => GraphQLJSONObject, DIRECTIVE_META_FIELD)
  meta?: Record<string, string>;
}

@InputType()
class LedgerOpenInput {
  @Field(() => String)
  date: string;

  @Field(() => String)
  account: string;

  @Field(() => [String], {
    nullable: true,
    description: "Valid currencies for the account; omit for a bare open line",
  })
  currencies?: string[];

  @Field(() => BookingMethod, {
    nullable: true,
    description: OPEN_BOOKING_DESCRIPTION,
  })
  booking?: BookingMethod;

  @Field(() => GraphQLJSONObject, DIRECTIVE_META_FIELD)
  meta?: Record<string, string>;
}

@InputType()
class LedgerCloseInput {
  @Field(() => String)
  date: string;

  @Field(() => String)
  account: string;

  @Field(() => GraphQLJSONObject, DIRECTIVE_META_FIELD)
  meta?: Record<string, string>;
}

@InputType()
class LedgerPadInput {
  @Field(() => String)
  date: string;

  @Field(() => String)
  account: string;

  @Field(() => String, {
    nullable: true,
    description: PAD_SOURCE_DESCRIPTION,
  })
  sourceAccount?: string;

  // Twin (w23-routine/140): one of the two spellings is required; the service folds
  // both, refusing a split pair.
  @Field(() => String, {
    nullable: true,
    description: "Alias of sourceAccount. One of the two is required.",
  })
  source_account?: string;

  @Field(() => GraphQLJSONObject, DIRECTIVE_META_FIELD)
  meta?: Record<string, string>;
}

@InputType()
class LedgerDocumentInput {
  @Field(() => String)
  date: string;

  @Field(() => String)
  account: string;

  @Field(() => String)
  filename: string;

  @Field(() => [String], { nullable: true })
  tags?: string[];

  @Field(() => [String], { nullable: true })
  links?: string[];

  @Field(() => GraphQLJSONObject, DIRECTIVE_META_FIELD)
  meta?: Record<string, string>;
}

@InputType()
class LedgerBudgetInput {
  @Field(() => String)
  date: string;

  @Field(() => String)
  account: string;

  @Field(() => BudgetInterval)
  interval: BudgetInterval;

  @Field(() => LedgerAmountInput)
  amount: LedgerAmountInput;
}

@InputType()
class LedgerEventInput {
  @Field(() => String)
  date: string;

  @Field(() => String)
  type: string;

  @Field(() => String)
  description: string;

  @Field(() => GraphQLJSONObject, DIRECTIVE_META_FIELD)
  meta?: Record<string, string>;
}

/**
 * Polymorphic entry input. GraphQL has no input unions, so the payload is
 * modeled as a `type` discriminator plus one nullable field per directive type;
 * exactly the field matching `type` must be provided.
 */
@InputType()
class AddEntryInput {
  @Field(() => LedgerEntryType)
  type: LedgerEntryType;

  @Field(() => LedgerTransactionInput, { nullable: true })
  transaction?: LedgerTransactionInput;

  @Field(() => LedgerCommodityInput, { nullable: true })
  commodity?: LedgerCommodityInput;

  @Field(() => LedgerPriceInput, { nullable: true })
  price?: LedgerPriceInput;

  @Field(() => LedgerNoteInput, { nullable: true })
  note?: LedgerNoteInput;

  @Field(() => LedgerBalanceInput, { nullable: true })
  balance?: LedgerBalanceInput;

  @Field(() => LedgerOpenInput, { nullable: true })
  open?: LedgerOpenInput;

  @Field(() => LedgerCloseInput, { nullable: true })
  close?: LedgerCloseInput;

  @Field(() => LedgerPadInput, { nullable: true })
  pad?: LedgerPadInput;

  @Field(() => LedgerBudgetInput, { nullable: true })
  budget?: LedgerBudgetInput;

  @Field(() => LedgerDocumentInput, { nullable: true })
  document?: LedgerDocumentInput;

  @Field(() => LedgerEventInput, { nullable: true })
  event?: LedgerEventInput;
}

/** Map a GraphQL entry input onto the service's discriminated union. */
function toServiceEntry(input: AddEntryInput): LedgerEntryInput {
  switch (input.type) {
    case LedgerEntryType.TRANSACTION:
      // Metadata values are checked in the service, for every surface.
      return {
        type: "transaction",
        entry: requirePayload(input, input.transaction),
      };
    case LedgerEntryType.COMMODITY:
      return {
        type: "commodity",
        entry: requirePayload(input, input.commodity),
      };
    case LedgerEntryType.PRICE:
      return { type: "price", entry: requirePayload(input, input.price) };
    case LedgerEntryType.NOTE:
      return { type: "note", entry: requirePayload(input, input.note) };
    case LedgerEntryType.BALANCE:
      return { type: "balance", entry: requirePayload(input, input.balance) };
    case LedgerEntryType.OPEN:
      return { type: "open", entry: requirePayload(input, input.open) };
    case LedgerEntryType.CLOSE:
      return { type: "close", entry: requirePayload(input, input.close) };
    case LedgerEntryType.PAD:
      return { type: "pad", entry: requirePayload(input, input.pad) };
    case LedgerEntryType.BUDGET:
      return { type: "budget", entry: requirePayload(input, input.budget) };
    case LedgerEntryType.DOCUMENT:
      return { type: "document", entry: requirePayload(input, input.document) };
    case LedgerEntryType.EVENT:
      return { type: "event", entry: requirePayload(input, input.event) };
  }
}

/** Assert the payload field matching the entry's `type` was provided. */
function requirePayload<T>(input: AddEntryInput, payload: T | undefined): T {
  if (payload === undefined || payload === null) {
    throw new BadUserInputError(
      `Entry of type "${input.type}" is missing its "${input.type}" payload`,
    );
  }
  return payload;
}

/** One directive's landing place, or the file a preview would touch. */
@ObjectType()
class AppendedDirective {
  @Field(() => String) path!: string;
  @Field(() => Number, { description: "1-based line the directive landed on" })
  line!: number;
}

@ObjectType()
class DirectiveTextDiff {
  @Field(() => String) path!: string;
  @Field(() => String) diff!: string;
}

@ObjectType()
class DirectiveTextError {
  @Field(() => String) message!: string;
  @Field(() => String, { nullable: true }) source?: string;
  // MCP and REST carry the engine's code; so does GraphQL (w1/220).
  @Field(() => String, {
    nullable: true,
    description: "The engine's stable error code, such as E3001",
  })
  code?: string;
  @Field(() => String, {
    nullable: true,
    description:
      "What to do about the error, where the ledger can tell, such as the date for a statement's closing balance",
  })
  hint?: string;
}

/** What appending Beancount text did, or would do (w2/m28:t005). */
@ObjectType()
class AppendDirectiveTextResponse {
  @Field(() => Boolean) success!: boolean;
  @Field(() => String) message!: string;
  @Field(() => Boolean) dryRun!: boolean;
  @Field(() => Number, { description: "Directives parsed out of the text" })
  count!: number;
  @Field(() => [AppendedDirective]) wrote!: AppendedDirective[];
  @Field(() => [String], { description: ENTRY_HASHES_DESCRIPTION })
  entryHashes!: string[];
  @Field(() => [DirectiveTextDiff], {
    description: "Unified diff per touched file; populated on dry runs only",
  })
  diff!: DirectiveTextDiff[];
  @Field(() => Number) errorsBefore!: number;
  @Field(() => Number) errorsAfter!: number;
  @Field(() => [DirectiveTextError]) newErrors!: DirectiveTextError[];
  @Field(() => Boolean, {
    description:
      "True only when the write adds no bean-check error. A dry run returns the new errors instead of refusing, so gate on this, not on success.",
  })
  valid!: boolean;
  @Field(() => [String], {
    description:
      "Files whose directives were not in date order, so these were appended at the end",
  })
  appendedUnsorted!: string[];
  @Field(() => String, {
    nullable: true,
    description: COMMIT_SHA_DESCRIPTION,
  })
  commit?: string;
}

@Resolver()
export class LedgerEntryMutationResolver {
  constructor(private readonly ledgerEntry: ILedgerEntryService) {}

  @Authenticated()
  @Mutation(() => AddLedgerEntryResponse, {
    description: "Add one or more entries to a specific ledger (atomic)",
  })
  async bulkEntries(
    @Arg("ledgerId", () => String) ledgerId: string,
    @Arg("entries", () => [AddEntryInput]) entries: AddEntryInput[],
    @Ctx() ctx: IContext,
    @Arg("allowInvalid", () => Boolean, {
      nullable: true,
      description:
        "Record entries deliberately even when they are unbalanced (UNBALANCED) or would add bean-check errors such as a second open for an open account (VALIDATION_FAILED), instead of refusing them",
    })
    allowInvalid?: boolean,
    // Twin (w23-routine/m9/t003): no surface spells it `allow_invalid` yet.
    @Arg("allow_invalid", () => Boolean, {
      nullable: true,
      description: "Alias of allowInvalid.",
    })
    allow_invalid?: boolean,
    @Arg("dryRun", () => Boolean, {
      nullable: true,
      description: PREVIEW_FLAG_DESCRIPTION,
    })
    dryRun?: boolean,
    @Arg("dry_run", () => Boolean, {
      nullable: true,
      description: "Alias of dryRun, as MCP spells it.",
    })
    dry_run?: boolean,
    @RequestIdArg()
    requestId?: string,
  ): Promise<AddLedgerEntryResponse> {
    const { ledgerOwner, ledgerName } = parseLedgerId(ledgerId);
    const result = await this.ledgerEntry.addBulkEntries(
      ctx.getCurrentIdentity(),
      ledgerOwner,
      ledgerName,
      entries.map(toServiceEntry),
      ctx.platform,
      resolveFlagAlias(
        { primary: allow_invalid, legacy: allowInvalid },
        ALLOW_INVALID_NAMES,
      ),
      resolveFlagAlias({ primary: dry_run, legacy: dryRun }, DRY_RUN_NAMES),
      requestId,
    );
    return {
      ...result,
      entryHashes: result.entryHashes ?? [],
      preview: result.preview ?? [],
      errorsBefore: result.validation.errorsBefore,
      errorsAfter: result.validation.errorsAfter,
      newErrors: result.validation.newErrors,
      valid: result.validation.valid,
    };
  }

  @Authenticated()
  @Mutation(() => AppendDirectiveTextResponse, {
    description:
      "Append Beancount directive text to a ledger, routed by type and date and inserted in date order",
  })
  async appendLedgerText(
    @Arg("ledgerId", () => String) ledgerId: string,
    @Arg("text", () => String, {
      description:
        "Beancount directive text, with a transaction's postings indented beneath it",
    })
    text: string,
    @Ctx() ctx: IContext,
    @Arg("path", () => String, {
      nullable: true,
      description:
        "Target file; omitted, each directive routes to the file the ledger's own options assign it",
    })
    path?: string,
    @Arg("dryRun", () => Boolean, {
      nullable: true,
      description:
        "Run every check and return the diff and projected errors without committing",
    })
    dryRun?: boolean,
    @Arg("dry_run", () => Boolean, {
      nullable: true,
      description: "Alias of dryRun, as MCP spells it.",
    })
    dry_run?: boolean,
    @Arg("allowInvalid", () => Boolean, {
      nullable: true,
      description: "Commit even when the text introduces new bean-check errors",
    })
    allowInvalid?: boolean,
    // Twin (w23-routine/m9/t003): no surface spells it `allow_invalid` yet.
    @Arg("allow_invalid", () => Boolean, {
      nullable: true,
      description: "Alias of allowInvalid.",
    })
    allow_invalid?: boolean,
    @RequestIdArg()
    requestId?: string,
  ): Promise<AppendDirectiveTextResponse> {
    const { ledgerOwner, ledgerName } = parseLedgerId(ledgerId);
    const result = await this.ledgerEntry.appendDirectiveText(
      ctx.getCurrentIdentity(),
      ledgerOwner,
      ledgerName,
      {
        text,
        path: path ?? undefined,
        dryRun: resolveFlagAlias(
          { primary: dry_run, legacy: dryRun },
          DRY_RUN_NAMES,
        ),
        allowInvalid: resolveFlagAlias(
          { primary: allow_invalid, legacy: allowInvalid },
          ALLOW_INVALID_NAMES,
        ),
      },
      requestId,
    );
    return {
      ...result,
      wrote: [...result.wrote],
      entryHashes: [...result.entryHashes],
      diff: [...result.diff],
      newErrors: [...result.newErrors],
      appendedUnsorted: [...result.appendedUnsorted],
    };
  }
}
