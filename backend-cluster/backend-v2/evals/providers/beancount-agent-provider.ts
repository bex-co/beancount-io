import type {
  ApiProvider,
  CallApiContextParams,
  ProviderResponse,
} from "promptfoo";
import {
  createFallbackLanguageModel,
  isLlmConfigured,
} from "../../src/features/llm/utils/fallback-language-model";
import { BeancountAgent } from "../../src/features/ai-agent/service/agent-handler/beancount-agent";
import type { ToolContext } from "../../src/features/ai-agent/tools/types";

const STUB_FILE = {
  path: "main.bean",
  content:
    "2024-01-01 open Assets:Checking USD\n2024-01-01 open Expenses:Food USD\n",
  sha: "stub-sha",
};

/**
 * A stub ToolContext: the model calls real tools with real schemas, but
 * execution never touches Fava/Gitea/S3 — each service method the read tools
 * call returns canned data. Used to test
 * which tool the model chooses and with what arguments, not real side effects.
 */
function buildStubToolContext(): ToolContext {
  const services = {
    ledgerShell: {
      queryShellText: async () => ({
        text: "Assets:Checking  1234.56 USD",
        rowCount: 1,
      }),
    },
    ledgerRepo: {
      listDirContent: async () => [
        {
          name: STUB_FILE.path,
          path: STUB_FILE.path,
          type: "file",
          size: STUB_FILE.content.length,
          sha: STUB_FILE.sha,
          lastCommitSha: null,
          lastCommitterDate: null,
          lastAuthorDate: null,
        },
      ],
      getFilesContent: async () => [STUB_FILE],
    },
  } as unknown as ToolContext["services"];

  return {
    services,
    identity: {
      userId: "test-user-id",
      method: "session",
      scopes: new Set<string>(),
    },
    ledgerId: "testuser/testledger",
    llmService: {
      parseFile: async () => {
        throw new Error("parseFile not stubbed");
      },
      parseReceipt: async () => ({
        date: "2024-05-01",
        payee: "Test Cafe",
        description: "Lunch",
        amount: -12,
        currency: "USD",
        sourceAccount: "Assets:Checking",
        targetAccount: "Expenses:Food:Dining",
      }),
      suggestCategories: async () => [],
      invokeOpenAI: async () => {
        throw new Error("invokeOpenAI not stubbed");
      },
    },
    ledgerReceiptWorkflow: {
      insertReceiptTransaction: async () => ({ success: true }),
    },
  };
}

export default class BeancountAgentProvider implements ApiProvider {
  id(): string {
    return "beancount-agent";
  }

  async callApi(
    _prompt: string,
    context?: CallApiContextParams,
  ): Promise<ProviderResponse> {
    if (!isLlmConfigured()) {
      return {
        error:
          "ANTHROPIC_API_KEY or OPENAI_API_KEY is required to run LLM evals",
      };
    }
    const { userMessage } =
      (context?.vars?.params as { userMessage: string }) ?? {};
    try {
      const model = createFallbackLanguageModel();
      const agent = new BeancountAgent(model, buildStubToolContext());
      const result = await agent.generate([
        { role: "user", content: userMessage },
      ]);
      // result.toolCalls only reflects the LAST step (e.g. empty once the
      // agent's final step just summarizes an earlier tool's result in
      // text) — flatten across result.steps for the full trajectory.
      const toolCalls = result.steps.flatMap((step) =>
        step.toolCalls.map((tc) => ({
          toolName: tc.toolName,
          input: tc.input,
        })),
      );
      return {
        output: JSON.stringify({ toolCalls, text: result.text }),
      };
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  }
}
