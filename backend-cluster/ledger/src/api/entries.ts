import Router from "@koa/router";
import BigNumber from "bignumber.js";
import {
  authMiddleware,
  giteaClientForRequest,
  directiveLimitExempt,
} from "@/server/auth";
import { successResponse } from "@/server/envelope";
import { checkLedgerLimitsForFileChanges } from "@/core/ledger-limits";
import {
  decimalNumberRefusal,
  entryInputToText,
} from "@/foundation/rustledger";
import type { LedgerEntryInput } from "@/foundation/ledger-api-types/ledger-entry-input";
import { BadUserInputError, UnbalancedTransactionError } from "@/shared/errors";
import { ledgerIdOf, servicesForRequest } from "./service-context";
import {
  atLinesBeforeEdits,
  lineBeforeEdits,
  projectNewLedgerErrors,
  refuseProjectedErrors,
  type LineEdit,
} from "@/features/ledger/utils/new-ledger-errors";
import { tradesWithinADay } from "@/features/ledger/utils/trading-order";
import { IMBALANCE_CAUSES } from "@/features/ledger/utils/entry-errors";
import { quoteOpenAcross } from "@/foundation/rustledger/stray-quotes";
import {
  checkTransactionBalance,
  type BalancePosting,
} from "@/features/ledger/utils/transaction-balance";
import {
  scanInferredToleranceDefaults,
  scanInferToleranceFromCost,
  scanToleranceMultiplier,
} from "@/foundation/rustledger/tolerance-options";
import { changeExistingFiles } from "./files";
import { readBase } from "./read-base";
import { inCommitTurn, ledgerHead } from "@/features/gitea/utils/commit-turn";
import { findLandedCommit } from "@/features/gitea/utils/landed-commit";
import type { ContentsResponse } from "@/features/gitea/client/gitea-api";
import {
  assertPortableRepoPath,
  assertSafeRepoPath,
  toSafeRepoUrlPath,
} from "@/shared/safe-repo-path";
import { addEntriesCommitMessage } from "@/features/ledger/utils/commit-message";
import {
  assertEntryTokens,
  assertNoControlCharacters,
  isSingleDirective,
} from "@/features/ledger/utils/entry-tokens";
import {
  DEFAULT_ENTRY_POINT,
  type ReplacedSourceRange,
} from "@/foundation/rustledger";
import {
  addIncludes,
  assertLiteralIncludePath,
} from "@/features/ledger/utils/routed-includes";
import { appendBlocks } from "@/features/ledger/utils/line-ending";
import { logger } from "@/shared/logger";

const log = logger.child({ module: "entries-api" });

/**
 * A file's text, or a refusal when its bytes are not valid UTF-8: decoding
 * leniently turned each undecodable byte into U+FFFD and wrote that back, and
 * the "is not UTF-8" error the file showed vanished with it (w21/679).
 */
function decodeUtf8Strictly(base64: string, path: string): string {
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
      Buffer.from(base64, "base64"),
    );
  } catch {
    throw new BadUserInputError(
      `${path} is not valid UTF-8 text, so adding to it would replace the bytes that cannot be decoded; re-save it as UTF-8 first`,
    );
  }
}

const newlines = (text: string) => text.split("\n").length - 1;

/** Where the 0-based line `line` of `text` starts. */
function lineOffset(text: string, line: number): number {
  let offset = 0;
  for (let index = 0; index < line && offset !== -1; index += 1) {
    offset = text.indexOf("\n", offset);
    if (offset !== -1) offset += 1;
  }
  return offset === -1 ? text.length : offset;
}

/**
 * The hashes the committed entries now carry, in request order, so a caller
 * can read, edit or delete what it just wrote (w23-routine/060). Best-effort: the
 * commit has landed, so a failed parse costs the hashes, not the write — and
 * a partial list would not say which hash is which entry's.
 */
