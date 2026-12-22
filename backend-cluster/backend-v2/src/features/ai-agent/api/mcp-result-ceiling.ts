import { splitLines } from "@/shared/unified-diff";
import {
  CUT_AT_CEILING as CEILING,
  CUT_AT_RESULT_CEILING,
  leadingItemsWithin,
  MAX_TOOL_RESULT_BYTES,
  serializedBytes,
} from "../utils/result-ceiling";
import { renderErrorText, type McpErrorEnvelope } from "./mcp-errors";

/**
 * Write results and their refusals under the ceiling every MCP result shares
 * (w31-routine/633).
 *
 * A write's bulk grows with its input: a 1,000-entry `addLedgerEntries`
 * preview was 172 KB, a 3,000-line `updateLedgerFiles` diff 112 KB, and a
 * commit refused for 400 new errors 107 KB, past the limit at which a host
 * cuts or refuses a tool result before the agent reads its verdict. The
 * verdict (`validation` but its list, the counts, `summary`, `wrote`,
 * `entryHashes`, `commit`) always arrives whole; the bulk is cut to fit, and
 * says so. REST and GraphQL return the whole preview and error list.
 */

/**
 * Room for the line a text block puts before the serialized result: a write's
 * summary line, or a refusal's message, which is why a cut refusal's message
 * keeps only the errors that fit in it.
 */
const LEAD_LINE_BYTES = 1_000;

/** Room for the note a cut write's summary gains. */
const CUT_NOTE_BYTES = 500;

/** A text field the ceiling cuts at a line boundary, by array and key. */
const TEXT_PARTS = [
  ["preview", "text"],
  ["diff", "diff"],
] as const;

type TextPart = (typeof TEXT_PARTS)[number];

/** What a write tool returns inside `{ ok, result }` (`withWriteOutcome`). */
type WriteOutcome = Record<string, unknown> & {
  summary: string;
  validation: Record<string, unknown> & { newErrors: unknown[] };
};

function isWriteOutcome(payload: unknown): payload is WriteOutcome {
  const record = payload as Partial<WriteOutcome> | null;
  return (
    typeof record?.summary === "string" &&
    Array.isArray(record.validation?.newErrors)
  );
}

/** The items of `payload[key]` whose `field` is a string, or none. */
function textItems(
  payload: Record<string, unknown>,
  [key, field]: TextPart,
): Record<string, unknown>[] {
  const items = payload[key];
  return Array.isArray(items) &&
    items.every((item) => typeof item?.[field] === "string")
    ? items
    : [];
}

/** `renameAccount`'s `files`, each with the lines it rewrites, or none. */
function changedFiles(payload: Record<string, unknown>) {
  const files = payload.files;
  return Array.isArray(files) &&
    files.every((file) => Array.isArray(file?.changes))
    ? (files as (Record<string, unknown> & { changes: unknown[] })[])
    : [];
}

/** Bytes `text` adds inside a serialized string. */
const textBytes = (text: string) => serializedBytes(text) - 2;

/** Bytes a list's items add inside its serialized brackets. */
const listBytes = (items: unknown[]) => serializedBytes(items) - 2;

const cutMarker = (kept: number, total: number) =>
  `@@ ${CEILING}: ${kept} of ${total} lines shown @@`;

/**
 * A write tool's `{ ok: true, result }` within `MAX_TOOL_RESULT_BYTES`, its
 * text block's lead line included; anything else, or a result that fits, is
 * returned as it is.
 *
 * Everything but the bulk stays whole. The bulk then fills what is left, in
 * this order: `validation.newErrors` (leading items, at least the first;
 * `summary` still counts them all), each `preview` text, each `diff`, then
 * `renameAccount`'s changed lines. A text is cut at a line boundary and ends
 * with `@@ cut at 100 KB: <kept> of <total> lines shown @@`. The summary ends
 * with what was cut, and so does the lead line, however long the verdict
 * before it.
 */
