import {
  convertToModelMessages,
  pipeUIMessageStreamToResponse,
  type UIMessage,
} from "ai";
import type { LanguageModel } from "ai";
import type { ServerResponse } from "node:http";
import { logger } from "@/shared/logger";
import { BadUserInputError } from "@/shared/errors";
import type { IAiCfoUsageService } from "@/features/feature-usage/service/ai-cfo-usage-service";
import type { ILLMService } from "@/features/llm/service/llm-service";
import {
  llmNotConfiguredError,
  UNCONFIGURED_PROVIDER,
} from "@/features/llm/utils/fallback-language-model";
import type { ILedgerReceiptWorkflow } from "@/features/ledger/workflow/ledger-receipt-workflow";
import type { IAuthorizationService } from "@/server/api/authorization";
import { resolveAgentAccessMode } from "../../agent-access";
import { BeancountAgent } from "./beancount-agent";
import type { IAgentHandler, AgentHandlerContext } from "./agent-handler";
import {
  settleApprovedToolCalls,
  streamSettledToolCalls,
} from "./settle-tool-calls";

const handlerLogger = logger.child({ module: "self-hosted-agent-handler" });

type FileUploadMeta = { objectKey: string; filename: string };

function enrichMessagesWithFileContext(messages: UIMessage[]): UIMessage[] {
  return messages.map((msg) => {
    if (msg.role !== "user") return msg;

    const uploads: FileUploadMeta[] = [];
    for (const part of msg.parts ?? []) {
      if (part.type === "data-file-upload") {
        const data = (part as { type: string; data: FileUploadMeta }).data;
        if (data?.objectKey && data?.filename) {
          uploads.push(data);
        }
      }
    }
    if (uploads.length === 0) return msg;

    const contextText =
      "[Uploaded file references]\n" +
      uploads
        .map((u) => `- "${u.filename}" → objectKey: ${u.objectKey}`)
        .join("\n");

    return {
      ...msg,
      parts: [
        ...(msg.parts ?? []),
        { type: "text" as const, text: contextText },
      ],
    };
  });
}

/**
 * The **in-process agent** (Path B) behind `POST /api-gateway/agent`: a bounded
 * tool-loop over the ledger services, running inside this process on the
 * fallback LanguageModel. This is the chat surface for mobile and the dashboard.
 */
export class SelfHostedAgentHandler implements IAgentHandler {
  constructor(
    private readonly model: LanguageModel,
    private readonly aiCfoUsage: IAiCfoUsageService,
    private readonly llmService: ILLMService,
    private readonly ledgerReceiptWorkflow: ILedgerReceiptWorkflow,
    private readonly authorization: IAuthorizationService,
  ) {}

  async handle(ctx: AgentHandlerContext, res: ServerResponse): Promise<void> {
    const { messages, ledgerId, userId, services, identity } = ctx;

    const accessMode = await resolveAgentAccessMode({
      authorization: this.authorization,
      identity,
      ledgerId,
      requestedMode: "agent",
    });
    // Refuse before the stream opens, so a stack with no LLM key answers the
    // same CONFIGURATION_ERROR envelope (503 plus hint) as every other AI
    // operation instead of an error part inside a 200 stream (ADR029 D5).
    // The injected model, not the environment, decides: it is what streams.
    if (
      typeof this.model !== "string" &&
      this.model.provider === UNCONFIGURED_PROVIDER
    ) {
      throw llmNotConfiguredError();
    }
    await this.aiCfoUsage.assertQuotaAvailable(userId);

    const agent = new BeancountAgent(
      this.model,
      {
        services,
        identity,
        ledgerId,
        llmService: this.llmService,
        ledgerReceiptWorkflow: this.ledgerReceiptWorkflow,
        today: ctx.clock?.today,
      },
      accessMode,
      ctx.clock,
    );

    // A Stop leaves tool calls with no result in the history the client
    // re-sends, and the next turn must still reach the model (w31-routine/485).
    let modelMessages;
    let settled;
    try {
      const history = settleApprovedToolCalls(
        messages,
        agent.tools,
        accessMode,
      );
      settled = history.inTrailingMessage;
      modelMessages = await convertToModelMessages(
        enrichMessagesWithFileContext(history.messages),
        { ignoreIncompleteToolCalls: true },
      );
    } catch (err) {
      handlerLogger.error("Failed to convert messages", { err });
      throw new BadUserInputError("invalid message format");
    }

    const result = await agent.stream(modelMessages, {
      onFinish: async ({ totalUsage }) => {
        const totalTokens =
          (totalUsage.inputTokens ?? 0) + (totalUsage.outputTokens ?? 0);
        handlerLogger.debug("AI CFO token usage", {
          userId,
          inputTokens: totalUsage.inputTokens,
          outputTokens: totalUsage.outputTokens,
          totalTokens,
        });
        try {
          await this.aiCfoUsage.addTokenUsage(userId, totalTokens);
        } catch (err) {
          handlerLogger.error("Failed to record token usage", {
            userId,
            totalTokens,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      },
    });

    ctx.onStreamReady?.();
    pipeUIMessageStreamToResponse({
      response: res,
      stream: streamSettledToolCalls(result.toUIMessageStream(), settled),
    });
  }
}