async function writtenEntryHashes(
  data: ReturnType<typeof servicesForRequest>["data"],
  ledger: { ledgerId: string; ref?: string },
  overlays: { path: string; content: string }[],
  ranges: ReplacedSourceRange[],
): Promise<string[]> {
  try {
    const ids = await data.projectedEntryIds({
      ...ledger,
      userId: undefined,
      overlays,
      ranges,
      enforceInputLimits: false,
    });
    return ids.every((id): id is string => id !== null) ? ids : [];
  } catch (error) {
    log.warn("could not resolve the hashes of committed entries", {
      ledgerId: ledger.ledgerId,
      error: error instanceof Error ? error.message : String(error),
    });
    return [];
  }
}

/**
 * Refuse a write whose entries the reparsed ledger would not contain. They sit
 * after text the parser cannot get past, so the ledger would never read them
 * and the caller would still be told they were saved (w21/682). An engine that
 * cannot answer is not a reason to refuse.
 */
async function assertEntriesAreRead(
  data: ReturnType<typeof servicesForRequest>["data"],
  ledger: { ledgerId: string; ref?: string },
  updates: { path: string; content: string }[],
  ranges: ReplacedSourceRange[],
): Promise<void> {
  let ids: (string | null)[];
  try {
    ids = await data.projectedEntryIds({
      ...ledger,
      userId: undefined,
      overlays: updates.map(({ path, content }) => ({ path, content })),
      ranges,
      enforceInputLimits: false,
    });
  } catch {
    return;
  }
  if (ids.every((id) => id !== null)) return;
  throw new BadUserInputError(
    "The ledger would not read what is added: an earlier line in the file (such as a note with an unclosed quote) swallows it. Fix that line first.",
  );
}

/** At most this many characters of a line are quoted back in a refusal. */
const EXCERPT_LENGTH = 40;

/**
 * Refuse text that a `"` above it would take into a string (w31-routine/282).
 * `written` is a file's text with what the write adds from `from` on: the
 * entries, or the entry point's include lines. A quote no later one in the
 * file closes, as a half-typed `note` leaves, is an invalid token to
 * Beancount, which reads the lines below as usual; the first quote the added
 * text holds closes it instead, and every line between is the string's text,
 * so no entry there is booked and no include loads. No flag makes the ledger
 * read them, so a preview and `allowInvalid` are refused too, naming the line
 * to fix rather than the invalid tokens the added words become. `edits` are
 * the lines the write put above `from`, the entry point's include lines.
 */
function refuseTakenIntoString(
  path: string,
  written: string,
  from: number,
  edits: readonly LineEdit[],
): void {
  const quote = quoteOpenAcross(written, from);
  if (quote === undefined) return;
  const index = newlines(written.slice(0, quote));
  const lineEnd = written.indexOf("\n", quote);
  const opening = [
    ...written.slice(quote, lineEnd === -1 ? undefined : lineEnd).trimEnd(),
  ];
  const excerpt =
    opening.length > EXCERPT_LENGTH
      ? `${opening.slice(0, EXCERPT_LENGTH).join("").trimEnd()}…`
      : opening.join("");
  const line = (lineBeforeEdits(index, edits) ?? index) + 1;
  throw new BadUserInputError(
    `${path}:${line} opens a string no later quote closes (\`${excerpt}\`): Beancount would read what is added below it as part of that string, so the ledger would never see it. Close or escape that quote first.`,
  );
}

/**
 * Wire shape (Python `EntryAddBulkEntriesRequest`): a discriminated union of
 * `{type, item, filename?}` rows plus a request-level default `filename`.
 * File routing is the PYTHON rule — `entry.filename ?? request.filename ??
 * "main.bean"` — not the donor service's bcio-option routing (that rule lives
 * client-side in backend-v2, which sends explicit filenames here).
 *
 * Known input gaps vs the full Python union (documented, engine-side):
 * `custom`/`document` items are not mapped by `toDirective` yet;
 * backend-v2 never sends them on this wire.
 */