export function writeResultWithin<E>(envelope: E): E {
  const payload = (envelope as { result?: unknown } | null)?.result;
  if (!isWriteOutcome(payload)) return envelope;
  if (serializedBytes(envelope) + LEAD_LINE_BYTES <= MAX_TOOL_RESULT_BYTES)
    return envelope;

  const texts = TEXT_PARTS.map((part) => textItems(payload, part));
  const files = changedFiles(payload);
  // Every text is reserved its widest marker: each one may end up cut.
  const emptied = {
    ...payload,
    validation: { ...payload.validation, newErrors: [] },
    ...Object.fromEntries(
      TEXT_PARTS.map(([key, field], i) => [
        key,
        texts[i].map((item) => {
          const lines = splitLines(item[field] as string).length;
          return { ...item, [field]: cutMarker(lines, lines) };
        }),
      ]).filter(([, items]) => items.length > 0),
    ),
    ...(files.length > 0 && {
      files: files.map((file) => ({ ...file, changes: [] })),
    }),
  };
  let room =
    MAX_TOOL_RESULT_BYTES -
    LEAD_LINE_BYTES -
    CUT_NOTE_BYTES -
    serializedBytes({ ...envelope, result: emptied });
  const cuts: string[] = [];

  const { newErrors } = payload.validation;
  const errors = leadingItemsWithin(newErrors, MAX_TOOL_RESULT_BYTES - room);
  room -= listBytes(errors);
  if (errors.length < newErrors.length)
    cuts.push(`newErrors lists ${errors.length} of ${newErrors.length}`);

  const cutTexts = TEXT_PARTS.map(([key, field], i) => {
    let kept = 0;
    let total = 0;
    const items = texts[i].map((item) => {
      const text = item[field] as string;
      const lines = splitLines(text);
      if (lines.length === 0) return item;
      total += lines.length;
      const reserved = textBytes(cutMarker(lines.length, lines.length));
      if (textBytes(text) <= room + reserved) {
        room -= textBytes(text) - reserved;
        kept += lines.length;
        return item;
      }
      let shown = 0;
      while (shown < lines.length && textBytes(lines[shown]) <= room) {
        room -= textBytes(lines[shown]);
        shown += 1;
      }
      kept += shown;
      return {
        ...item,
        [field]: `${lines.slice(0, shown).join("")}${cutMarker(shown, lines.length)}`,
      };
    });
    if (kept < total) cuts.push(`${key} shows ${kept} of ${total} lines`);
    return [key, items] as const;
  });

  let shownChanges = 0;
  let totalChanges = 0;
  const cutFiles = files.map((file) => {
    totalChanges += file.changes.length;
    const changes =
      room > 0
        ? leadingItemsWithin(file.changes, MAX_TOOL_RESULT_BYTES - room)
        : [];
    room -= listBytes(changes);
    shownChanges += changes.length;
    return { ...file, changes };
  });
  if (shownChanges < totalChanges)
    cuts.push(`files list ${shownChanges} of ${totalChanges} changed lines`);

  // Over the ceiling on its whole fields alone: nothing here can help.
  if (cuts.length === 0) return envelope;
  const note = `Result ${CEILING}: ${cuts.join("; ")}.`;
  const result = Object.defineProperty(
    {
      ...payload,
      summary: `${payload.summary}${/[.!?]$/.test(payload.summary) ? "" : "."} ${note}`,
      validation: { ...payload.validation, newErrors: errors },
      ...Object.fromEntries(cutTexts.filter(([, items]) => items.length > 0)),
      ...(files.length > 0 && { files: cutFiles }),
    },
    CUT_AT_RESULT_CEILING,
    { value: note },
  );
  return { ...envelope, result };
}

/** What ends a refusal message cut short of its errors. */
const MORE = "; …";

/** A refusal's text block as `toolFailureResult` sends it, in bytes. */
function refusalBytes(
  envelope: McpErrorEnvelope,
  rest: Record<string, unknown>,
): number {
  return (
    Buffer.byteLength(renderErrorText(envelope)) +
    1 +
    serializedBytes({ ...rest, ok: false, error: envelope })
  );
}

/**
 * The leading `; `-joined errors of `list` that add at most `room` bytes
 * serialized, and at least the first.
 */
function leadingErrors(list: string, room: number): string[] {
  const kept: string[] = [];
  for (const error of list.split("; ")) {
    const size = textBytes(error) + (kept.length > 0 ? 2 : 0);
    if (kept.length > 0 && size > room) break;
    kept.push(error);
    room -= size;
  }
  return kept;
}

/**
 * A `VALIDATION_FAILED` refusal that names its new errors, within
 * `MAX_TOOL_RESULT_BYTES` (w31-routine/633).
 *
 * The message names each new error, and the text block carries it twice
 * (its lead and the serialized envelope) beside `newLedgerErrors`: 400 errors
 * were a 107 KB result. Past the ceiling, the message keeps its count and the
 * errors that fit in a lead line, then `…`; `newLedgerErrors` keeps the
 * leading errors that fit in what is left; and the hint says how many of how
 * many it names. Any other refusal, or one that fits, is returned as it is.
 */
export function refusalWithin(
  envelope: McpErrorEnvelope,
  rest: Record<string, unknown> = {},
): McpErrorEnvelope {
  const { newLedgerErrors } = envelope;
  if (typeof newLedgerErrors !== "string") return envelope;
  if (refusalBytes(envelope, rest) <= MAX_TOOL_RESULT_BYTES) return envelope;
  const listed = newLedgerErrors.split("; ").length;
  const counted = /would introduce (\d+) new bean-check error/.exec(
    envelope.message,
  );
  const total = counted ? Number(counted[1]) : listed;
  // The message's first piece is its sentence and the first error.
  const pieces = envelope.message.split("; ");
  const kept = leadingErrors(
    envelope.message,
    LEAD_LINE_BYTES - textBytes(MORE),
  );
  const message =
    kept.length < pieces.length
      ? `${kept.join("; ")}${MORE}`
      : envelope.message;
  const hint = (named: string) =>
    `${envelope.hint} Result ${CEILING}: newLedgerErrors names ${named} new errors.`;
  // The widest hint the count can take, so the list's room holds for any.
  const bounded = {
    ...envelope,
    message,
    hint: hint(`the first ${total} of ${total}`),
    newLedgerErrors: "",
  };
  const named = leadingErrors(
    newLedgerErrors,
    MAX_TOOL_RESULT_BYTES - refusalBytes(bounded, rest),
  );
  return {
    ...bounded,
    hint: hint(
      named.length === listed
        ? `all ${total}`
        : `the first ${named.length} of ${total}`,
    ),
    newLedgerErrors: named.join("; "),
  };
}
