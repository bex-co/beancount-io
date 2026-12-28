import { Writable } from "node:stream";
import type { ModelMessage } from "ai";
import winston from "winston";
import { config } from "@/config/config";
import { logger } from "@/shared/logger";
import { BeancountAgent } from "@/features/ai-agent/service/agent-handler/beancount-agent";
import type { ToolContext } from "@/features/ai-agent/tools/types";
import { createFallbackLanguageModel } from "../fallback-language-model";
import { LLMClient } from "../llm-client";

// The deployed logger: production's winston JSON format, one line per entry.
jest.mock("@/config/config", () => {
  const actual =
    jest.requireActual<typeof import("@/config/config")>("@/config/config");
  return { ...actual, config: { ...actual.config, env: "production" } };
});

/**
 * Every line a failed model call writes, as the production logger writes it
 * (w2/m2/007). The real Anthropic and OpenAI adapters run behind the
 * fallback model with only their HTTP faked: the primary is overloaded and
 * the fallback refuses the request, quoting the signed upload URL. The
 * failures are real AI SDK errors holding the prompt (a statement line, a
 * chat message, the signed URL) and replies that echo it; no line may carry
 * any of it, and each keeps what diagnoses the failure.
 */

const STATEMENT_LINE = "2026-11-03,Rent to J. Doe,Apartment 4B,-2150.00";
const CHAT_MESSAGE = "Book my therapist copay under Expenses:Medical";
const SIGNATURE = "5f1c0ffee5f1c0ffee";
const UPLOAD_PATH =
  "https://assets.example.invalid/tmp/usr_alice/statement.png";
const PRESIGNED_URL = `${UPLOAD_PATH}?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=fixture-credential&X-Amz-Signature=${SIGNATURE}`;
const SENT = [STATEMENT_LINE, CHAT_MESSAGE, SIGNATURE, "X-Amz-"];

const MESSAGES: ModelMessage[] = [
  {
    role: "user",
    content: [
      { type: "text", text: `${CHAT_MESSAGE}\n${STATEMENT_LINE}` },
      { type: "file", mediaType: "image/png", data: PRESIGNED_URL },
    ],
  },
];

const written: string[] = [];
const lines = () =>
  written.map((line) => JSON.parse(line) as Record<string, unknown>);

function expectNothingSent(text: string | undefined): void {
  for (const sent of SENT) expect(text ?? "").not.toContain(sent);
}

const prior = {
  anthropic: config.anthropic.apiKey,
  openai: config.openai.apiKey,
};

beforeAll(() => {
  const winstonInstance = (
    logger as unknown as { winstonInstance: winston.Logger }
  ).winstonInstance;
  winstonInstance.clear();
  winstonInstance.add(
    new winston.transports.Stream({
      stream: new Writable({
        write(chunk, _encoding, done) {
          written.push(...String(chunk).trim().split("\n"));
          done();
        },
      }),
    }),
  );
});

beforeEach(() => {
  written.length = 0;
  jest.spyOn(console, "error").mockImplementation(() => undefined);
  config.anthropic.apiKey = "fixture-anthropic";
  config.openai.apiKey = "fixture-openai";
  jest.spyOn(global, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    const request = JSON.parse(String(init?.body)) as unknown;
    if (url.endsWith("/messages"))
      return Response.json(
        {
          type: "error",
          error: { type: "overloaded_error", message: "Overloaded" },
          echo: request,
        },
        { status: 529, headers: { "request-id": "req_anthropic_fixture" } },
      );
    if (url.endsWith("/responses"))
      return Response.json(
        {
          error: {
            message: `Error while downloading ${PRESIGNED_URL}.`,
            type: "invalid_request_error",
            param: "input",
            code: "invalid_image_url",
          },
          echo: request,
        },
        { status: 400, headers: { "x-request-id": "req_openai_fixture" } },
      );
    throw new Error(`unexpected request to ${url}`);
  });
});

afterEach(() => jest.restoreAllMocks());

afterAll(() => {
  config.anthropic.apiKey = prior.anthropic;
  config.openai.apiKey = prior.openai;
});

/** The primary's failure, as the fallback model logs it before moving on. */
const primaryFailure = (call: "doGenerate" | "doStream") =>
  expect.objectContaining({
    level: "warn",
    module: "fallback-language-model",
    message: `LLM provider failed in ${call}, trying next`,
    provider: "anthropic.messages",
    modelId: config.llm.model,
    error: expect.objectContaining({
      name: "AI_APICallError",
      message: "Overloaded",
      statusCode: 529,
      code: "overloaded_error",
      isRetryable: true,
      url: "https://api.anthropic.com/v1/messages",
      requestId: "req_anthropic_fixture",
    }),
  });

/** The fallback's refusal, the call's last failure. */
const fallbackRefusal = expect.objectContaining({
  name: "AI_APICallError",
  message: `Error while downloading ${UPLOAD_PATH}`,
  statusCode: 400,
  code: "invalid_image_url",
  isRetryable: false,
  url: "https://api.openai.com/v1/responses",
  requestId: "req_openai_fixture",
});

describe("a failed model call's log lines", () => {
  it("are production JSON lines", () => {
    expect(logger.level).toBe("info");
  });

  it("name the provider, model, status and code of each failure, and carry nothing the call sent", async () => {
    const failure = await new LLMClient()
      .generate({
        system: "Extract every transaction.",
        messages: MESSAGES,
        maxOutputTokens: 256,
      })
      .then(
        () => undefined,
        (error: unknown) => error as Error,
      );

    // What a REST, GraphQL or MCP boundary, or an agent tool, logs and
    // answers with: the summary's message, never the provider's request.
    expect(failure).toMatchObject({
      name: "ModelCallError",
      message: `Error while downloading ${UPLOAD_PATH}`,
      summary: fallbackRefusal,
    });
    expectNothingSent(failure?.message);
    expectNothingSent(failure?.stack);
    expectNothingSent(JSON.stringify(failure));

    expect(written).toHaveLength(2);
    for (const line of written) expectNothingSent(line);
    expect(lines()).toEqual([
      primaryFailure("doGenerate"),
      expect.objectContaining({
        level: "warn",
        module: "llm-client",
        message: "Model call failed",
        error: fallbackRefusal,
      }),
    ]);
  });

  it("log a failed agent turn once, as its summary, and tell the client only that it failed", async () => {
    const agent = new BeancountAgent(
      createFallbackLanguageModel(),
      {} as ToolContext,
      "read",
    );

    const result = await agent.stream(MESSAGES, {
      experimental_download: async (files) => files.map(() => null),
    });
    const chunks: unknown[] = [];
    for await (const chunk of result.toUIMessageStream()) chunks.push(chunk);

    expect(chunks).toContainEqual(
      expect.objectContaining({
        type: "error",
        errorText: "An error occurred.",
      }),
    );
    // Nothing printed beside the logger.
    expect(console.error).not.toHaveBeenCalled();
    expect(written).toHaveLength(2);
    for (const line of written) expectNothingSent(line);
    expect(lines()).toEqual([
      primaryFailure("doStream"),
      expect.objectContaining({
        level: "error",
        module: "beancount-agent",
        message: "Agent stream failed",
        error: fallbackRefusal,
      }),
    ]);
  });
});
