import {
  failedBeforeSending,
  graphQLErrorCodes,
  graphQLErrorExtensions,
} from "./graphql-error-codes";
import { formatLedgerSize, formatLedgerSizeOver } from "./ledger-size";
import { groupThousands } from "./number-utils";

/**
 * How the ledger's errors say to make a write as it is, in words for an API
 * caller (`statement-balances.ts` and `unheld-lot-corrections.ts` in
 * `backend-cluster/ledger/src/features/ledger/utils/`).
 */
const SEND_ANYWAY = /\bsend this write with allowInvalid\b/g;

/** The errors of text that the ledger cannot read, as `newLedgerErrors` lists them. */
const UNREADABLE = /(?:^|; )(?:parse errors?|invalid (?:date|number|flag))\b/i;

/**
 * What a refused write says it would break, or null when the error is anything
 * else. The server refuses a write that would add bean-check errors — a second
 * `open` for an account already open — as `VALIDATION_FAILED`, naming each new
 * error in `extensions.newLedgerErrors` (w0/m2). That is the engine's own
 * diagnosis, the same text the ledger's error list shows.
 */
function newLedgerErrorDetail(error: unknown): string | null {
  for (const { code, newLedgerErrors } of graphQLErrorExtensions(error)) {
    if (code !== "VALIDATION_FAILED" || typeof newLedgerErrors !== "string") {
      continue;
    }
    const detail = newLedgerErrors.trim();
    if (detail) return detail;
  }
  return null;
}

/**
 * Whether the user may have a refused write made all the same, once they have
 * read what it would break: the ledger cannot always tell a right entry from a
 * wrong one (w31-routine/808, as w31-routine/807 on the dashboard). Not text
 * that the ledger cannot read: saved, it would be no entry any more. Nor an
 * imbalance, which has an answer of its own (`UNBALANCED`).
 */
export function mayBeMadeAnyway(error: unknown): boolean {
  const detail = newLedgerErrorDetail(error);
  return detail !== null && !UNREADABLE.test(detail);
}

/** The ` (file:line)` a refusal's message ends with. */
const CITATION = / \(([^()]+):(\d+)\)$/;

/**
 * A refused write whose one new error is imbalance, or null. Since
 * w23-routine/087 every write path answers it `UNBALANCED`, naming the
 * residual (`"0.45 USD"`, `"0.003 EUR, 1 JPY"`) in `extensions.residual` and
 * the entry's line at the end of its English message: "Transaction does not
 * balance: residual 0.45 USD (main.bean:95)". `citation` is that
 * ` (file:line)`, or "" when the message names none (a structured add's).
 * An older server put its whole message in `residual`, which is no amount:
 * that refusal keeps its own text.
 */
function unbalancedRefusal(
  error: unknown,
): { residual: string; citation: string } | null {
  const gqlErrors = (error as { graphQLErrors?: unknown } | null)
    ?.graphQLErrors;
  if (!Array.isArray(gqlErrors)) return null;
  for (const gqlError of gqlErrors) {
    const { message, extensions } = (gqlError ?? {}) as {
      message?: unknown;
      extensions?: { code?: unknown; residual?: unknown } | null;
    };
    const residual = extensions?.residual;
    if (extensions?.code !== "UNBALANCED" || typeof residual !== "string") {
      continue;
    }
    if (!/^[-+]?\d/.test(residual.trim())) continue;
    const cited = typeof message === "string" ? CITATION.exec(message) : null;
    return { residual: residual.trim(), citation: cited?.[0] ?? "" };
  }
  return null;
}

/** Translates the keys this module uses. */
type Translate = {
  t(key: string, params?: Record<string, string>): string;
};

/**
 * Where an edited entry sits, for turning the server's file lines into the
 * editor's. `lineCount` is the edited text's length.
 */
type EntryLocation = {
  filename: string;
  lineno: number;
  lineCount: number;
};

/** What the screen knows about the edit that was refused. */
export type RefusalContext = {
  where?: EntryLocation;
  /** The text that was submitted. */
  draft?: string;
  /**
   * The editor's key for an edit that holds no entry, when it is not a
   * transaction's: a pad has no Delete to point to (w23-routine/343).
   */
  emptyKey?: string;
  /** What the screen asks the user to do anyway ({@link mayBeMadeAnyway}). */
  anyway?: "save" | "delete";
};

