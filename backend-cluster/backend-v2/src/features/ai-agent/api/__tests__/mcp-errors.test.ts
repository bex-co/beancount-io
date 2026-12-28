import { resolveMcpLedger } from "../mcp-context";
import { PLAN_WORDING } from "./directory-wording";
import {
  envelopeFromThrown,
  maskingFor,
  splitToolFailure,
  JSON_RPC_FORBIDDEN,
  JSON_RPC_INVALID_PARAMS,
  JSON_RPC_NOT_FOUND,
  JSON_RPC_SERVER_ERROR,
  jsonRpcCodeFor,
  McpRequestFailure,
  renderErrorText,
} from "../mcp-errors";
import { favaApiErrorToDomainError } from "@/foundation/fava/error-to-domain";
import {
  AUTHORIZATION_ACTIONS,
  AuthorizationService,
  ledgerResource,
  userResource,
} from "@/server/api/authorization";
import { FavaApiError } from "@/foundation/fava/api-client";
import { runToolSafely } from "@/features/ai-agent/utils/run-tool";
import { requestInProgressConflict } from "@/features/ledger/utils/entry-write-idempotency";
import {
  BadUserInputError,
  ConfigurationError,
  NewLedgerErrorsError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  PremiumRequiredError,
  RateLimitedError,
  ResourceLimitReachedError,
  UnbalancedTransactionError,
} from "@/shared/errors";

/**
 * w2/m28:t003. The audit found four failure dialects in one session; these pin
 * the one that replaced them. Every case asserts both halves an agent uses —
 * the machine code it branches on and the hint it acts on — because a code
 * with a generic hint is only half the fix.
 */