interface BulkEntryWire {
  type: string;
  item: Record<string, unknown>;
  filename?: string | null;
}

/** A file the bulk write creates beside its entries: a path and base64 bytes. */
interface BulkAttachment {
  path: string;
  content: string;
}

/**
 * The files to create in the entries' own commit, such as the receipt their
 * `document` names. Stored in a commit of its own, the receipt outlived an
 * undo of the entries' commit, unreferenced (w31-routine/430). Each path is a
 * new file's, so it must work on every checkout, as a created file's does
 * (w23-routine/054), and may not be a file the entries are written to.
 */
function readAttachments(
  raw: unknown,
  entryFiles: ReadonlySet<string>,
): BulkAttachment[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) {
    throw new BadUserInputError(
      "attachments must be a list of paths and base64 contents",
      "attachments",
    );
  }
  const seen = new Set<string>();
  return raw.map((attachment: unknown, index) => {
    const field = `attachments[${index}]`;
    const { path, content } = (attachment ?? {}) as Record<string, unknown>;
    assertPortableRepoPath(path, `${field}.path`);
    if (typeof content !== "string") {
      throw new BadUserInputError(
        `${field}.content must be base64 text`,
        `${field}.content`,
      );
    }
    const taken = seen.has(path as string)
      ? "another attachment's path"
      : entryFiles.has(path as string)
        ? "a file the entries are written to"
        : undefined;
    if (taken) {
      throw new BadUserInputError(
        `${field}.path ${JSON.stringify(path)} is ${taken}`,
        `${field}.path`,
      );
    }
    seen.add(path as string);
    return { path: path as string, content };
  });
}

function toEngineInput(row: BulkEntryWire): LedgerEntryInput {
  if (row.type === "note") {
    const { comment, ...rest } = row.item as { comment?: string };
    return {
      type: "note",
      entry: { ...rest, content: comment ?? "" },
    } as LedgerEntryInput;
  }
  return { type: row.type, entry: row.item } as LedgerEntryInput;
}

/**
 * Every amount a wire row carries, with the field path a refusal names.
 * Transactions carry posting units, prices, costs, and total prices;
 * balance, price and budget an `amount`; balance may carry a
 * bare-decimal `tolerance`; custom values may carry a number or an amount.
 */
function rowNumbers(row: BulkEntryWire): Array<[string, unknown]> {
  const item = (row.item ?? {}) as Record<string, unknown>;
  const numbers: Array<[string, unknown]> = [];
  const add = (path: string, holder: unknown) => {
    if (holder && typeof holder === "object" && "number" in holder) {
      numbers.push([path, (holder as { number: unknown }).number]);
    }
  };
  if (Array.isArray(item.postings)) {
    item.postings.forEach((posting: Record<string, unknown>, index) => {
      add(`postings[${index}].units.number`, posting?.units);
      add(`postings[${index}].price.number`, posting?.price);
      add(`postings[${index}].cost.number`, posting?.cost);
      add(`postings[${index}].totalPrice.number`, posting?.totalPrice);
    });
  }
  add("amount.number", item.amount);
  // A balance tolerance is a bare decimal, not an amount object (w23-routine/m6/t009).
  if (item.tolerance !== undefined) {
    numbers.push(["tolerance", item.tolerance]);
  }
  if (Array.isArray(item.values)) {
    item.values.forEach((value: Record<string, unknown>, index) => {
      if (value?.kind === "number") {
        numbers.push([`values[${index}].value`, value.value]);
      } else if (value?.kind === "amount") {
        numbers.push([`values[${index}].number`, value.number]);
      }
    });
  }
  return numbers;
}

/**
 * Refuse any amount that is not a plain decimal before a file is read. Left
 * alone, a posting like `(12.50)` failed deep in the balance check as a 500 —
 * reported upstream as "service unavailable, retry" — and a balance, price or
 * budget amount like `abc` was committed as unparseable text.
 */
