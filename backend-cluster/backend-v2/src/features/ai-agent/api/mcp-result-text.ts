import { BQL_ROW_COUNT, BQL_TRUNCATED } from "../tools/bql-result-metadata";
import { cutChars } from "@/shared/errors";
import { rowTotal } from "@/shared/page-info";
import { CUT_AT_CEILING, CUT_AT_RESULT_CEILING } from "../utils/result-ceiling";

/**
 * What a tool result looks like as *text* (w2/m28:t001).
 *
 * MCP gives a tool two channels. Before w2/m28 they carried the same bytes:
 * `content` held `JSON.stringify(envelope)` and `structuredContent` held the
 * envelope. So a BQL result — a text table the server had already rendered —
 * reached the model as `{"ok":true,"result":"   account   balance\n-------"}`,
 * escapes and all, and an empty result reached it as `""`, which says nothing
 * about whether the query was wrong or the ledger simply had no match.
 *
 * Text therefore leads with the fact an agent needs to branch on — how many
 * rows, what was written — and then carries the data itself. It must carry
 * all of it: a client may hand the model only `content`. claude.ai's connector
 * does, so when a long payload was cut down to its summary line, an agent saw
 * `42 items` from `listStagedBankTransactions` and `listBankConnections: ok`,
 * with no row, id or amount to act on, while a client that reads
 * `structuredContent` saw everything. MCP asks the same of a tool that returns
 * structured content: also return it serialized in a text block.
 */

/** The text block for a successful tool result. */
export function renderToolText(
  toolName: string,
  result: unknown,
  /**
   * What the call's `structuredContent` carries, when it is not `result`
   * itself: a paginated read adds its has-more signal beside `result`.
   */
  structured: unknown = result,
): string {
  const payload = (result as { result?: unknown } | null)?.result;

  // The one tool whose payload is already prose: `runBqlQuery` returns the
  // rendered table, so wrapping it in JSON only escaped the newlines that
  // made it a table in the first place. The table is the whole payload.
  if (toolName === "runBqlQuery" && typeof payload === "string") {
    return renderBqlTable(
      payload,
      Reflect.get(result as object, BQL_ROW_COUNT),
      Reflect.get(result as object, BQL_TRUNCATED) === true,
    );
  }

  return withStructuredContent(
    summaryLine(toolName, payload, structured),
    structured,
  );
}

/**
 * A result's lead line(s), then its `structuredContent` serialized on one line.
 *
 * Every tool result's text block ends this way, failures included, except
 * `runBqlQuery`'s, whose table is already the whole payload. So a client that
 * reads only text still receives every field a client of the structured
 * channel does. Compact JSON escapes every newline inside a value, so the
 * last line is always the whole payload and parses on its own.
 */
export function withStructuredContent(
  lead: string,
  structured: unknown,
): string {
  return `${lead}\n${JSON.stringify(structured)}`;
}

/**
 * A BQL result as the shell rendered it, with the row count in front.
 *
 * Counts come from the same executed query as the text. Rendered cells may
 * contain newlines, so text boundaries cannot reveal canonical rows. An empty
 * result says only that it is empty: LIMIT 0, a HAVING that removes every
 * group, and a WHERE nothing matches all return zero rows, and the count
 * cannot tell them apart (w6/014).
 */
function renderBqlTable(
  table: string,
  rows: unknown,
  truncated: boolean,
): string {
  const known = typeof rows === "number" && Number.isInteger(rows) && rows >= 0;
  const count = known
    ? countNoun(rows, "row")
    : "BQL result — row count unavailable";
  // The count is of the whole result; the text below it is not, so the lead
  // line says so before an agent reads a partial table as complete (w23-routine/010).
  const summary = truncated
    ? `${count} (output truncated; the last line says where — add LIMIT or a narrower WHERE)`
    : count;
  // Strip only the final line terminator: a row of blank cells renders as a
  // whitespace-only line, so `trimEnd()` ate trailing data rows and left the
  // count claiming rows the text never showed (w23-routine/194).
  const readable = table.trim() === "" ? "" : table.replace(/\n$/, "");
  return readable ? `${summary}\n${readable}` : summary;
}

/**
 * One line saying what happened, for every tool that is not BQL.
 *
 * Deliberately small: the cases below are the shapes the MCP tools actually
 * return, and a shape with nothing summarizable says so rather than inventing
 * a sentence the payload does not support. It leads the payload; it never
 * stands in for it.
 */