describe("envelopeFromThrown", () => {
  it("carries a DomainError's category as the machine code", () => {
    expect(envelopeFromThrown(new ForbiddenError("nope")).code).toBe(
      "FORBIDDEN",
    );
    expect(
      envelopeFromThrown(new NotFoundError("Ledger", "alice/ghost")).code,
    ).toBe("NOT_FOUND");
    expect(envelopeFromThrown(new ConflictError("Entry", "changed")).code).toBe(
      "CONFLICT",
    );
  });

  it("prefers the error's own hint over the category's", () => {
    const envelope = envelopeFromThrown(
      new ConfigurationError(
        "Object storage is not configured",
        "Set TEMP_ASSETS_AWS_S3_BUCKET (see .env.example)",
      ),
    );
    expect(envelope.code).toBe("CONFIGURATION_ERROR");
    expect(envelope.hint).toBe(
      "Set TEMP_ASSETS_AWS_S3_BUCKET (see .env.example)",
    );
  });

  // w23-routine/099: the fallback hint points at the refusing surface's
  // catalog — tools/list on tools, resources/templates/list on
  // resources, prompts/list on prompts.
  it.each([
    ["tool", undefined, "tools/list"],
    ["resource", undefined, "resources/templates/list"],
    ["prompt", undefined, "prompts/list"],
  ] as const)("points the %s fallback at %s", (surface, template, catalog) => {
    const envelope = envelopeFromThrown(
      new BadUserInputError("limit: Too small"),
      { surface, template },
    );
    expect(envelope.code).toBe("BAD_USER_INPUT");
    expect(envelope.hint).toContain(catalog);
  });

  it("names the refusing template on a resource read", () => {
    const envelope = envelopeFromThrown(
      new BadUserInputError("limit: Too small"),
      { surface: "resource", template: "ledgerJournal" },
    );
    expect(envelope.hint).toContain("`ledgerJournal`");
  });

  it("keeps the throw site's hint ahead of the surface fallback", () => {
    const envelope = envelopeFromThrown(
      new NotFoundError("Resource", "x", "Call `resources/templates/list`."),
      { surface: "resource", template: "ledgerJournal" },
    );
    expect(envelope.hint).toBe("Call `resources/templates/list`.");
  });

  it("names the next call for the refusals the audit actually hit", () => {
    // Thrown for real rather than reconstructed: the hint is the throw site's
    // to declare (w2/013), so a test that built its own error would prove
    // nothing about what `resolveMcpLedger` actually refuses with.
    const unpinned = { identity: { userId: "u" } } as never;
    expect(() => resolveMcpLedger(unpinned)).toThrow();
    try {
      resolveMcpLedger(unpinned);
    } catch (error) {
      expect(envelopeFromThrown(error).hint).toMatch(/listLedgers/);
    }

    const pinned = {
      identity: { userId: "u", ledgerScope: "alice/main" },
    } as never;
    try {
      resolveMcpLedger(pinned, "mallory/secret");
    } catch (error) {
      expect(envelopeFromThrown(error).hint).toMatch(
        /pinned to alice\/main[\s\S]*follows its ledger across a rename/,
      );
    }
  });

  it("falls back to the category hint when the throw site named none", () => {
    // No prose matching left: a refusal that says nothing specific gets its
    // category's advice, and a reworded message cannot change which.
    expect(
      envelopeFromThrown(
        new ConflictError("Entry", "it has changed since it was loaded"),
      ).hint,
    ).toMatch(/getEntryContext/);
    expect(
      envelopeFromThrown(
        new ConflictError("Entry", "totally different wording"),
      ).hint,
    ).toMatch(/getEntryContext/);
  });

  it("does not let the word 'scope' in a message hijack the hint", () => {
    // The deleted /scope/i pattern matched any message containing
    // "ledgerScope", handing a not-found or conflict the credential-scope
    // advice. Category now decides.
    expect(
      envelopeFromThrown(
        new BadUserInputError("ledgerScope must be owner/name"),
      ).hint,
    ).toMatch(/tools\/list publishes each tool's input schema|`tools\/list`/);
  });

  /**
   * w5/042. The CONFLICT fallback is about re-reading an entry's hash, which
   * sent an agent that had picked a taken ledger name off to edit entries.
   */
  it("tells a ledger-name conflict to pick another name, not to re-read an entry", () => {
    const envelope = envelopeFromThrown(
      favaApiErrorToDomainError(
        new FavaApiError("duplicate", 400, {
          success: false,
          error: "Ledger name conflict",
          code: "ledger_name_already_exists",
        }),
        "create ledger",
      ),
    );
    expect(envelope.code).toBe("CONFLICT");
    expect(envelope.hint).toMatch(/different ledger name/);
    expect(envelope.hint).toContain("listLedgers");
    expect(envelope.hint).not.toContain("getEntryContext");
  });

  it("refuses entries that would break the ledger with a fix-or-allowInvalid hint", () => {
    // The structured-write twin of the text-append refusal (w0/m2): the
    // ledger service names each new error, and the agent learns its options.
    const domain = favaApiErrorToDomainError(
      new FavaApiError("refused", 400, {
        success: false,
        error:
          "adding these entries would introduce 1 new bean-check error: Duplicate open directive for Assets:Cash (main.bean:3)",
        code: "NEW_LEDGER_ERRORS",
        details: {
          count: 1,
          detail: "Duplicate open directive for Assets:Cash (main.bean:3)",
        },
      }),
      "add entries",
    );
    expect(domain.message).toBe(
      "Validation failed for entries: adding these entries would introduce 1 new bean-check error: Duplicate open directive for Assets:Cash (main.bean:3)",
    );
    const envelope = envelopeFromThrown(domain);
    expect(envelope.code).toBe("VALIDATION_FAILED");
    expect(envelope.hint).toMatch(/allowInvalid/);
    expect(envelope.hint).toMatch(/names each new error/);
    // Apps read the named errors from metadata (GraphQL extensions, REST
    // error.metadata) rather than parsing the message.
    expect(domain).toMatchObject({
      metadata: {
        field: "entries",
        newLedgerErrors:
          "Duplicate open directive for Assets:Cash (main.bean:3)",
      },
    });
  });

  it("takes a would-break refusal's count and named errors from the ledger's details", () => {
    const named = "A (main.bean:1); B (main.bean:2)";
    const domain = favaApiErrorToDomainError(
      new FavaApiError("refused", 400, {
        success: false,
        error: `adding these entries would introduce 2 new bean-check errors: ${named}`,
        code: "NEW_LEDGER_ERRORS",
        details: { count: 2, detail: named },
      }),
      "add entries",
    );
    expect(domain.message).toBe(
      `Validation failed for entries: adding these entries would introduce 2 new bean-check errors: ${named}`,
    );
    expect(domain).toMatchObject({ metadata: { newLedgerErrors: named } });
    // MCP carries the field too (w23-routine/077): it named them only in prose.
    expect(envelopeFromThrown(domain).newLedgerErrors).toBe(named);
  });

  // w23-routine/093: the joined detail is all the wording there is to read on
  // this path, so a parse error anywhere in it flips the hint.
  it("says the edit itself is invalid when the ledger's detail names a parse error", () => {
    const domain = favaApiErrorToDomainError(
      new FavaApiError("refused", 400, {
        success: false,
        error: "would introduce 1 new bean-check error",
        code: "NEW_LEDGER_ERRORS",
        details: {
          count: 1,
          action: "update",
          detail: "parse error: unexpected input (main.bean:5)",
        },
      }),
      "edit entry source",
    );
    expect(envelopeFromThrown(domain).hint).toMatch(
      /edit is not valid Beancount/,
    );
    expect(envelopeFromThrown(domain).hint).not.toMatch(
      /valid Beancount but would break/,
    );
  });

  it("keeps the valid-but-breaks hint when the ledger's detail has no parse error", () => {
    const domain = favaApiErrorToDomainError(
      new FavaApiError("refused", 400, {
        success: false,
        error: "would introduce 1 new bean-check error",
        code: "NEW_LEDGER_ERRORS",
        details: {
          count: 1,
          action: "update",
          detail: "Account Expenses:NotOpened was never opened",
        },
      }),
      "edit entry source",
    );
    expect(envelopeFromThrown(domain).hint).toMatch(
      /valid Beancount but would break/,
    );
  });

  // w23-routine/074: the ledger service's body refusal surfaced as SERVICE_UNAVAILABLE
  // "a dependency is down, retry", and the caller retried forever.
  it("tells a change too large for the ledger service to split, not to retry", () => {
    const domain = favaApiErrorToDomainError(
      new FavaApiError("Payload Too Large", 413, {
        success: false,
        error: "request body exceeds the ledger service's limit",
      }),
      "check projected ledger",
    );
    expect(domain).toBeInstanceOf(BadUserInputError);
    expect(envelopeFromThrown(domain)).toMatchObject({
      code: "BAD_USER_INPUT",
      message:
        "the change is too large to validate in one request; split it into smaller batches",
    });
  });

  // w23-routine/104: a stray ledger 431 (unbounded value forwarded to a GET past
  // Node's 16 KiB header budget) fell into the default branch and read as
  // a retryable server fault.
  it("tells an overlong ledger URL to shorten, not to retry", () => {
    const domain = favaApiErrorToDomainError(
      new FavaApiError("Request Header Fields Too Large", 431, {
        success: false,
        error: "request URL too long",
      }),
      "get ledger journal entries",
    );
    expect(domain).toBeInstanceOf(BadUserInputError);
    expect(envelopeFromThrown(domain)).toMatchObject({
      code: "BAD_USER_INPUT",
      message:
        "the request URL exceeded the ledger's length limit; shorten the value or split it into smaller requests",
    });
  });

  it("carries retryAfter for a rate-limit refusal", () => {
    const envelope = envelopeFromThrown(new RateLimitedError(42));
    expect(envelope.code).toBe("RATE_LIMITED");
    expect(envelope.retryAfter).toBe(42);
    expect(envelope.hint).toBe(
      "Wait `retryAfter` seconds before the next call. Reads have a much larger budget than writes; batch writes rather than looping.",
    );
    expect(renderErrorText(envelope)).toContain("\nRetry after: 42s");
  });

  // w31-routine/554: an upstream 429 without Retry-After leaves `retryAfter`
  // absent; the fallback hint must not tell callers to read a missing field.
  it("does not refer to retryAfter in the fallback hint when retryAfter is absent", () => {
    for (const options of [{}, { surface: "resource" as const }]) {
      const envelope = envelopeFromThrown(new RateLimitedError(), options);
      expect(envelope.code).toBe("RATE_LIMITED");
      expect(envelope.retryAfter).toBeUndefined();
      expect(envelope.hint).not.toContain("retryAfter");
      expect(envelope.hint).toMatch(/batch writes/i);
      expect(renderErrorText(envelope)).not.toContain("Retry after:");
      expect(renderErrorText(envelope)).not.toContain("retryAfter");
    }
  });

  it("keeps an explicit hint on a rate-limit refusal without retryAfter", () => {
    const envelope = envelopeFromThrown(
      new RateLimitedError(undefined, "Shared quota busy", {
        hint: "Wait for the shared window to reset.",
      }),
    );
    expect(envelope.code).toBe("RATE_LIMITED");
    expect(envelope.retryAfter).toBeUndefined();
    expect(envelope.hint).toBe("Wait for the shared window to reset.");
  });

  it("gives an unbalanced transaction the residual in its hint", () => {
    const envelope = envelopeFromThrown(
      new UnbalancedTransactionError("does not balance", "5 USD"),
    );
    expect(envelope.code).toBe("UNBALANCED");
    expect(envelope.hint).toMatch(/5 USD/);
    expect(envelope.hint).toMatch(/allowInvalid/);
  });

  it("reads a tool guard's NotFoundError as NOT_FOUND", () => {
    const envelope = envelopeFromThrown(new NotFoundError("File", "nope.bean"));
    expect(envelope.code).toBe("NOT_FOUND");
    expect(envelope.hint).toMatch(/listLedgerFiles/);
  });

  // w1/189: the category comes from the error's class, never its prose.
  it("reads a plain error that says not found as unexpected", () => {
    const envelope = envelopeFromThrown(
      new Error("No such file in alice/main: nope.bean"),
    );
    expect(envelope.code).toBe("INTERNAL_SERVER_ERROR");
  });

  it("reduces a Zod issue dump to the field that is wrong", () => {
    const issues = JSON.stringify([
      { path: ["entries", 0, "date"], message: "Required" },
    ]);
    const envelope = envelopeFromThrown(new Error(issues));
    expect(envelope.code).toBe("BAD_USER_INPUT");
    expect(envelope.message).toBe("entries.0.date: Required");
  });

  it("falls back to an internal-error envelope rather than throwing", () => {
    const envelope = envelopeFromThrown("a string nobody expected");
    expect(envelope.code).toBe("INTERNAL_SERVER_ERROR");
    expect(envelope.hint).not.toBe("");
  });
});

describe("splitToolFailure", () => {
  it("rebuilds the envelope from what runToolSafely preserved", () => {
    expect(
      splitToolFailure({
        ok: false,
        error: "Rate limit exceeded",
        errorCode: "RATE_LIMITED",
        errorHint: "wait 30s",
        retryAfter: 30,
      }).envelope,
    ).toEqual({
      code: "RATE_LIMITED",
      message: "Rate limit exceeded",
      hint: "wait 30s",
      retryAfter: 30,
    });
  });

  it("still produces a code and hint for a bare string failure", () => {
    const { envelope } = splitToolFailure({
      ok: false,
      error: "No such file in alice/main: nope.bean",
    });
    // Uncoded means no DomainError shaped it, whatever the text (w1/189).
    expect(envelope.code).toBe("INTERNAL_SERVER_ERROR");
    expect(envelope.hint).toMatch(/\S/);
  });

  /**
   * The carrier fields become the envelope; letting them travel on as loose
   * fields too would put a second, half-shaped error dialect on the wire.
   */
  it("keeps the failure's own payload and drops the carriers", () => {
    const { envelope, rest } = splitToolFailure({
      ok: false,
      error: "PR is no longer open",
      errorCode: "CONFLICT",
      errorHint: "re-read it",
      retryAfter: 5,
      result: { success: false, message: "PR is no longer open" },
    });
    expect(rest).toEqual({
      result: { success: false, message: "PR is no longer open" },
    });
    expect(envelope.code).toBe("CONFLICT");
  });

  // w23-routine/077: a refused write's named errors survive runToolSafely into the
  // envelope, and do not also travel on as a loose field.
  it("carries a refused write's newLedgerErrors into the envelope", async () => {
    const named = "A (main.bean:1); B (main.bean:2)";
    const failure = await runToolSafely({
      execute: async () => {
        throw new NewLedgerErrorsError("text", 2, named);
      },
      logger: { warn: () => {}, error: () => {} } as never,
      message: "append",
    });
    const { envelope, rest } = splitToolFailure(
      failure as unknown as Record<string, unknown>,
    );
    expect(envelope).toMatchObject({
      code: "VALIDATION_FAILED",
      newLedgerErrors: named,
    });
    expect(rest).toEqual({});
    expect(
      splitToolFailure({ ok: false, error: "x", errorCode: "CONFLICT" })
        .envelope,
    ).not.toHaveProperty("newLedgerErrors");
  });

  // w31-routine/391: which CONFLICT it is reaches tools and resources alike, inside
  // the envelope and never as a loose field, and the rest of the metadata
  // stays off.
  it("carries a conflict's reasonCode and requestInProgress into the envelope", async () => {
    const conflict = requestInProgressConflict(
      "Entry write",
      "A write with this requestId is still in progress",
      "Wait and repeat the same call with the same requestId.",
    );
    const failure = await runToolSafely({
      execute: async () => {
        throw conflict;
      },
      logger: { warn: () => {}, error: () => {} } as never,
      message: "append",
    });
    const { envelope, rest } = splitToolFailure(
      failure as unknown as Record<string, unknown>,
    );
    const expected = {
      code: "CONFLICT",
      reasonCode: "REQUEST_IN_PROGRESS",
      requestInProgress: true,
      hint: "Wait and repeat the same call with the same requestId.",
    };
    expect(envelope).toMatchObject(expected);
    expect(rest).toEqual({});
    expect(envelopeFromThrown(conflict)).toMatchObject(expected);
    expect(envelopeFromThrown(conflict)).not.toHaveProperty("resource");
    const stale = envelopeFromThrown(new ConflictError("Entry", "changed"));
    expect(stale).not.toHaveProperty("reasonCode");
    expect(stale).not.toHaveProperty("requestInProgress");
  });

  // w31-routine/554: tool failures returned through runToolSafely obey the
  // same rule as thrown failures when RATE_LIMITED has no retryAfter.
  it("matches RATE_LIMITED fallback hint to whether retryAfter is present", async () => {
    const withRetry = await runToolSafely({
      execute: async () => {
        throw new RateLimitedError(30);
      },
      logger: { warn: () => {}, error: () => {} } as never,
      message: "read",
    });
    const withRetryEnv = splitToolFailure(
      withRetry as unknown as Record<string, unknown>,
    ).envelope;
    expect(withRetryEnv.code).toBe("RATE_LIMITED");
    expect(withRetryEnv.retryAfter).toBe(30);
    expect(withRetryEnv.hint).toBe(
      "Wait `retryAfter` seconds before the next call. Reads have a much larger budget than writes; batch writes rather than looping.",
    );

    const withoutRetry = await runToolSafely({
      execute: async () => {
        throw new RateLimitedError();
      },
      logger: { warn: () => {}, error: () => {} } as never,
      message: "read",
    });
    const withoutRetryEnv = splitToolFailure(
      withoutRetry as unknown as Record<string, unknown>,
    ).envelope;
    expect(withoutRetryEnv.code).toBe("RATE_LIMITED");
    expect(withoutRetryEnv.retryAfter).toBeUndefined();
    expect(withoutRetryEnv.hint).not.toContain("retryAfter");
    expect(withoutRetryEnv.hint).toMatch(/batch writes/i);

    const explicitHint = splitToolFailure({
      ok: false,
      error: "Too many requests",
      errorCode: "RATE_LIMITED",
      errorHint: "Custom backoff advice",
    }).envelope;
    expect(explicitHint.hint).toBe("Custom backoff advice");
  });

  // w31-routine/661: the ledger's full-queue refusal reached a write preview
  // as "Too many requests" with no wait and the hint for the caller's budget.
  it("reports the ledger's full queue as a busy server, with its wait", async () => {
    const capacity =
      "Ledger processing capacity is full. Please retry shortly.";
    const result = await runToolSafely({
      execute: async () => {
        throw favaApiErrorToDomainError(
          new FavaApiError(
            capacity,
            429,
            { success: false, error: capacity } as never,
            false,
            1,
          ),
          "preview file operations",
        );
      },
      logger: { warn: () => {}, error: () => {} } as never,
      message: "Failed to commit file operations",
      formatError: (msg) => `preview refused: ${msg}`,
    });
    const { envelope } = splitToolFailure(
      result as unknown as Record<string, unknown>,
    );
    expect(envelope).toMatchObject({
      code: "RATE_LIMITED",
      message: `preview refused: ${capacity}`,
      retryAfter: 1,
    });
    expect(envelope.hint).toContain("busy");
    expect(envelope.hint).toContain("not your rate limit");
    expect(envelope.hint).not.toMatch(/budget than writes|batch writes/);
    expect(renderErrorText(envelope)).toContain("\nRetry after: 1s");
  });
});

/**
 * ADR 0007 D7 (w5/028). An unexpected error's message was written for whoever
 * reads logs, so production replaces it; anything shaped for the caller — a
 * DomainError, a Zod refusal, a tool guard's own not-found — keeps its words.
 */
describe("production masking of unexpected errors", () => {
  const production = maskingFor({ env: "production" });

  it("masks only in production", () => {
    expect(maskingFor({ env: "production" }).maskUnexpected).toBe(true);
    expect(maskingFor({ env: "development" }).maskUnexpected).toBe(false);
    expect(maskingFor({}).maskUnexpected).toBe(false);
    expect(
      envelopeFromThrown(new RangeError("Invalid time value")).message,
    ).toBe("Invalid time value");
  });

  it("replaces an unexpected throw's message and keeps its category and hint", () => {
    const envelope = envelopeFromThrown(
      new RangeError("Invalid time value"),
      production,
    );
    expect(envelope).toEqual({
      code: "INTERNAL_SERVER_ERROR",
      message: "Internal server error",
      hint: expect.stringMatching(/Retry once/),
    });
  });

  it("replaces an uncoded tool failure's message the same way", () => {
    const { envelope, rest } = splitToolFailure(
      { ok: false, error: 'select * from "api_keys" where digest = $1', n: 1 },
      production,
    );
    expect(envelope.code).toBe("INTERNAL_SERVER_ERROR");
    expect(envelope.message).toBe("Internal server error");
    expect(rest).toEqual({ n: 1 });
  });

  it("leaves everything written for the caller alone", () => {
    expect(
      envelopeFromThrown(
        new BadUserInputError("date is not a date"),
        production,
      ).message,
    ).toBe("date is not a date");
    expect(
      envelopeFromThrown(
        new ConfigurationError("Object storage is not configured"),
        production,
      ).message,
    ).toBe("Object storage is not configured");
    expect(
      envelopeFromThrown(new NotFoundError("File", "nope.bean"), production),
    ).toMatchObject({
      code: "NOT_FOUND",
      message: "File with ID 'nope.bean' not found",
    });
    expect(
      splitToolFailure(
        {
          ok: false,
          error: "upstream refused the write",
          errorCode: "INTERNAL_SERVER_ERROR",
        },
        production,
      ).envelope.message,
    ).toBe("upstream refused the write");
    expect(
      splitToolFailure(
        {
          ok: false,
          error: "File with ID 'main.bean' not found",
          errorCode: "NOT_FOUND",
        },
        production,
      ).envelope,
    ).toMatchObject({
      code: "NOT_FOUND",
      message: "File with ID 'main.bean' not found",
    });
  });

  /**
   * w1/189: a failed insert's SQL quoted "Plaid Item not found" from its
   * parameters, was read as NOT_FOUND, and reached the caller verbatim with
   * the user id in it.
   */
  it("masks an unexpected error whose text says not found", () => {
    const sql =
      'Failed query: insert into "plaid_sync_logs" values ($1) params: usr_1,,manual,failed,Plaid Item not found';
    expect(envelopeFromThrown(new Error(sql), production)).toEqual({
      code: "INTERNAL_SERVER_ERROR",
      message: "Internal server error",
      hint: expect.stringMatching(/\S/),
    });
    expect(
      splitToolFailure({ ok: false, error: sql }, production).envelope,
    ).toMatchObject({
      code: "INTERNAL_SERVER_ERROR",
      message: "Internal server error",
    });
  });
});

describe("JSON-RPC codes", () => {
  it.each([
    ["BAD_USER_INPUT", JSON_RPC_INVALID_PARAMS],
    ["VALIDATION_FAILED", JSON_RPC_INVALID_PARAMS],
    ["UNBALANCED", JSON_RPC_INVALID_PARAMS],
    ["NOT_FOUND", JSON_RPC_NOT_FOUND],
    ["FORBIDDEN", JSON_RPC_FORBIDDEN],
    ["UNAUTHENTICATED", JSON_RPC_FORBIDDEN],
    ["CONFLICT", JSON_RPC_SERVER_ERROR],
    ["RATE_LIMITED", JSON_RPC_SERVER_ERROR],
  ])("maps %s to %i", (code, expected) => {
    expect(jsonRpcCodeFor(code)).toBe(expected);
  });

  /**
   * The audit reported `MCP error -32602: MCP error -32602: …`. The client's
   * SDK adds one prefix on receipt, so the server must send none — which is
   * why this is a plain Error carrying a numeric `code` and not the SDK's
   * `McpError`, whose constructor stamps the prefix on.
   */
  it("gives a resource failure's message the code and hint, without the SDK prefix", () => {
    const failure = new McpRequestFailure({
      code: "NOT_FOUND",
      message: "No such file in alice/main: nope.bean",
      hint: "list them first",
    });
    // A host that shows only the message reads what a tool refusal's text
    // leads with (w23-routine/m44/t005); the client adds the one `MCP error` prefix.
    expect(failure.message).toBe(
      "NOT_FOUND: No such file in alice/main: nope.bean\nHint: list them first",
    );
    expect(failure.message).not.toMatch(/MCP error/);
    expect(failure.code).toBe(JSON_RPC_NOT_FOUND);
    expect(failure.data.hint).toBe("list them first");
  });
});

describe("renderErrorText", () => {
  it("says the same thing as the structured half", () => {
    expect(
      renderErrorText({
        code: "RATE_LIMITED",
        message: "Rate limit exceeded",
        hint: "back off",
        retryAfter: 12,
      }),
    ).toBe(
      "RATE_LIMITED: Rate limit exceeded\nHint: back off\nRetry after: 12s",
    );
  });

  it("omits the retry line when there is nothing to retry after", () => {
    expect(
      renderErrorText({ code: "FORBIDDEN", message: "nope", hint: "ask" }),
    ).toBe("FORBIDDEN: nope\nHint: ask");
  });
});

describe("plan wording stays off MCP", () => {
  // ADR 019, 2026-10-09 amendment: the connector directories forbid an app to
  // display plans or promote upgrades. The domain messages are written for the
  // dashboard, so MCP keeps their facts and drops the upsell.

  it("keeps a limit's numbers and drops the upgrade sentence", () => {
    const envelope = envelopeFromThrown(
      new ResourceLimitReachedError("Ledger", 1, 1),
    );
    expect(envelope.code).toBe("RESOURCE_LIMIT_REACHED");
    expect(envelope.message).toBe(
      "Ledger limit reached. Maximum: 1, Current: 1.",
    );
    expect(envelope.message).not.toMatch(PLAN_WORDING);
    expect(envelope.hint).not.toMatch(PLAN_WORDING);
  });

  it("keeps a custom limit message that never mentioned a plan", () => {
    const message =
      "Directive limit reached. Delete entries to get back under it.";
    expect(
      envelopeFromThrown(
        new ResourceLimitReachedError("Directive", 10, 11, message),
      ).message,
    ).toBe(message);
  });

  it("states a premium-only refusal without naming a plan", () => {
    const envelope = envelopeFromThrown(new PremiumRequiredError("API keys"));
    expect(envelope.code).toBe("PREMIUM_REQUIRED");
    expect(envelope.message).not.toMatch(PLAN_WORDING);
    expect(envelope.message.length).toBeGreaterThan(0);
    expect(envelope.hint).not.toMatch(PLAN_WORDING);
  });

  it("holds for a failure a tool returns, not only one it throws", () => {
    const { envelope } = splitToolFailure({
      ok: false,
      error: "Directive limit reached. Upgrade to Premium to continue.",
      errorCode: "RESOURCE_LIMIT_REACHED",
      errorHint: "Upgrade for more.",
    });

    expect(envelope.message).toBe("Directive limit reached.");
    expect(envelope.hint).toBe(
      "The account is at its limit for this resource; removing something frees room.",
    );
  });

  it("leaves a tool's other failures alone", () => {
    const { envelope } = splitToolFailure({
      ok: false,
      error: "Paid invoices need a date.",
      errorCode: "BAD_USER_INPUT",
    });

    expect(envelope.message).toBe("Paid invoices need a date.");
  });

  it("drops plan wording from a throw-site hint too", () => {
    const error = new ResourceLimitReachedError("Ledger", 1, 1);
    (error as { metadata?: unknown }).metadata = {
      hint: "Upgrade your plan to add more.",
    };
    expect(envelopeFromThrown(error).hint).not.toMatch(PLAN_WORDING);
  });
});

/**
 * w1/206. Every FORBIDDEN carried one fallback — "check
 * `beancount://{owner}/{name}/metadata` for your permission on the ledger" —
 * so the account feed read with an API key, and another user's profile, were
 * sent to a ledger that had nothing to do with either.
 */
describe("FORBIDDEN hints for denials no ledger is behind", () => {
  const principal = (method: "apikey" | "oauth") => ({
    userId: "usr_alice",
    method,
    scopes: new Set(["ledger.read", "ledger.write", "ledger.admin"]),
    tokenId: "tok_1",
  });
  const refusal = async (
    input: Parameters<AuthorizationService["authorizeOrThrow"]>[0],
    allowed = true,
  ) => {
    const error = await new AuthorizationService({
      check: async () => allowed,
    })
      .authorizeOrThrow(input)
      .catch((caught: unknown) => caught);
    return envelopeFromThrown(error, {
      surface: "resource",
      template: "x",
    });
  };

  it("names the credentials the account feed accepts, for an API key", async () => {
    const envelope = await refusal({
      principal: principal("apikey") as never,
      action: AUTHORIZATION_ACTIONS.USER_SOCIAL_FEED_READ,
      resource: userResource("usr_alice"),
    });
    expect(envelope.code).toBe("FORBIDDEN");
    expect(envelope.hint).toBe(
      "This operation accepts a signed-in browser session or an OAuth connection.",
    );
    expect(envelope.hint).not.toContain("metadata");
  });

  it("says another user's profile is out of reach, not a ledger permission", async () => {
    const envelope = await refusal(
      {
        principal: principal("oauth") as never,
        action: AUTHORIZATION_ACTIONS.USER_PROFILE_READ,
        resource: userResource("usr_bob"),
      },
      false,
    );
    expect(envelope.code).toBe("FORBIDDEN");
    expect(envelope.hint).toBe(
      "This operation reaches only the credential's own account.",
    );
  });

  it("keeps the ledger pointer for a ledger write the credential lacks scope for", async () => {
    const envelope = await refusal({
      principal: {
        ...principal("oauth"),
        scopes: new Set(["ledger.read"]),
      } as never,
      action: AUTHORIZATION_ACTIONS.LEDGER_FILES_WRITE,
      resource: ledgerResource("alice/main"),
    });
    expect(envelope.code).toBe("FORBIDDEN");
    expect(envelope.hint).toBe(
      'Use a credential that holds the "ledger.write" scope.',
    );
  });
});
