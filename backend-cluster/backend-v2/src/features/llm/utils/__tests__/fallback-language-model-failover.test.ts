import { APICallError, generateText } from "ai";
import type {
  LanguageModelV4,
  LanguageModelV4CallOptions,
} from "@ai-sdk/provider";
import { createAnthropic } from "@ai-sdk/anthropic";
import { createOpenAI } from "@ai-sdk/openai";
import { config } from "@/config/config";
import { createFallbackLanguageModel } from "../fallback-language-model";

jest.mock("@ai-sdk/anthropic", () => ({ createAnthropic: jest.fn() }));
jest.mock("@ai-sdk/openai", () => ({ createOpenAI: jest.fn() }));

/**
 * Pins the failover contract (w2/m30/t002): the Anthropic primary is tried
 * first; any primary failure falls through to the OpenAI fallback; a
 * non-retriable failure on the LAST provider propagates to the caller.
 */

const options = {} as LanguageModelV4CallOptions;

function stubProvider(
  doGenerate: jest.Mock,
  modelId = "stub-model",
): LanguageModelV4 {
  return {
    specificationVersion: "v4",
    provider: "stub",
    modelId,
    supportedUrls: {},
    doGenerate,
    doStream: jest.fn(),
  } as unknown as LanguageModelV4;
}

function arrange(anthropicGen: jest.Mock, openaiGen: jest.Mock) {
  (createAnthropic as jest.Mock).mockReturnValue(() =>
    stubProvider(anthropicGen),
  );
  (createOpenAI as jest.Mock).mockReturnValue(() => stubProvider(openaiGen));
}

const priorKeys = {
  anthropic: config.anthropic.apiKey,
  openai: config.openai.apiKey,
};

afterAll(() => {
  config.anthropic.apiKey = priorKeys.anthropic;
  config.openai.apiKey = priorKeys.openai;
});