function summaryLine(
  toolName: string,
  payload: unknown,
  structured: unknown,
): string {
  if (payload === undefined || payload === null) return `${toolName}: ok`;
  if (typeof payload === "boolean" || typeof payload === "number") {
    return `${toolName}: ${payload}`;
  }
  if (typeof payload === "string") return firstLine(payload);
  const page = (
    structured as { page?: { offset?: unknown; nextOffset?: unknown } }
  )?.page;
  const cut = Reflect.get(payload as object, CUT_AT_RESULT_CEILING) === true;
  if (Array.isArray(payload)) {
    // A listing that counts the whole folder says which part it holds
    // (w31-routine/637).
    const total = rowTotal(payload);
    return total === undefined
      ? countNoun(payload.length, "item")
      : entriesLine(countNoun(total, "item"), total, payload.length, page, cut);
  }

  const record = payload as Record<string, unknown>;
  // Every write tool leads with `summary` for exactly this reason (w2/m26).
  if (typeof record.summary === "string") {
    // A write cut at the ceiling ends its summary with what was cut, and the
    // lead keeps that however long the verdict runs (w31-routine/633).
    const cut = Reflect.get(record, CUT_AT_RESULT_CEILING);
    return typeof cut === "string" && record.summary.endsWith(` ${cut}`)
      ? `${firstLine(record.summary.slice(0, -cut.length - 1))} ${cut}`
      : firstLine(record.summary);
  }
  if (typeof record.errorCount === "number" && Array.isArray(record.errors)) {
    return errorCountLine(record.errorCount, record.errors, page, cut);
  }
  if (typeof record.total === "number" && Array.isArray(record.data)) {
    return entriesLine(
      countNoun(record.total, "entry", "entries"),
      record.total,
      record.data.length,
      page,
      cut,
    );
  }
  if (typeof record.rowCount === "number") {
    const truncated = record.truncated === true ? " (truncated)" : "";
    return `${countNoun(record.rowCount, "row")}${truncated}`;
  }
  // A read that names its own cut leads with it: getLedgerContext's lists
  // and where each is read whole (w31-routine/638).
  const note = Reflect.get(record, CUT_AT_RESULT_CEILING);
  if (typeof note === "string") return firstLine(`${toolName}: ${note}`);
  // A payload that is one collection under one key — `{ledgers: [...]}`,
  // `{files: [...]}` — is countable, and the count is the useful line.
  const entries = Object.entries(record);
  const onlyList = entries.length === 1 && Array.isArray(entries[0][1]);
  if (onlyList) {
    const [key, list] = entries[0];
    return countNoun((list as unknown[]).length, key.replace(/s$/, ""));
  }
  return `${toolName}: ok`;
}

/**
 * `checkLedger`'s lead (w31-routine/470): how many errors, which of them this
 * page shows, and the first one, the way a write preview leads. It read
 * `checkLedger: ok` for a clean ledger and for one with 1,000 errors alike.
 * A page the result ceiling cut also says so and where the next page starts
 * (w31-routine/635).
 */
function errorCountLine(
  count: number,
  errors: unknown[],
  page: { offset?: unknown; nextOffset?: unknown } | undefined,
  cut: boolean,
): string {
  if (count === 0) return "No bean-check errors.";
  const total = countNoun(count, "bean-check error");
  const offset = typeof page?.offset === "number" ? page.offset : 0;
  if (errors.length === 0) return `${total} (none at offset ${offset})`;
  const ceiling =
    cut && typeof page?.nextOffset === "number"
      ? `, ${CUT_AT_CEILING}; next offset ${page.nextOffset}`
      : "";
  const shown =
    errors.length === count
      ? ""
      : ` (showing ${offset + 1}–${offset + errors.length}${ceiling})`;
  return firstLine(`${total}${shown}: ${describeError(errors[0])}`);
}

/**
 * `listLedgerEntries`'s lead (w31-routine/628), and `listLedgerFiles'`
 * (w31-routine/637): `count` of how many match, which of them this page
 * holds, whether the result ceiling cut it, and where the next page starts.
 * It read `listLedgerEntries: ok` for 20 entries and for a page cut at
 * 100 KB alike.
 */
function entriesLine(
  count: string,
  total: number,
  returned: number,
  page: { offset?: unknown; nextOffset?: unknown } | undefined,
  cut: boolean,
): string {
  if (returned === total) return count;
  const offset = typeof page?.offset === "number" ? page.offset : 0;
  if (returned === 0) return `${count} (none at offset ${offset})`;
  const ceiling = cut ? `, ${CUT_AT_CEILING}` : "";
  const next =
    typeof page?.nextOffset === "number"
      ? `; next offset ${page.nextOffset}`
      : "";
  return `${count} (showing ${offset + 1}–${offset + returned}${ceiling}${next})`;
}

/** `message (file:line)`, as a write preview names a new error. */
function describeError(error: unknown): string {
  const { message, source } = (error ?? {}) as {
    message?: unknown;
    source?: { filename?: unknown; lineno?: unknown } | null;
  };
  const text = typeof message === "string" ? message : "bean-check error";
  const file = typeof source?.filename === "string" ? source.filename : "";
  if (!file) return text;
  const line = typeof source?.lineno === "number" ? `:${source.lineno}` : "";
  return `${text} (${file}${line})`;
}

function countNoun(count: number, noun: string, plural = `${noun}s`): string {
  return `${count} ${count === 1 ? noun : plural}`;
}

function firstLine(text: string): string {
  const [line = ""] = text.split("\n");
  return cutChars(line, 200, "...", 197);
}