/** How many lines past an entry a citation still reads as "near this entry". */
const NEAR_ENTRY_LINES = 3;

const sameFile = (cited: string, own: string) => {
  const a = cited.replace(/^\.?\//, "");
  const b = own.replace(/^\.?\//, "");
  return a === b || a.endsWith(`/${b}`) || b.endsWith(`/${a}`);
};

/**
 * The editor's words for one cited `file:line`, or null to keep the server's
 * citation: a line of another file, or one the entry neither holds nor nears.
 */
function relocatedCitation(
  file: string,
  line: string,
  where: EntryLocation,
  // Blank lines the server dropped from the top of the draft before it
  // validated: its lines start that many below the editor's (w21/939).
  leadingBlank: number,
  i18n: Translate,
): string | null {
  if (!sameFile(file, where.filename)) return null;
  const editorLine = Number(line) - where.lineno + 1 + leadingBlank;
  if (editorLine >= 1 && editorLine <= where.lineCount) {
    return ` (${i18n.t("ledgerRefusalLine", { line: String(editorLine) })})`;
  }
  // Only a line that touches the entry is "near" it; a balance assertion
  // hundreds of lines on keeps its own location (w21/619).
  const beyond = editorLine < 1 ? 1 - editorLine : editorLine - where.lineCount;
  if (beyond > NEAR_ENTRY_LINES) return null;
  return ` (${i18n.t("ledgerRefusalNearEntry")})`;
}

/** `text` with the citation it ends with in the editor's words, if it can be. */
function inEditorTerms(
  text: string,
  i18n: Translate,
  where: EntryLocation | undefined,
  leadingBlank: number,
): string {
  if (!where) return text;
  return text.replace(
    CITATION,
    (cited, file: string, line: string) =>
      relocatedCitation(file, line, where, leadingBlank, i18n) ?? cited,
  );
}

/**
 * The refusal's detail as a person can use it (w21/369). The server joins its
 * errors with `message (file:line)` and a parse error often repeats, so the
 * same message appears several times; each is shown once. The citation is a
 * line of the file, which the editor does not show (it numbers the entry from
 * 1): it becomes the editor's line when it falls inside the entry, and "near
 * this entry" when it falls just outside it, as it does when a stray quote runs
 * the parser into the next entry. A citation further away, or in another file,
 * stays as the server gave it.
 */
function tidyRefusalDetail(
  detail: string,
  i18n: Translate,
  where?: EntryLocation,
  leadingBlank = 0,
): string {
  const seen = new Set<string>();
  const parts: string[] = [];
  for (const part of detail.split("; ")) {
    const text = inEditorTerms(part, i18n, where, leadingBlank);
    if (seen.has(text)) continue;
    seen.add(text);
    parts.push(text);
  }
  return parts.join("; ");
}

/** The server's own trim of a replacement: blank lines at the top go. */
const LEADING_BLANK_LINES = /^(?:[ \t]*\r?\n)+/u;
const withoutLeadingBlankLines = (draft: string) =>
  draft.replace(LEADING_BLANK_LINES, "");
const leadingBlankLines = (draft: string) =>
  (LEADING_BLANK_LINES.exec(draft)?.[0].match(/\n/g) ?? []).length;

/**
 * Whether the first line of an entry has more or fewer quotes than a header can
 * hold once escapes are set aside: a payee and a narration make at most four,
 * always in pairs. A bare quote inside the narration, or a trailing backslash
 * that escapes the closing one, ends the string early.
 */
function headerQuotesUnbalanced(draft: string): boolean {
  const header = withoutLeadingBlankLines(draft).split("\n", 1)[0] ?? "";
  const quotes = (header.replace(/\\./g, "").match(/"/g) ?? []).length;
  return quotes % 2 === 1 || quotes > 4;
}

/**
 * The refusal in the app's words — "This would add an error to your ledger:
 * …" — or null, so the caller keeps its own failure copy. Takes the
 * translator rather than importing it, so jest-lite can require this file.
 * An imbalance is said in the user's language with its residual, and cited in
 * the editor's lines like any other refusal: its message is the server's
 * English, citing the file's line (w23-routine/447). It never tells the user
 * to send `allowInvalid` (w31-routine/808): where the screen does not ask, Files
 * takes what it is given.
 */
export function describeLedgerRefusal(
  error: unknown,
  i18n: Translate,
  context: RefusalContext = {},
): string | null {
  const leadingBlank = leadingBlankLines(context.draft ?? "");
  const unbalanced = unbalancedRefusal(error);
  if (unbalanced) {
    const { residual, citation } = unbalanced;
    const cited = inEditorTerms(citation, i18n, context.where, leadingBlank);
    const detail = `${i18n.t("ledgerRefusalUnbalanced", { residual })}${cited}`;
    return i18n.t("ledgerWouldBreak", { detail });
  }
  const named = newLedgerErrorDetail(error);
  if (!named) return null;
  const raw = named.replace(
    SEND_ANYWAY,
    context.anyway && mayBeMadeAnyway(error)
      ? `${context.anyway} this anyway`
      : "make this change in Files",
  );
  const detail = tidyRefusalDetail(raw, i18n, context.where, leadingBlank);
  const message = i18n.t("ledgerWouldBreak", { detail });
  if (
    context.draft === undefined ||
    !/parse error/i.test(detail) ||
    !headerQuotesUnbalanced(context.draft)
  ) {
    return message;
  }
  // The ledger's text usually has no closing full stop, so the hint ran on as
  // "…parse errors in main.bean To put a quote…" (w21/464).
  const stop = /[.!?:;。！？؟]$/.test(message) ? "" : ".";
  return `${message}${stop} ${i18n.t("ledgerRefusalQuoteHint")}`;
}

/**
 * The ledger's refusal of one token of a structured entry (w23-routine/033):
 * `entry 0: postings[0].account "Assets:Bank:x y" is not a valid account`.
 * The value is JSON-quoted when it is a string; the kind ends the clause,
 * and a reason may follow it.
 */
const TOKEN_REFUSAL =
  /^entry \d+: \S+ ("(?:[^"\\]|\\.)*"|\S+) is not a valid ([a-z]+(?: [a-z]+)?)(?:$|:)/;

const TOKEN_REFUSAL_KEYS: Record<string, string> = {
  account: "ledgerInvalidAccount",
  currency: "ledgerInvalidCurrency",
  tag: "ledgerInvalidTag",
  link: "ledgerInvalidLink",
  flag: "ledgerInvalidFlag",
  "transaction flag": "ledgerInvalidFlag",
};

function refusalMessages(error: unknown): unknown[] {
  const gqlErrors = (error as { graphQLErrors?: unknown } | null)
    ?.graphQLErrors;
  return [
    ...(Array.isArray(gqlErrors) ? gqlErrors : []).map(
      (gqlError) => (gqlError as { message?: unknown } | null)?.message,
    ),
    (error as { message?: unknown } | null)?.message,
  ];
}

/**
 * A token refusal in the app's words, naming the value and not the wire field
 * it came in (w21/659); null for one whose kind has no copy, so the screen
 * shows its generic failure; undefined when the error is not one. It reached
 * the screen as the server's English text in every language.
 */
function tokenRefusal(
  error: unknown,
  i18n: Translate,
): string | null | undefined {
  for (const message of refusalMessages(error)) {
    const match =
      typeof message === "string" ? TOKEN_REFUSAL.exec(message) : null;
    if (!match) continue;
    let value = match[1];
    try {
      const parsed: unknown = JSON.parse(value);
      if (typeof parsed === "string") value = parsed;
    } catch {
      // An unquoted value (a number) is shown as written.
    }
    const key = TOKEN_REFUSAL_KEYS[match[2]];
    return key ? i18n.t(key, { value }) : null;
  }
  return undefined;
}

/**
 * The ledger's refusal of replacement text that is not exactly one dated
 * directive (w23-routine/036): "newContent must be one dated directive: …", "…holds 2
 * entries; edit them one at a time or use updateLedgerFiles", "…holds no
 * entry; remove the entry with deleteEntrySource instead", and "`option`
 * configures the ledger and is not an entry…". They named API fields and calls
 * in English on the Edit Transaction banner (w21/620); undefined when the error
 * is not one.
 */
const SINGLE_ENTRY_REFUSALS: [RegExp, string][] = [
  // An indented date line, which was called an empty entry with advice to
  // delete it (w21/814).
  [/^\S+'s date line is indented;/, "ledgerEntryDateIndented"],
  [/^\S+ holds no entry;/, "editTransactionEmpty"],
  [/^\S+ holds \d+ entries;/, "ledgerEntryOneAtATime"],
  // An entry dated `2026/08/25` loads and Edit shows it as written, but a save
  // that keeps the spelling is refused for it; read as the indent refusal, it
  // told the user to indent postings that already were (w31-routine/110).
  [
    /^\S+ dates its entry \S+; an entry edit takes YYYY-MM-DD: write \S+ as (?<date>\d{4}-\d{2}-\d{2})$/,
    "ledgerEntryDashedDate",
  ],
  [/^\S+ must be one dated directive:/, "ledgerEntryIndent"],
  [
    /^`[a-z]+` configures the ledger and is not an entry/,
    "ledgerEntryNotAnEntry",
  ],
  // A new control character is refused outright, naming the field and the
  // code point in server English (w21/816). Entry Context maps it to its own
  // copy; the shape matches both the text edit (`newContent …`) and the
  // structured add (`entry 0: …`).
  [
    /\bcontains the control character (?<code>U\+[0-9A-F]{4,6}), which the ledger cannot store as text/,
    "ledgerEntryControlCharacter",
  ],
];

function singleEntryRefusal(
  error: unknown,
  i18n: Translate,
  emptyKey?: string,
): string | undefined {
  for (const message of refusalMessages(error)) {
    if (typeof message !== "string") continue;
    for (const [pattern, key] of SINGLE_ENTRY_REFUSALS) {
      const match = pattern.exec(message);
      if (!match) continue;
      const shown = key === "editTransactionEmpty" && emptyKey ? emptyKey : key;
      return i18n.t(shown, match.groups);
    }
  }
  return undefined;
}

/** Codes whose message is the ledger's own text about the write. */
const LEDGER_TEXT_CODES = new Set([
  "VALIDATION_FAILED",
  "BAD_USER_INPUT",
  "UNBALANCED",
]);

/**
 * Transport failures that never reached the ledger: Apollo's network error,
 * a non-2xx response, or the app's own token refresh failing offline.
 */
const TRANSPORT_FAILURE =
  /Network request failed|Received status code|OAuth refresh failed|Failed to fetch/i;

/**
 * The HTTP status of a response that came back non-2xx, or null. Apollo's
 * ServerError carries `statusCode`; a thrown "Received status code N" carries
 * it in the text. A response means the server was reached, so the write may
 * have committed: "You're offline. Nothing was saved." was wrong, and invited
 * a retry that wrote a duplicate (w21/327).
 */
function responseStatus(error: unknown): number | null {
  if (typeof error !== "object" || error === null) return null;
  const candidates = [
    (error as { networkError?: unknown }).networkError,
    error,
  ];
  for (const candidate of candidates) {
    if (typeof candidate !== "object" || candidate === null) continue;
    const { statusCode, message } = candidate as {
      statusCode?: unknown;
      message?: unknown;
    };
    if (typeof statusCode === "number") return statusCode;
    const match =
      typeof message === "string"
        ? /Received status code (\d{3})/i.exec(message)
        : null;
    if (match) return Number(match[1]);
  }
  return null;
}

/** The codes GraphQL refuses a request with before running any of it. */
const PRE_EXECUTION_CODES = new Set([
  "GRAPHQL_PARSE_FAILED",
  "GRAPHQL_VALIDATION_FAILED",
  "BAD_USER_INPUT",
]);

/**
 * Whether a 400 is GraphQL refusing the request before running it: a document
 * or a variable it cannot accept, answered with its errors in the body. Nothing
 * ran, so nothing was written: an Update that sent `FISCAL_YEAR`, which
 * `BudgetInterval` does not have, read "The server didn't confirm the save"
 * (w23-routine/314). A 400 without such a body (a proxy's) may still be
 * anything.
 */
function refusedBeforeRunning(error: unknown): boolean {
  if (responseStatus(error) !== 400) return false;
  const result = (error as { networkError?: { result?: unknown } } | null)
    ?.networkError?.result;
  const errors = (result as { errors?: unknown } | null | undefined)?.errors;
  return (
    Array.isArray(errors) &&
    errors.length > 0 &&
    errors.every((entry) =>
      PRE_EXECUTION_CODES.has(
        String(
          (entry as { extensions?: { code?: unknown } } | null)?.extensions
            ?.code,
        ),
      ),
    )
  );
}

function isTransportFailure(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  if ((error as { networkError?: unknown }).networkError) return true;
  const message = (error as { message?: unknown }).message;
  return typeof message === "string" && TRANSPORT_FAILURE.test(message);
}

/**
 * A write refused at a limit the ledger owner's plan sets (ADR 001 D13): its
 * entries, or its size, which the refusal states in KB as the size the write
 * would bring the ledger to and the plan's limit (w7/m10).
 */
export type OwnerLimit =
  | { resource: "entries"; limit: number }
  | { resource: "size"; sizeKb: number; limitKb: number };

function ownerLimitIn(
  extensions: Record<string, unknown>[],
): OwnerLimit | null {
  for (const { code, limitOwner, limit, resource, current } of extensions) {
    if (code !== "RESOURCE_LIMIT_REACHED") continue;
    if (limitOwner !== "LEDGER_OWNER" || typeof limit !== "number") continue;
    if (resource === "ledgerSizeKb") {
      if (typeof current !== "number") continue;
      return { resource: "size", sizeKb: current, limitKb: limit };
    }
    // The entry limit, which servers before the size limit sent unnamed.
    if (resource === undefined || resource === "directives") {
      return { resource: "entries", limit };
    }
  }
  return null;
}

/**
 * The limit a write was refused at, when the ledger owner's plan sets it, or
 * null for any other error, a limit no plan sets and one the app has no
 * words for included.
 */
export function ledgerOwnerLimit(error: unknown): OwnerLimit | null {
  return ownerLimitIn(graphQLErrorExtensions(error));
}

/**
 * A refusal at the ledger owner's limit in the app's words, numbers written
 * as the app's language writes them (w7/013). `own` is for the signed-in
 * owner offered the plan sheet: "your plan's limit". Otherwise the words hold
 * for a collaborator and for the owner alike, since the server cannot say who
 * asked: "its owner's limit", which only the owner can raise. A size refusal
 * names the size the write would bring the ledger to, the limit, and that
 * deleting files or entries frees space.
 */
export function ownerLimitMessage(
  refusal: OwnerLimit,
  i18n: Translate,
  own: boolean,
): string {
  if (refusal.resource === "size") {
    return i18n.t(
      own ? "ledgerOwnSizeLimitReached" : "ledgerOwnerSizeLimitReached",
      {
        size: formatLedgerSizeOver(refusal.sizeKb, refusal.limitKb),
        limit: formatLedgerSize(refusal.limitKb),
      },
    );
  }
  return i18n.t(own ? "ledgerOwnLimitReached" : "ledgerOwnerLimitReached", {
    limit: groupThousands(refusal.limit, 0),
  });
}

/**
 * The inline error for a failed write, in the user's language. A refusal says
 * what it would break; a ledger validation keeps the server's text, which
 * names the problem; a write that never reached the server says so ("You're
 * offline. Nothing was saved."); a response that was not a success (a gateway
 * 502 or 504) says the save is unconfirmed, because the write may have
 * committed; rate limiting gets its own copy. Anything
 * else is null, so the screen shows its generic failure. Transport text such
 * as "Network request failed" used to reach the screen raw, in English, under
 * copy about ledger validation (w21/117).
 */
export function ledgerWriteFailureMessage(
  error: unknown,
  i18n: Translate,
  context?: RefusalContext,
  // A delete's own wording: "didn't confirm the save" was wrong for it (w21/935).
  // "delete-unsent" is a delete that failed before its request went out (the
  // checksum read): nothing was deleted, whatever the transport said.
  kind: "save" | "delete" | "delete-unsent" = "save",
): string | null {
  const offline =
    kind === "save" ? "ledgerWriteOffline" : "ledgerDeleteOffline";
  const unconfirmed =
    kind === "save" ? "ledgerWriteUnconfirmed" : "ledgerDeleteUnconfirmed";
  // One walk of the error's GraphQL extensions; every code rule below reads
  // these instead of re-deriving them.
  const extensions = graphQLErrorExtensions(error);
  const codes = extensions.flatMap(({ code }) =>
    typeof code === "string" ? [code] : [],
  );
  // A refusal past the ledger owner's plan limit, its entries or its size
  // (ADR 001 D14). The server can't say who asked, so the words hold for the
  // owner and for a collaborator, and they offer nothing to buy: the owner's
  // offer of the plan sheet is the caller's (`usePlanOffer`).
  const ownerLimit = ownerLimitIn(extensions);
  if (ownerLimit !== null) return ownerLimitMessage(ownerLimit, i18n, false);
  // Still being written after every retry (w3-routine/m61): it may have landed.
  // Matched by name: importing the class would pull Apollo and the cache
  // invalidation into every reader of this module.
  if (error instanceof Error && error.name === "EntryWriteMaybeSavedError") {
    return i18n.t(unconfirmed);
  }
  // Nothing was saved this time (w31-routine/785); by name as well.
  if (error instanceof Error && error.name === "EarlierSaveError") {
    return i18n.t("ledgerWriteEarlierSave");
  }
  const refusal = describeLedgerRefusal(error, i18n, context);
  if (refusal) return refusal;
  if (codes.includes("BAD_USER_INPUT")) {
    const token = tokenRefusal(error, i18n);
    if (token !== undefined) return token;
    const single = singleEntryRefusal(error, i18n, context?.emptyKey);
    if (single !== undefined) return single;
    // Otherwise the ledger's own text below: BAD_USER_INPUT is one of its
    // codes, so an input the app has no words for is still the server's
    // wording, not a null.
  }
  if (codes.some((code) => LEDGER_TEXT_CODES.has(code))) {
    return error instanceof Error && error.message.trim()
      ? error.message
      : null;
  }
  if (codes.includes("RATE_LIMITED")) return i18n.t("ledgerWriteRateLimited");
  // The server's own hop to the ledger service timing out or failing reaches
  // the app as these codes in a 200 response, and the write may have
  // committed (w21/858).
  if (
    codes.includes("SERVICE_UNAVAILABLE") ||
    codes.includes("INTERNAL_SERVER_ERROR")
  ) {
    return i18n.t(unconfirmed);
  }
  // Refused before it ran: the screen's own failure, not an unconfirmed save.
  if (refusedBeforeRunning(error)) return null;
  // A response means the server was reached, so the write may have committed:
  // "You're offline. Nothing was saved." was wrong, and invited a retry that
  // wrote a duplicate (w21/327).
  if (responseStatus(error) !== null) return i18n.t(unconfirmed);
  if (!isTransportFailure(error)) return null;
  // A request that never left (the token refresh failed first) saved
  // nothing. Any other transport failure is also what a connection that
  // drops after the request was sent looks like, and then the write may
  // have committed: "Nothing was saved" invited a retry that wrote the entry
  // twice (w21/351).
  return i18n.t(
    failedBeforeSending(error) || kind === "delete-unsent"
      ? offline
      : unconfirmed,
  );
}

/**
 * Whether {@link ledgerWriteFailureMessage} tells the user the write was not
 * confirmed: it may be in the ledger, or land yet.
 */
export function isLedgerWriteUnconfirmed(error: unknown): boolean {
  const key = ledgerWriteFailureMessage(error, { t: (name) => name });
  return key === "ledgerWriteUnconfirmed";
}

/**
 * Whether a write failed because the session ended under it: the server's
 * UNAUTHENTICATED, or a token refresh the server refused for good. The app
 * signs out and Welcome explains; an alert about the write on top read as a
 * raw "OAuth grant is no longer valid" (w21/119).
 */
export function isAuthTeardownError(error: unknown): boolean {
  if (graphQLErrorCodes(error).includes("UNAUTHENTICATED")) return true;
  const terminal = (candidate: unknown) =>
    typeof candidate === "object" &&
    candidate !== null &&
    (candidate as { terminal?: unknown }).terminal === true;
  return (
    terminal(error) ||
    terminal((error as { networkError?: unknown } | null)?.networkError)
  );
}
