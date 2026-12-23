import {
  APICallError,
  convertToModelMessages,
  DownloadError,
  JSONParseError,
  NoObjectGeneratedError,
  RetryError,
  TypeValidationError,
} from "ai";
import { ModelCallError, summarizeAiError } from "../ai-error-summary";

/**
 * A failed AI call is logged as its summary (w2/m2/007): the AI SDK's errors
 * carry the request they sent and the provider's reply, so the summary keeps
 * the fields that diagnose a failure and none of what the user sent.
 */

const STATEMENT_LINE = "2026-11-03,Rent to J. Doe,Apartment 4B,-2150.00";
const CHAT_MESSAGE = "Book my therapist copay under Expenses:Medical";
const SIGNATURE = "5f1c0ffee5f1c0ffee";
const UPLOAD_PATH =
  "https://assets.example.invalid/tmp/usr_alice/statement.png";
const PRESIGNED_URL = `${UPLOAD_PATH}?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=fixture-credential&X-Amz-Signature=${SIGNATURE}`;

/** The prompt as the Anthropic adapter sends it. */
const requestBodyValues = {
  model: "claude-fixture-1",
  max_tokens: 4096,
  system: [{ type: "text", text: "Extract every transaction." }],
  messages: [
    {
      role: "user",
      content: [
        { type: "text", text: `${CHAT_MESSAGE}\n${STATEMENT_LINE}` },
        { type: "image", source: { type: "url", url: PRESIGNED_URL } },
      ],
    },
  ],
};

function expectNothingSent(summary: unknown): void {
  const text = JSON.stringify(summary);
  for (const sent of [
    STATEMENT_LINE,
    CHAT_MESSAGE,
    // What `JSON.parse` quotes of a text it rejects.
    "Book my",
    SIGNATURE,
    "X-Amz-",
    "Extract every transaction",
  ])
    expect(text).not.toContain(sent);
}

function overloaded(): APICallError {
  const data = {
    type: "error",
    error: { type: "overloaded_error", message: "Overloaded" },
  };
  return new APICallError({
    message: "Overloaded",
    url: "https://api.anthropic.com/v1/messages?beta=true",
    requestBodyValues,
    statusCode: 529,
    responseHeaders: {
      "request-id": "req_011fixture",
      "content-type": "application/json",
    },
    // A reply that echoes the request, so dropping it is visible.
    responseBody: JSON.stringify({ ...data, echo: requestBodyValues }),
    isRetryable: true,
    data,
  });
}

