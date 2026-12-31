import "reflect-metadata";
import {
  BadUserInputError,
  ConflictError,
  ForbiddenError,
  InternalServerError,
  NotFoundError,
  RateLimitedError,
  ResourceLimitReachedError,
  ServiceUnavailableError,
  UnauthenticatedError,
} from "@/shared/errors";
import { readFileSync } from "node:fs";
import path from "node:path";
import { FavaApiError } from "../api-client";
import {
  ENTRY_NOT_FOUND_HINT,
  FILE_EXISTS_HINT,
  FILE_SHA_CONFLICT_HINT,
  fileExistsConflict,
  TOKEN_RULE_HINT,
} from "../error-to-domain";
import { unwrapFavaResponse } from "../unwrap-response";
import type { ErrorResponse, HttpResponse } from "../Api";

/** How the ledger service ends a create-over-existing refusal (w31-routine/008). */
const LEDGER_FILE_EXISTS_TAIL =
  " already exists; update it with its sha, or choose another path";
/**
 * How the ledger service words a file commit another commit overtook: its
 * error middleware alone for a conflict Gitea named, behind `Ledger file
 * conflict: ` for one its file routes settled by reading back (w31-routine/405).
 */
const LEDGER_LOST_RACE =
  "the ledger changed under a concurrent write; re-read it and retry";

type Envelope<T> = { success?: boolean; data: T };

function makeResponse<T>(
  envelope: Envelope<T>,
): HttpResponse<Envelope<T>, ErrorResponse> {
  return { data: envelope } as HttpResponse<Envelope<T>, ErrorResponse>;
}