function assertDecimalAmounts(rows: BulkEntryWire[]): void {
  rows.forEach((row, idx) => {
    for (const [field, value] of rowNumbers(row)) {
      const refusal = decimalNumberRefusal(value);
      if (refusal) {
        throw new BadUserInputError(
          `entry ${idx}: ${field} ${JSON.stringify(value)} ${refusal}`,
        );
      }
    }
  });
}

/**
 * Refuse a negative price or total price before a file is read, naming the
 * posting: Beancount's parser refuses one (`Negative prices are not allowed`),
 * and the engine weighed `10 EUR @ -1.10 USD` as -11.00 USD, so a sign typo
 * read as money received on both legs (w31-routine/120). Zero, `-0` included, is a
 * price stock accepts.
 */
function assertNonNegativePrices(rows: BulkEntryWire[]): void {
  rows.forEach((row, idx) => {
    for (const [field, value] of rowNumbers(row)) {
      if (!/\.(?:price|totalPrice)\.number$/u.test(field)) continue;
      if (new BigNumber(String(value)).isLessThan(0)) {
        throw new BadUserInputError(
          `entry ${idx}: ${field} ${JSON.stringify(value)} is negative; Beancount allows no negative price, so write the rate as a positive number and put any sign on the units`,
          field,
        );
      }
    }
  });
}

/**
 * Refuse a posting whose cost and price are in two currencies before a file is
 * read, naming the posting: Beancount's parser refuses one (`Cost and price
 * currencies must match`), and the engine booked `{100.00 USD} @ 90.00 EUR`
 * clean (w31-routine/148).
 */
function assertCostPriceCurrencies(rows: BulkEntryWire[]): void {
  rows.forEach((row, idx) => {
    const postings = (row.item as { postings?: unknown } | undefined)?.postings;
    if (!Array.isArray(postings)) return;
    postings.forEach((posting: Record<string, unknown> | null, index) => {
      const currencyOf = (key: string) => {
        const amount = posting?.[key] as { currency?: unknown } | undefined;
        return typeof amount?.currency === "string" ? amount.currency : null;
      };
      const cost = currencyOf("cost");
      if (cost === null) return;
      for (const key of ["price", "totalPrice"]) {
        const price = currencyOf(key);
        if (price === null || price === cost) continue;
        throw new BadUserInputError(
          `entry ${idx}: postings[${index}].${key}.currency ${JSON.stringify(price)} differs from postings[${index}].cost.currency ${JSON.stringify(cost)}; Beancount requires a cost and a price in the same currency`,
          `postings[${index}].${key}.currency`,
        );
      }
    });
  });
}

/**
 * Whether an entry's imbalance might come from a price in the currency of its
 * posting's own units, or from a posting that names no lot: it trades one
 * commodity for another, and only the ledger knows which of them its accounts
 * hold at cost.
 */
const mayMisprice = (postings: readonly BalancePosting[]): boolean =>
  postings.some(({ units, cost, price, totalPrice }) =>
    [cost, price, totalPrice].some(
      (rate) => rate && rate.currency === units?.currency,
    ),
  ) ||
  new Set(
    postings.flatMap(({ units, cost }) =>
      units && !cost ? [units.currency] : [],
    ),
  ).size > 1;