describe("summarizeAiError", () => {
  it("keeps an APICallError's status, provider code, request id, model and retryability, and drops the request and reply", () => {
    const summary = summarizeAiError(overloaded());

    expect(summary).toEqual({
      name: "AI_APICallError",
      message: "Overloaded",
      statusCode: 529,
      code: "overloaded_error",
      isRetryable: true,
      url: "https://api.anthropic.com/v1/messages",
      model: "claude-fixture-1",
      requestId: "req_011fixture",
    });
    expectNothingSent(summary);
  });

  it("keeps a signed URL a provider message quotes to its origin and path", () => {
    const message = `Error while downloading ${PRESIGNED_URL}.`;
    const summary = summarizeAiError(
      new APICallError({
        message,
        url: "https://api.openai.com/v1/responses",
        requestBodyValues: { model: "gpt-fixture", input: [CHAT_MESSAGE] },
        statusCode: 400,
        responseHeaders: { "x-request-id": "req_openai_fixture" },
        responseBody: JSON.stringify({ error: { message } }),
        data: {
          error: {
            message,
            type: "invalid_request_error",
            param: "input",
            code: "invalid_image_url",
          },
        },
      }),
    );

    expect(summary).toMatchObject({
      message: `Error while downloading ${UPLOAD_PATH}`,
      statusCode: 400,
      code: "invalid_image_url",
      isRetryable: false,
      requestId: "req_openai_fixture",
    });
    expectNothingSent(summary);
  });

  it("summarises a RetryError by its reason, its attempts and its last failure", () => {
    const summary = summarizeAiError(
      new RetryError({
        message: "Failed after 3 attempts. Last error: Overloaded",
        reason: "maxRetriesExceeded",
        errors: [overloaded(), overloaded(), overloaded()],
      }),
    );

    expect(summary).toMatchObject({
      name: "AI_RetryError",
      message: "Failed after 3 attempts. Last error: Overloaded",
      reason: "maxRetriesExceeded",
      attempts: 3,
      lastError: { statusCode: 529, code: "overloaded_error" },
    });
    expectNothingSent(summary);
  });

  it("drops the model output an unparsable or invalid answer quotes, keeping why it failed", () => {
    const output = JSON.stringify({
      transactions: [{ payee: STATEMENT_LINE, description: CHAT_MESSAGE }],
    });
    const invalid = new NoObjectGeneratedError({
      message: "No object generated: response did not match schema.",
      cause: new TypeValidationError({
        value: JSON.parse(output),
        cause: new Error("Invalid input: expected number, received undefined"),
      }),
      text: output,
      response: {
        id: "resp_fixture",
        timestamp: new Date(0),
        modelId: "gpt-fixture",
      },
      usage: undefined as never,
      finishReason: "length",
    });
    const answer = `${CHAT_MESSAGE} ${STATEMENT_LINE}`;
    let parseFailure: unknown;
    try {
      JSON.parse(answer);
    } catch (error) {
      parseFailure = error;
    }
    expect((parseFailure as Error).message).toContain("Book my");
    const unparsable = new JSONParseError({
      text: answer,
      cause: parseFailure,
    });

    expect(summarizeAiError(invalid)).toMatchObject({
      name: "AI_NoObjectGeneratedError",
      message: "No object generated: response did not match schema.",
      finishReason: "length",
      cause: {
        name: "AI_TypeValidationError",
        message: "Type validation failed",
        cause: {
          message: "Invalid input: expected number, received undefined",
        },
      },
    });
    expect(summarizeAiError(unparsable)).toMatchObject({
      name: "AI_JSONParseError",
      message: "JSON parsing failed",
      cause: {
        name: "SyntaxError",
        message: `Unexpected token 'B', "…" is not valid JSON`,
      },
    });
    expectNothingSent(summarizeAiError(invalid));
    expectNothingSent(summarizeAiError(unparsable));
  });

  it("keeps a failed download's status and its URL without the signature", () => {
    const summary = summarizeAiError(
      new DownloadError({
        url: PRESIGNED_URL,
        statusCode: 403,
        statusText: "Forbidden",
      }),
    );

    expect(summary).toMatchObject({
      name: "AI_DownloadError",
      statusCode: 403,
      url: UPLOAD_PATH,
    });
    expect(summary.message).toContain(UPLOAD_PATH);
    expectNothingSent(summary);
  });

  it("drops the chat message a refused conversion carries", async () => {
    const refused = await convertToModelMessages([
      {
        id: "m1",
        role: "narrator",
        parts: [{ type: "text", text: CHAT_MESSAGE }],
      } as never,
    ]).then(
      () => undefined,
      (error: unknown) => error,
    );

    expect(JSON.stringify(refused)).toContain(CHAT_MESSAGE);
    expect(summarizeAiError(refused)).toEqual({
      name: "AI_MessageConversionError",
      message: "Unsupported role: narrator",
    });
  });

  it("follows a cause chain, as far as it goes and no further", () => {
    const wrapped = new Error("Receipt parse failed", {
      cause: new Error("Model call failed", { cause: overloaded() }),
    });
    const summary = summarizeAiError(wrapped);

    expect(summary).toMatchObject({
      name: "Error",
      message: "Receipt parse failed",
      cause: { cause: { name: "AI_APICallError", statusCode: 529 } },
    });
    expectNothingSent(summary);

    let deep: Error = overloaded();
    for (let i = 0; i < 10; i++)
      deep = new Error(`layer ${i}`, { cause: deep });
    expect(JSON.stringify(summarizeAiError(deep))).not.toContain("layer 5");
  });

  it("summarises a streamed error object and a thrown string the same way", () => {
    expect(
      summarizeAiError({ type: "overloaded_error", message: "Overloaded" }),
    ).toEqual({
      name: "Object",
      message: "Overloaded",
      code: "overloaded_error",
    });
    expect(summarizeAiError(`could not fetch ${PRESIGNED_URL}`)).toEqual({
      name: "string",
      message: `could not fetch ${UPLOAD_PATH}`,
    });
  });

  it("cuts its message at a whole character, as its characters bound promises", () => {
    const emoji = "\u{1F600}";
    const summary = summarizeAiError(
      new Error("x".repeat(499) + emoji + "y".repeat(20)),
    );

    expect(summary.message).toBe(`${"x".repeat(499)}${emoji}…`);
  });
});

describe("ModelCallError", () => {
  it("carries the summary as its message and fields, and not the AI SDK error", () => {
    const summary = summarizeAiError(
      new RetryError({
        message: "Failed after 3 attempts. Last error: Overloaded",
        reason: "maxRetriesExceeded",
        errors: [overloaded()],
      }),
    );
    const error = new ModelCallError(summary);

    expect(error.message).toBe(summary.message);
    expect(error.stack).toContain(`ModelCallError: ${summary.message}`);
    expect(error.cause).toBeUndefined();
    // Logged as an object, it reads as its name and summary.
    expect(JSON.parse(JSON.stringify(error))).toEqual({
      name: "ModelCallError",
      summary,
    });
  });
});