describe("unwrapFavaResponse", () => {
  it("returns response.data.data when success is true", async () => {
    const response = makeResponse({ success: true, data: { id: "lg_1" } });

    const data = await unwrapFavaResponse(response, "get ledger");

    expect(data).toEqual({ id: "lg_1" });
  });

  it("awaits a pending request promise", async () => {
    const response = Promise.resolve(
      makeResponse({ success: true, data: { id: "lg_2" } }),
    );

    const data = await unwrapFavaResponse(response, "get ledger");

    expect(data).toEqual({ id: "lg_2" });
  });

  it("throws InternalServerError when success is falsy", async () => {
    const response = makeResponse({ success: false, data: null });

    await expect(unwrapFavaResponse(response, "get ledger")).rejects.toThrow(
      InternalServerError,
    );
  });

  it("uses the makeError factory to override the thrown error", async () => {
    const response = makeResponse({ success: false, data: null });

    await expect(
      unwrapFavaResponse(
        response,
        "list ledgers",
        () => new ServiceUnavailableError("Ledger API"),
      ),
    ).rejects.toThrow(ServiceUnavailableError);
  });

  it("throws InternalServerError by default when the request itself rejects", async () => {
    const response = Promise.reject(
      new Error("pre-receive hook rejected the push"),
    );

    await expect(
      unwrapFavaResponse(response, "update ledger file"),
    ).rejects.toThrow(InternalServerError);
  });

  it.each([
    [400, BadUserInputError, "BAD_USER_INPUT"],
    [401, UnauthenticatedError, "UNAUTHENTICATED"],
    [403, ForbiddenError, "FORBIDDEN"],
    [404, NotFoundError, "NOT_FOUND"],
    [409, ConflictError, "CONFLICT"],
    [422, BadUserInputError, "BAD_USER_INPUT"],
    [429, RateLimitedError, "RATE_LIMITED"],
    [500, ServiceUnavailableError, "SERVICE_UNAVAILABLE"],
    [503, ServiceUnavailableError, "SERVICE_UNAVAILABLE"],
    [undefined, ServiceUnavailableError, "SERVICE_UNAVAILABLE"],
  ])(
    "maps a Ledger API %s response to %s",
    async (status, ErrorClass, category) => {
      const response = Promise.reject(
        new FavaApiError("upstream failure", status, {
          success: false,
          error: "upstream failure",
        }),
      );

      let caught: unknown;
      try {
        await unwrapFavaResponse(response, "read ledger");
      } catch (error) {
        caught = error;
      }

      expect(caught).toBeInstanceOf(ErrorClass);
      expect(caught).toMatchObject({ category });
    },
  );

  // w1/m45: the ledger's state refusal (a managed price line is read-only)
  // read as FORBIDDEN, which tells an agent it lacks access. Any other 403
  // is still FORBIDDEN.
  it("maps the ledger's operation-not-allowed 403 to OPERATION_NOT_ALLOWED", async () => {
    const message =
      "Operation 'edit managed price source' not allowed: prices/btc.bean is a managed price feed resolved from a URL include and is read-only; declare a price directive in your own ledger file to override it";
    const refusal = (text: string) =>
      unwrapFavaResponse(
        Promise.reject(
          new FavaApiError(text, 403, { success: false, error: text }),
        ),
        "move source slices",
      ).catch((error: unknown) => error);
    await expect(refusal(message)).resolves.toMatchObject({
      category: "OPERATION_NOT_ALLOWED",
      message,
    });
    await expect(refusal("Write access is required")).resolves.toMatchObject({
      category: "FORBIDDEN",
    });
  });

  // w23-routine/047: every 404 read "Ledger resource not found", so a stale entry
  // hash told an agent its ledger was gone.
  it.each([
    [
      "Entry with ID 'abc:1' not found",
      "Entry with ID 'abc:1' not found",
      {
        resource: "Entry",
        id: "abc:1",
        hint: ENTRY_NOT_FOUND_HINT,
      },
    ],
    // w23-routine/143: branch and PR misses name their own next step instead of
    // the ledgers/files/entries fallback.
    [
      "Branch with ID 'master' not found",
      "Branch with ID 'master' not found",
      {
        resource: "Branch",
        id: "master",
        hint: expect.stringContaining("`main` is the default"),
      },
    ],
    [
      "Pull request with ID '999' not found",
      "Pull request with ID '999' not found",
      {
        resource: "Pull request",
        id: "999",
        hint: expect.stringContaining("per-ledger"),
      },
    ],
    [
      "Ledger entry point with ID 'alice/main:main.bean' not found",
      "Ledger entry point with ID 'alice/main:main.bean' not found",
      { resource: "Ledger entry point" },
    ],
    ["File 2026.bean not found", "File 2026.bean not found", {}],
    ["The target couldn't be found.", "Ledger resource not found", {}],
    ["", "Ledger resource not found", {}],
  ])("keeps what a 404 %p names", async (upstream, message, metadata) => {
    const caught = await unwrapFavaResponse(
      Promise.reject(
        new FavaApiError(upstream || "Not Found", 404, {
          success: false,
          error: upstream,
        }),
      ),
      "read entry",
    ).catch((error: unknown) => error);
    expect(caught).toBeInstanceOf(NotFoundError);
    expect(caught).toMatchObject({ category: "NOT_FOUND", message, metadata });
  });

  it("reports the ledger owner's plan for the ledger service's entry limit", async () => {
    const response = Promise.reject(
      new FavaApiError("over limit", 403, {
        success: false,
        code: "DIRECTIVE_LIMIT_EXCEEDED",
        error: "This ledger is over its limit.",
        details: { limit: 1000, current: 1001 },
      }),
    );

    await expect(
      unwrapFavaResponse(response, "write ledger"),
    ).rejects.toMatchObject({
      category: "RESOURCE_LIMIT_REACHED",
      metadata: { limit: 1000, limitOwner: "LEDGER_OWNER" },
    });
  });

  it("reports the ledger owner's plan and the sizes in KB for the ledger service's size limit", async () => {
    const message =
      "This change would bring the ledger to 100.4 MB (it is 99.9 MB now), over its 100 MB size limit.";
    const response = Promise.reject(
      new FavaApiError("over limit", 403, {
        success: false,
        code: "repo_size_limit_exceeded",
        error: message,
        details: { limit: 102400, current: 102810, before: 102298 },
      }),
    );

    await expect(
      unwrapFavaResponse(response, "write ledger"),
    ).rejects.toMatchObject({
      category: "RESOURCE_LIMIT_REACHED",
      // The service's own words: they name the sizes and how to free space.
      message,
      metadata: {
        resource: "ledgerSizeKb",
        limit: 102400,
        current: 102810,
        limitOwner: "LEDGER_OWNER",
      },
    });
  });

  it("names no plan owner for a limit no plan sets", async () => {
    const response = Promise.reject(
      new FavaApiError(
        "Ledger source file count limit reached. Maximum: 100, Current: 101.",
        403,
        {
          success: false,
          error:
            "Ledger source file count limit reached. Maximum: 100, Current: 101.",
        },
      ),
    );

    const refusal = await unwrapFavaResponse(response, "read ledger").catch(
      (error: ResourceLimitReachedError) => error,
    );

    expect(refusal).toHaveProperty("metadata");
    expect(refusal).not.toHaveProperty("metadata.limitOwner");
  });

  it("maps the legacy resource-limit message to ResourceLimitReachedError", async () => {
    const response = Promise.reject(
      new FavaApiError(
        "Ledger source file count limit reached. Maximum: 100, Current: 101.",
        403,
        {
          success: false,
          error:
            "Ledger source file count limit reached. Maximum: 100, Current: 101.",
        },
      ),
    );

    await expect(
      unwrapFavaResponse(response, "read ledger"),
    ).rejects.toMatchObject({
      category: "RESOURCE_LIMIT_REACHED",
      metadata: {
        resource: "Ledger source file count",
        limit: 100,
        current: 101,
      },
    });
  });

  it("maps duplicate names to a structured conflict", async () => {
    const response = Promise.reject(
      new FavaApiError("duplicate", 400, {
        success: false,
        error:
          "A ledger with the name 'existing' already exists. Please choose a different name.",
      }),
    );

    await expect(
      unwrapFavaResponse(response, "update ledger"),
    ).rejects.toMatchObject({
      category: "CONFLICT",
      metadata: {
        reasonCode: "LEDGER_NAME_ALREADY_EXISTS",
        field: "name",
      },
    });
  });

  it("maps a renamed ledger's former name to its own conflict (w23-routine/061)", async () => {
    const error =
      "'books' is the former name of alice/books-2025: links to it redirect there, so the name stays reserved. Choose a different name.";
    const response = Promise.reject(
      new FavaApiError("reserved", 400, {
        success: false,
        error,
        code: "LEDGER_NAME_RESERVED",
        details: { name: "books", redirects_to: "alice/books-2025" },
      }),
    );

    await expect(
      unwrapFavaResponse(response, "create ledger"),
    ).rejects.toMatchObject({
      category: "CONFLICT",
      message: `Ledger conflict: ${error}`,
      metadata: {
        reasonCode: "LEDGER_NAME_RESERVED",
        field: "name",
        hint: expect.not.stringContaining("existing ledgers"),
      },
    });
  });

  it("gives a stale file sha its own re-read hint, not the entry fallback (w23-routine/178)", async () => {
    const error =
      "Ledger file conflict: it changed since it was loaded; refresh and retry";
    const response = Promise.reject(
      new FavaApiError("conflict", 409, { success: false, error }),
    );

    await expect(
      unwrapFavaResponse(response, "update ledger file"),
    ).rejects.toMatchObject({
      category: "CONFLICT",
      message: expect.stringContaining(error),
      metadata: { hint: FILE_SHA_CONFLICT_HINT },
    });
  });

  // w31-routine/405: a whole-file write or delete that another commit overtakes
  // during the gate fails Gitea's `sha` check, which the ledger's error
  // middleware words without the `Ledger file conflict:` prefix. It carried
  // no hint on REST and GraphQL and the entry `sha256sum` fallback on MCP.
  it.each([LEDGER_LOST_RACE, `Ledger file conflict: ${LEDGER_LOST_RACE}`])(
    "gives the ledger's lost-race wording %p the file re-read hint (w31-routine/405)",
    async (error) => {
      const response = Promise.reject(
        new FavaApiError("conflict", 409, { success: false, error }),
      );

      const caught = await unwrapFavaResponse(response, "commit files").catch(
        (e: unknown) => e,
      );
      expect(caught).toBeInstanceOf(ConflictError);
      expect(caught).toMatchObject({
        message: `Ledger resource conflict: ${error}`,
        metadata: { hint: FILE_SHA_CONFLICT_HINT },
      });
      expect(FILE_SHA_CONFLICT_HINT).not.toMatch(/sha256sum|getEntryContext/);
    },
  );

  it("pins the ledger service's lost-race wordings it maps (w31-routine/405)", () => {
    const read = (file: string) =>
      readFileSync(
        path.resolve(__dirname, "../../../../../ledger/src", file),
        "utf8",
      );
    expect(read("server/error-middleware.ts")).toContain(
      `return "${LEDGER_LOST_RACE}";`,
    );
    expect(read("api/files.ts")).toMatch(
      new RegExp(`"Ledger file",\\s*"${LEDGER_LOST_RACE}"`),
    );
  });

  // w31-routine/008: a create that loses a race to a create of the same path passes
  // the pre-check and is refused at commit time with the ledger service's own
  // wording. It read the entry `sha256sum` fallback; it is the pre-check's
  // file-exists refusal.
  it("maps the ledger's commit-time 'already exists' to the file-exists conflict (w31-routine/008)", async () => {
    const response = Promise.reject(
      new FavaApiError("conflict", 409, {
        success: false,
        error: `sub/qa.bean${LEDGER_FILE_EXISTS_TAIL}`,
      }),
    );

    const caught = await unwrapFavaResponse(response, "commit files").catch(
      (e: unknown) => e,
    );
    expect(caught).toBeInstanceOf(ConflictError);
    expect(caught).toEqual(fileExistsConflict("sub/qa.bean"));
    expect(caught).toMatchObject({
      message: "File conflict: sub/qa.bean already exists",
      metadata: { hint: FILE_EXISTS_HINT },
    });
  });

  // w31-routine/110: the ledger refuses an entry edit dated 2026/08/25 by name, but
  // its envelope has no field or hint, so MCP said only "fix the argument".
  it.each([
    ["2026/08/25", "2026-08-25"],
    ["2026-8-5", "2026-08-05"],
  ])(
    "gives the ledger's %s entry-date refusal its field and hint (w31-routine/110)",
    async (written, dashed) => {
      const error = `newContent dates its entry ${written}; an entry edit takes YYYY-MM-DD: write ${written} as ${dashed}`;
      const response = Promise.reject(
        new FavaApiError("bad input", 400, { success: false, error }),
      );

      const caught = await unwrapFavaResponse(
        response,
        "update source slice",
      ).catch((e: unknown) => e);
      expect(caught).toBeInstanceOf(BadUserInputError);
      expect(caught).toMatchObject({
        message: error,
        metadata: {
          field: "newContent",
          hint: `Beancount reads ${written} as ${dashed}, so the entry loads the same with its date rewritten; the rest of the file keeps its own spelling. To keep ${written} as written, edit the file with MCP \`updateLedgerFiles\`, GraphQL \`updateLedgerFile\`, or REST \`PUT\` on the file.`,
        },
      });
    },
  );

  it("pins the ledger service's entry-date wording it maps (w31-routine/110)", () => {
    const tokens = readFileSync(
      path.resolve(
        __dirname,
        "../../../../../ledger/src/features/ledger/utils/entry-tokens.ts",
      ),
      "utf8",
    );
    expect(tokens).toContain(
      "`${field} dates its entry ${written}; an entry edit takes YYYY-MM-DD: write ${written} as ${dashed}`",
    );
  });

  // w31-routine/452: the ledger states the rule a refused tag, link or flag
  // breaks after a colon. The schemas carry none, so the hint points at the
  // message, not at `tools/list`, and a refusal with no rule keeps the
  // category fallback.
  it.each([
    'entry 0: tags[0] "#trip" is not a valid tag: drop the leading `#`, which the entry writes itself; a tag is one or more of A–Z, a–z, 0–9, `-`, `_`, `/` and `.`',
    'entry 2: links[0] "inv 1" is not a valid link: a link is one or more of A–Z, a–z, 0–9, `-`, `_`, `/` and `.`, written without its `^`',
    'entry 0: flag "pending" is not a valid transaction flag: a transaction flag is `txn` (read as `*`) or one character: `*` (cleared), `!` (pending), `&`, `#`, `?`, `%` or a capital letter A–Z',
    'entry 1: postings[0].flag "!!" is not a valid flag: a posting flag is one character: `*` (cleared), `!` (pending), `&`, `#`, `?`, `%` or a capital letter A–Z',
    'entry 0: meta.filename "filename" is not a valid metadata key: it is reserved by the parser, which sets it to where the entry is written; use another key',
    // w31-routine/453: a currency and a date state theirs too.
    'entry 0: postings[0].units.currency "usd" is not a valid currency: write it in capitals, "USD"; a currency starts with a capital letter A–Z, ends with a capital letter or a digit 0–9, and holds only those, `\'`, `.`, `_` and `-`, as in USD or BRK.B; a futures contract puts `/` before one, as in /ESZ24',
    'entry 1: currencies[0] "US$" is not a valid currency: a currency starts with a capital letter A–Z, ends with a capital letter or a digit 0–9, and holds only those, `\'`, `.`, `_` and `-`, as in USD or BRK.B; a futures contract puts `/` before one, as in /ESZ24',
    'entry 0: date "2026/02/03" is not a valid date: a date is YYYY-MM-DD, a four-digit year, a two-digit month and a two-digit day joined by `-`, as in 2026-02-03',
    // w31-routine/672: and an account and a metadata key, whose field path
    // holds the key as sent, spaces included.
    'entry 0: postings[0].account "Expenses:Food:Coffee Shop" is not a valid account: write it as "Expenses:Food:Coffee-Shop"; an account is a root and at least one more part, joined by colons, as in Expenses:Food:Coffee-Shop; it holds no space or control character, and of ASCII only letters, digits and `-`, so no `_`, `&`, `.`, `/`, apostrophe or parenthesis; the root is a capital letter followed by letters, digits or `-`; the part after the root starts with a capital letter, a letter without case or a digit, and a later part with a capital letter A–Z, a digit 0–9 or any non-ASCII character',
    'entry 0: account "Expenses:Joe\'s" is not a valid account: an account is a root and at least one more part, joined by colons, as in Expenses:Food:Coffee-Shop; it holds no space or control character, and of ASCII only letters, digits and `-`, so no `_`, `&`, `.`, `/`, apostrophe or parenthesis; the root is a capital letter followed by letters, digits or `-`; the part after the root starts with a capital letter or a digit 0–9, and a later part may also start with a letter without case, as in Expenses:Food:食物',
    'entry 0: meta.Receipt "Receipt" is not a valid metadata key: write it as "receipt"; a metadata key starts with a lowercase letter a–z, then holds one or more of A–Z, a–z, 0–9, `-` and `_`, as in receipt-id',
    'entry 1: postings[0].meta.receipt id "receipt id" is not a valid metadata key: write it as "receipt-id"; a metadata key starts with a lowercase letter a–z, then holds one or more of A–Z, a–z, 0–9, `-` and `_`, as in receipt-id',
    // w31-routine/457: and a number states its rule.
    'entry 0: values[2].number "1,000.00" is not a decimal number: write it as 1000.00; a number in a structured entry is digits with an optional leading `-` or `+` and an optional `.` fraction, as in 1234.56 or -12.50, with no currency, space or `_`; unlike a Beancount file, it takes no thousands separator, parentheses or arithmetic',
  ])(
    "points a token refusal that states its rule at that rule: %s (w31-routine/452)",
    async (error) => {
      const caught = await unwrapFavaResponse(
        Promise.reject(
          new FavaApiError("bad input", 400, { success: false, error }),
        ),
        "add entries",
      ).catch((e: unknown) => e);
      expect(caught).toBeInstanceOf(BadUserInputError);
      expect(caught).toMatchObject({
        message: error,
        metadata: { hint: TOKEN_RULE_HINT },
      });
      expect(TOKEN_RULE_HINT).not.toContain("tools/list");
    },
  );

  it.each([
    "entry 0: tags[0] 42 is not a valid tag",
    'entry 0: meta.receipt id "receipt id" is not a valid metadata key',
    'entry 0: tolerance "abc" is not a decimal number',
    'entry 0: postings[0].units.number "999" has more than 28 significant digits',
  ])(
    "leaves a token refusal with no rule on the fallback: %s",
    async (error) => {
      const caught = await unwrapFavaResponse(
        Promise.reject(
          new FavaApiError("bad input", 400, { success: false, error }),
        ),
        "add entries",
      ).catch((e: unknown) => e);
      expect(caught).toBeInstanceOf(BadUserInputError);
      expect((caught as BadUserInputError).metadata?.hint).toBeUndefined();
    },
  );

  it("pins the ledger service's token-refusal wording it maps (w31-routine/452)", () => {
    const tokens = readFileSync(
      path.resolve(
        __dirname,
        "../../../../../ledger/src/features/ledger/utils/entry-tokens.ts",
      ),
      "utf8",
    );
    expect(tokens).toContain(
      "`entry ${idx}: ${field} ${JSON.stringify(value)} is not a valid ${noun}${refusalReason(kind, value)}`",
    );
    // The currency and date reasons the cases above quote (w31-routine/453).
    expect(tokens).toContain("`: a currency ${CURRENCY_RULE}`");
    expect(tokens).toContain("`: a date is ${DATE_RULE}`");
    // The account and metadata-key reasons (w31-routine/672).
    expect(tokens).toContain(
      "`: ${offer(kind, accountSpelling(value))}${ACCOUNT_RULE}; ${PART_START_RULE[kind]}`",
    );
    expect(tokens).toContain(
      "`: ${offer(kind, metadataKeySpelling(value))}a metadata key ${METADATA_KEY_RULE}`",
    );
  });

  it("pins the ledger service's number-refusal wording it maps (w31-routine/457)", () => {
    const build = readFileSync(
      path.resolve(
        __dirname,
        "../../../../../ledger/src/foundation/rustledger/entry-build.ts",
      ),
      "utf8",
    );
    expect(build).toContain(
      "`is not a decimal number: ${decimalRewrite(value)}${NUMBER_RULE}`",
    );
    const entries = readFileSync(
      path.resolve(__dirname, "../../../../../ledger/src/api/entries.ts"),
      "utf8",
    );
    expect(entries).toContain(
      "`entry ${idx}: ${field} ${JSON.stringify(value)} ${refusal}`",
    );
  });

  it("pins the ledger service's 'already exists' wording it maps (w31-routine/008)", () => {
    const middleware = readFileSync(
      path.resolve(
        __dirname,
        "../../../../../ledger/src/server/error-middleware.ts",
      ),
      "utf8",
    );
    expect(middleware).toContain(`\`\${path}${LEDGER_FILE_EXISTS_TAIL}\``);
  });

  it.each([
    "Entry conflict: it has changed since it was loaded",
    // The journal's entry writes after their own retries ran out: no file
    // `sha` to re-read (its commit-ledger-files operation).
    "Ledger conflict: the ledger changed under a concurrent write; please retry",
  ])(
    "leaves other 409s on the category fallback: %p (w23-routine/178)",
    async (error) => {
      const response = Promise.reject(
        new FavaApiError("conflict", 409, { success: false, error }),
      );

      const caught = await unwrapFavaResponse(response, "update entry").catch(
        (e: unknown) => e,
      );
      expect((caught as { metadata?: { hint?: string } }).metadata?.hint).toBe(
        undefined,
      );
    },
  );

  it("calls makeError with the underlying cause when the request itself rejects", async () => {
    const cause = new Error("pre-receive hook rejected the push");
    const response = Promise.reject(cause);
    const makeError = jest.fn(
      (c?: unknown) => new BadUserInputError(String(c)),
    );

    await expect(
      unwrapFavaResponse(response, "update ledger file", makeError),
    ).rejects.toThrow(BadUserInputError);
    expect(makeError).toHaveBeenCalledWith(cause);
  });

  it("calls makeError with an Error wrapping resolved.data.error when success is falsy and an error string is present", async () => {
    const response = {
      data: { success: false, data: null, error: "directive limit exceeded" },
    } as unknown as HttpResponse<Envelope<null>, ErrorResponse>;
    const makeError = jest.fn(
      (c?: unknown) =>
        new BadUserInputError(c instanceof Error ? c.message : String(c)),
    );

    await expect(
      unwrapFavaResponse(response, "update ledger file", makeError),
    ).rejects.toThrow(BadUserInputError);
    expect(makeError).toHaveBeenCalledWith(
      new Error("directive limit exceeded"),
    );
  });

  it("calls makeError with undefined when success is falsy and there is no error string", async () => {
    const response = makeResponse({ success: false, data: null });
    const makeError = jest.fn(() => new BadUserInputError("no cause"));

    await expect(
      unwrapFavaResponse(response, "update ledger file", makeError),
    ).rejects.toThrow(BadUserInputError);
    expect(makeError).toHaveBeenCalledWith(undefined);
  });

  it("passes through a thrown DomainError unchanged, even with makeError provided", async () => {
    const domainError = new ServiceUnavailableError("Ledger API");
    const response = Promise.reject(domainError);
    const makeError = jest.fn(
      () => new BadUserInputError("should not be used"),
    );

    await expect(
      unwrapFavaResponse(response, "update ledger file", makeError),
    ).rejects.toBe(domainError);
    expect(makeError).not.toHaveBeenCalled();
  });
});