describe("createFallbackLanguageModel failover order", () => {
  beforeEach(() => {
    config.anthropic.apiKey = "sk-ant-test";
    config.openai.apiKey = "sk-oai-test";
    jest.clearAllMocks();
  });

  it("falls through to the OpenAI provider when the primary fails", async () => {
    const anthropicGen = jest.fn().mockRejectedValue(new Error("primary down"));
    const openaiGen = jest.fn().mockResolvedValue({ ok: true });
    arrange(anthropicGen, openaiGen);

    const model = createFallbackLanguageModel() as unknown as LanguageModelV4;
    await expect(model.doGenerate(options)).resolves.toEqual({ ok: true });

    expect(anthropicGen).toHaveBeenCalledTimes(1);
    expect(openaiGen).toHaveBeenCalledTimes(1);
    expect(anthropicGen.mock.invocationCallOrder[0]).toBeLessThan(
      openaiGen.mock.invocationCallOrder[0],
    );
  });

  it("propagates a non-retriable failure from the last provider", async () => {
    const terminal = new APICallError({
      message: "schema rejected",
      url: "https://api.openai.invalid",
      requestBodyValues: {},
      statusCode: 400,
      isRetryable: false,
    });
    const anthropicGen = jest.fn().mockRejectedValue(new Error("primary down"));
    const openaiGen = jest.fn().mockRejectedValue(terminal);
    arrange(anthropicGen, openaiGen);

    const model = createFallbackLanguageModel() as unknown as LanguageModelV4;
    await expect(model.doGenerate(options)).rejects.toBe(terminal);
  });

  it("uses only the primary when no fallback key is set", async () => {
    config.openai.apiKey = "";
    const anthropicGen = jest.fn().mockResolvedValue({ ok: true });
    const openaiGen = jest.fn();
    arrange(anthropicGen, openaiGen);

    const model = createFallbackLanguageModel() as unknown as LanguageModelV4;
    await expect(model.doGenerate(options)).resolves.toEqual({ ok: true });
    expect(createOpenAI).not.toHaveBeenCalled();
  });

  it("uses only the fallback when no primary key is set", async () => {
    config.anthropic.apiKey = "";
    const anthropicGen = jest.fn();
    const openaiGen = jest.fn().mockResolvedValue({ ok: true });
    arrange(anthropicGen, openaiGen);

    const model = createFallbackLanguageModel() as unknown as LanguageModelV4;
    await expect(model.doGenerate(options)).resolves.toEqual({ ok: true });
    expect(createAnthropic).not.toHaveBeenCalled();
    expect(createOpenAI).toHaveBeenCalledWith({ apiKey: "sk-oai-test" });
  });

  // OpenAI refuses a call that asks for more output than the model writes, so a
  // cap sized for Claude would leave a large batch with no fallback.
  it.each([
    ["gpt-4o", 16_384],
    ["gpt-5-chat-latest", 16_384],
    ["an-unknown-model", 16_384],
    ["gpt-4.1-mini", 32_768],
    ["gpt-5.2", 46_384],
    ["o3", 46_384],
  ])(
    "asks %s for at most %d output tokens, and the primary for all of them",
    async (modelId, asked) => {
      const anthropicGen = jest
        .fn()
        .mockRejectedValue(new Error("primary down"));
      const openaiGen = jest.fn().mockResolvedValue({ ok: true });
      arrange(anthropicGen, openaiGen);
      (createOpenAI as jest.Mock).mockReturnValue(() =>
        stubProvider(openaiGen, modelId),
      );

      const model = createFallbackLanguageModel() as unknown as LanguageModelV4;
      await model.doGenerate({ ...options, maxOutputTokens: 46_384 });
      await model.doGenerate({ ...options, maxOutputTokens: 1_000 });
      await model.doGenerate(options);

      const caps = (generate: jest.Mock) =>
        generate.mock.calls.map(
          ([sent]: [LanguageModelV4CallOptions]) => sent.maxOutputTokens,
        );
      expect(caps(anthropicGen)).toEqual([46_384, 1_000, undefined]);
      expect(caps(openaiGen)).toEqual([asked, 1_000, undefined]);
    },
  );

  it("calls the provider models in config.llm", () => {
    const anthropicModel = jest.fn().mockReturnValue(stubProvider(jest.fn()));
    const openaiModel = jest.fn().mockReturnValue(stubProvider(jest.fn()));
    (createAnthropic as jest.Mock).mockReturnValue(anthropicModel);
    (createOpenAI as jest.Mock).mockReturnValue(openaiModel);

    const prior = { ...config.llm };
    config.llm.model = "claude-custom-1";
    config.llm.fallbackModel = "gpt-custom-2";
    try {
      createFallbackLanguageModel();
      expect(anthropicModel).toHaveBeenCalledWith("claude-custom-1");
      expect(openaiModel).toHaveBeenCalledWith("gpt-custom-2");
    } finally {
      Object.assign(config.llm, prior);
    }
  });
});

describe("createFallbackLanguageModel with no provider key", () => {
  beforeEach(() => {
    config.anthropic.apiKey = "";
    config.openai.apiKey = "";
  });

  // ADR029 D5: a missing key is permanent operator setup, so the call fails
  // once with CONFIGURATION_ERROR and the variables to set — the SDK's retry
  // loop must not spend its attempts on it.
  it("fails once with CONFIGURATION_ERROR and the hint, without retrying", async () => {
    const model = createFallbackLanguageModel() as LanguageModelV4;
    const doGenerate = jest.spyOn(model, "doGenerate");

    await expect(
      generateText({ model, prompt: "hello", maxRetries: 3 }),
    ).rejects.toMatchObject({
      category: "CONFIGURATION_ERROR",
      metadata: {
        hint: "Set ANTHROPIC_API_KEY or OPENAI_API_KEY (see .env.example)",
      },
    });
    expect(doGenerate).toHaveBeenCalledTimes(1);
  });
});