export function setEntriesHandler(router: Router): void {
  // operationId: addBulkEntries — POST /entries/{o}/{r}/bulk →
  // success({entry_hashes})
  router.post(
    "/entries/:owner/:repo_name/bulk",
    authMiddleware,
    async (ctx) => {
      const { owner, repo_name: repoName } = ctx.params;
      const body = (ctx.request.body ?? {}) as {
        entries?: BulkEntryWire[];
        filename?: string | null;
        allowInvalid?: boolean | null;
        /** Run every check, commit nothing (w23-routine/058). */
        dryRun?: boolean | null;
        /** Files created in the entries' commit (w31-routine/430). */
        attachments?: unknown;
        /** The commit to work the write out on (w23-routine/548). */
        base?: unknown;
        /** Judge a posting that names no lot as an error (w31-routine/797). */
        checkLots?: boolean | null;
      };
      const defaultFilename = body.filename || "main.bean";
      const allowInvalid = body.allowInvalid === true;
      const dryRun = body.dryRun === true;
      const checkLots = body.checkLots === true;
      const base = readBase(body.base);
      const rows = body.entries ?? [];
      if (rows.length === 0) {
        throw new BadUserInputError(
          "entries must contain at least one entry",
          "entries",
        );
      }
      assertDecimalAmounts(rows);
      assertNonNegativePrices(rows);
      assertCostPriceCurrencies(rows);
      assertEntryTokens(rows);
      assertNoControlCharacters(rows);
      const attachments = readAttachments(
        body.attachments,
        new Set(rows.map((row) => row.filename || defaultFilename)),
      );

      const client = giteaClientForRequest(ctx);

      // Current text and sha by path: each file the write touches, and the
      // entry point once a check below reads it. A file that is not there is
      // empty and has no sha: the entries' own commit creates it, so undoing
      // that commit removes it again (w31-routine/789).
      const currentContents = new Map<
        string,
        { current: string; sha?: string }
      >();
      const readFile = async (target: string) => {
        const safeUrlPath = toSafeRepoUrlPath(target, "filename");
        let file: ContentsResponse | null = null;
        try {
          const res = await client.repos.repoGetContents(
            owner,
            repoName,
            safeUrlPath,
            { ref: base },
          );
          const data = res.data as ContentsResponse | ContentsResponse[] | null;
          file = data === null || Array.isArray(data) ? null : data;
        } catch (err) {
          if ((err as { status?: number }).status !== 404) throw err;
        }
        if (file === null) return { current: "" };
        return {
          current: decodeUtf8Strictly(file.content ?? "", target),
          sha: file.sha as string,
        };
      };
      for (const [idx, row] of rows.entries()) {
        const target = row.filename || defaultFilename;
        assertSafeRepoPath(target, `entries[${idx}].filename`);
        if (currentContents.has(target)) continue;
        const file = await readFile(target);
        // A new file's name has to work on every checkout (w23-routine/054).
        if (file.sha === undefined) {
          assertPortableRepoPath(target, `entries[${idx}].filename`);
        }
        currentContents.set(target, file);
      }

      // Like Beancount, refuse a transaction whose residual is outside the
      // ledger's tolerance — unless the caller records the imbalance
      // deliberately with `allowInvalid`. One posting per transaction may omit
      // its amount: the residual interpolates it, or with none left the parse
      // drops it as stock does, and the posting renders elided, as written.
      // A sale that names no lot is out by the gain typed beside it, and an
      // amount priced in its own currency by that price. The lot or the price
      // is what to fix: the refusal of either waits for the check below.
      let unbalanced: UnbalancedTransactionError | undefined;
      if (!allowInvalid) {
        // Both engines honor an `option` only in the entry point, so the
        // tolerance comes from main.bean alone — read even when no entry goes
        // there, since a routed target holds no option the engine reads
        // (w31-routine/103). The include step below reuses the read.
        const entry =
          currentContents.get(DEFAULT_ENTRY_POINT) ??
          (await readFile(DEFAULT_ENTRY_POINT));
        currentContents.set(DEFAULT_ENTRY_POINT, entry);
        const toleranceDefaults = scanInferredToleranceDefaults([
          entry.current,
        ]);
        // Both engines honor the tolerance options only in the entry point,
        // so they are read from main.bean alone, like the defaults above.
        const toleranceMultiplier = scanToleranceMultiplier([entry.current]);
        const inferToleranceFromCost = scanInferToleranceFromCost([
          entry.current,
        ]);
        rows.forEach((row, idx) => {
          if (row.type !== "transaction") return;
          const postings = (row.item as { postings?: unknown } | null)
            ?.postings;
          if (!Array.isArray(postings)) return;
          const check = checkTransactionBalance(
            postings as BalancePosting[],
            toleranceDefaults,
            {
              multiplier: toleranceMultiplier,
              fromCost: inferToleranceFromCost,
              // Stock may book a sale at cost at the lot's units, which only
              // the parse below sees (w31-routine/233).
              lotsUnseen: true,
            },
          );
          if (check.ok) return;
          if (check.value.kind === "unbalanced") {
            const refusal = new UnbalancedTransactionError(
              `entry ${idx}: ${check.value.message}`,
              { residual: check.value.residuals.join(", "), entry: idx },
            );
            if (!checkLots || !mayMisprice(postings)) throw refusal;
            unbalanced ??= refusal;
            return;
          }
          throw new BadUserInputError(`entry ${idx}: ${check.value.message}`);
        });
      }

      const { data } = servicesForRequest(ctx);
      const ledger = { ledgerId: ledgerIdOf(ctx), ref: base };
      // Fava's insert_entry aligns a new entry to the ledger's
      // `currency-column`, as the editor does (w3-routine/691), and indents
      // it the ledger's `indent` deep (w31-routine/424).
      const { currency_column: currencyColumn, indent } =
        await data.getFavaOptions({
          ...ledger,
          userId: undefined,
        });

      // Build each entry's text (Python: build_directive → 400 "entry {idx}: {e}")
      const entries = rows.map((row, idx) => {
        const input = toEngineInput(row);
        let text: string;
        try {
          text = entryInputToText(input, currencyColumn, indent);
        } catch (err) {
          throw new BadUserInputError(
            `entry ${idx}: ${(err as Error).message}`,
          );
        }
        // One entry in, one directive out — whatever the token rules miss.
        if (!isSingleDirective(text)) {
          throw new BadUserInputError(
            `entry ${idx}: renders as more than one directive`,
          );
        }
        const target = row.filename || defaultFilename;
        assertSafeRepoPath(target, `entries[${idx}].filename`);
        return { index: idx, target, input, text };
      });

      /** The files the write touches, without its entries. */
      const currentOverlays = () =>
        [...currentContents].map(([path, { current }]) => ({
          path,
          content: Buffer.from(current, "utf8").toString("base64"),
        }));
      // Routing can reach a file nothing includes — a new year's file under
      // per-year includes — whose entries would commit unseen by any report.
      // The entry point gains the include in the same commit, ahead of any
      // entry text, so the check below loads it too (w23-routine/062).
      const loaded = new Set(
        await data.projectedSourceFiles({
          ...ledger,
          userId: undefined,
          overlays: currentOverlays(),
          enforceInputLimits: false,
        }),
      );
      const included = [...new Set(entries.map(({ target }) => target))].filter(
        (path) => !loaded.has(path),
      );
      // Each file's line edits. An include line goes in above the entry
      // point's entries, which moves every error below it (w31-routine/116).
      // The entries go at the end of each file, which moves no error, but the
      // file has no line yet for an error in one (w23-routine/431).
      const lineEdits = new Map<string, LineEdit[]>();
      if (included.length > 0) {
        for (const path of included) {
          assertLiteralIncludePath(path, "filename");
        }
        const entry =
          currentContents.get(DEFAULT_ENTRY_POINT) ??
          (await readFile(DEFAULT_ENTRY_POINT));
        currentContents.set(DEFAULT_ENTRY_POINT, {
          ...entry,
          current: addIncludes(
            entry.current,
            included,
            "filename",
            (start, lines) =>
              lineEdits.set(DEFAULT_ENTRY_POINT, [
                { start, end: start, lines },
              ]),
          ),
        });
        // With no include to follow, they go at the file's end, where a
        // quote left open above would take them in.
        const written = currentContents.get(DEFAULT_ENTRY_POINT)!.current;
        for (const { start } of lineEdits.get(DEFAULT_ENTRY_POINT) ?? []) {
          refuseTakenIntoString(
            DEFAULT_ENTRY_POINT,
            written,
            lineOffset(written, start),
            [],
          );
        }
      }

      // Each file with its entries added in the order of `written`.
      const writeOut = (written: typeof entries) => {
        const updates: Array<{ path: string; content: string; sha?: string }> =
          [];
        // Where each row's text lands, to find its hash once committed.
        const ranges: ReplacedSourceRange[] = [];
        // Per-file appended text for a dry run's preview (w23-routine/m7/t002).
        const preview: Array<{ path: string; text: string }> = [];
        const edits = new Map(lineEdits);
        const byFile = Map.groupBy(written, ({ target }) => target);
        for (const [path, added] of byFile) {
          const cached = currentContents.get(path)!;
          // Fava's insert_entry: one blank line before each entry and a single
          // newline at the end of the file (w5/1260), isolated from any open
          // pushtag/pushmeta scope at EOF (w31-routine/570).
          const appended = appendBlocks(
            cached.current,
            added.map(({ text }) => text),
            added.map(({ index }) =>
              rows.length === 1
                ? `in the entry being added to ${path}`
                : `in entry ${index} being added to ${path}`,
            ),
          );
          added.forEach(({ index }, position) => {
            ranges[index] = { file: path, ...appended.blocks[position]! };
          });
          const above = lineEdits.get(path) ?? [];
          refuseTakenIntoString(path, appended.text, appended.from, above);
          edits.set(path, [...above, ...appended.edits]);
          preview.push({ path, text: appended.preview });
          updates.push({
            path,
            content: Buffer.from(appended.text, "utf8").toString("base64"),
            sha: cached.sha,
          });
        }
        const entryPoint = currentContents.get(DEFAULT_ENTRY_POINT);
        if (
          included.length > 0 &&
          entryPoint &&
          !byFile.has(DEFAULT_ENTRY_POINT)
        ) {
          updates.push({
            path: DEFAULT_ENTRY_POINT,
            content: Buffer.from(entryPoint.current, "utf8").toString("base64"),
            sha: entryPoint.sha,
          });
        }
        return { updates, ranges, preview, edits };
      };
      // Check the projection, then commit — the text-append route's order
      // (w0/m2). A second `open` for an open account, or a balance against
      // an unopened one, used to be committed and only surfaced later as a
      // ledger error. `allowInvalid` records such entries deliberately.
      // The check always runs: the flag suppresses only the refusal, and
      // the projection is reported on the response either way (w23-routine/161).
      const check = async (written: ReturnType<typeof writeOut>) => ({
        ...written,
        after: await data.checkProjectedErrors({
          ...ledger,
          userId: undefined,
          overlays: written.updates,
          enforceInputLimits: false,
          // A `document` naming an attachment finds it, as the commit's tree will.
          addedFiles: attachments.map(({ path }) => path),
          ...(checkLots && { written: written.ranges }),
        }),
      });

      // A day's entries book in the order of their lines, and a broker lists
      // the newest first: a sale sent above its purchase goes below it
      // (w31-routine/798).
      const asSent = writeOut(entries);
      const added = entries.map(({ input }, idx) => ({
        input,
        ...asSent.ranges[idx]!,
      }));
      const order = tradesWithinADay(added)
        ? await data.tradingOrder({
            ...ledger,
            userId: undefined,
            overlays: currentOverlays(),
            added,
            enforceInputLimits: false,
          })
        : undefined;
      let checked = await check(
        order ? writeOut(order.map((idx) => entries[idx]!)) : asSent,
      );
      // No write that the ledger takes as it was sent is refused for its order.
      if (order && checked.after.length > 0) {
        const sent = await check(asSent);
        if (sent.after.length < checked.after.length) checked = sent;
      }
      const { updates, ranges, preview, edits, after } = checked;

      // The caller sent this write on this `base` before and never heard what
      // became of it, and asks with a dry run. The files on `base` give the
      // same bytes again, so the commit that wrote them is this write's
      // (w23-routine/548).
      const landed =
        dryRun && base
          ? await findLandedCommit(
              client,
              owner,
              repoName,
              updates.map(({ path, content, sha }) => ({
                path,
                contentBase64: content,
                sha,
              })),
              base,
            )
          : undefined;

      if (
        unbalanced &&
        !after.some(({ code }) => code && IMBALANCE_CAUSES.has(code))
      ) {
        throw unbalanced;
      }
      const projection = await projectNewLedgerErrors(after, () =>
        data.getErrors({ ...ledger, userId: undefined }),
      );
      // A refusal and a preview name the line the reader has (w31-routine/116).
      const current = atLinesBeforeEdits(projection, edits);
      if (!allowInvalid) {
        refuseProjectedErrors(projection, "add", edits);
        // A parse error already in the file can keep out what is written
        // after it, and the same message at another line counts as nothing
        // new: look for the entries themselves (w21/682). An unclosed quote
        // above them is refused by name before any check (w31-routine/282).
        if (after.length > 0) {
          await assertEntriesAreRead(data, ledger, updates, ranges);
        }
      }
      // An attachment counts as a created file does: its bytes count toward
      // the ledger's size, and only a `.bean` one adds directives.
      if (!landed) {
        await checkLedgerLimitsForFileChanges(
          client,
          owner,
          repoName,
          Object.fromEntries(
            [...updates, ...attachments].map((u) => [u.path, u.content]),
          ),
          { exempt: directiveLimitExempt(ctx) },
        );
      }
      // A caller that has to do something irreversible first — store a
      // receipt — asks whether the entries would be accepted, so a refusal
      // leaves nothing behind (w23-routine/058).
      if (dryRun && !landed) {
        ctx.body = successResponse({
          entry_hashes: [],
          included_files: included,
          preview,
          errors_before: current.errorsBefore,
          errors_after: current.errorsAfter,
          new_errors: current.newErrors,
        });
        return;
      }
      // A commit that lost a race to a concurrent write fails with a status
      // the classifier may not know: settle it from the files' content, so
      // the loser reads as 409 CONFLICT (re-read and retry), never as an
      // outage, and a commit that landed is never reported as failed (w23-routine/072).
      const message = addEntriesCommitMessage(
        rows.length,
        entries.map(({ text }) => text),
      );
      // The attachments are created in the entries' commit, so one revert
      // undoes both, and a refused or failed write stores neither
      // (w31-routine/430).
      const { commit } = landed
        ? { commit: landed }
        : await inCommitTurn(owner, repoName, async () =>
            changeExistingFiles(
              client,
              owner,
              repoName,
              {
                files: [],
                message:
                  attachments.length > 0
                    ? `${message} with ${attachments.map(({ path }) => path).join(", ")}`
                    : message,
              },
              [
                ...updates.map(({ path, content, sha }) =>
                  sha === undefined
                    ? { operation: "create" as const, path, content }
                    : { operation: "update" as const, path, content, sha },
                ),
                ...attachments.map(({ path, content }) => ({
                  operation: "create" as const,
                  path,
                  content,
                })),
              ],
              { head: await ledgerHead(client, owner, repoName) },
            ),
          );
      ctx.body = successResponse({
        entry_hashes: await writtenEntryHashes(
          data,
          ledger,
          updates.map(({ path, content }) => ({ path, content })),
          ranges,
        ),
        included_files: included,
        errors_before: projection.errorsBefore,
        errors_after: projection.errorsAfter,
        new_errors: projection.newErrors,
        ...(commit ? { commit } : {}),
      });
    },
  );
}
