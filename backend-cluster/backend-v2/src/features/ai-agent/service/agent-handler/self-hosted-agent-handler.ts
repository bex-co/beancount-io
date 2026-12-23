import {
  convertToModelMessages,
  pipeUIMessageStreamToResponse,
  type UIMessage,
} from "ai";
import type { LanguageModelV4 } from "@ai-sdk/provider";
import type { ServerResponse } from "node:http";
import { logger } from "@/shared/logger";
import { BadUserInputError } from "@/shared/errors";
import type {
  AiUsageHold,
  IAiCfoUsageService,
} from "@/features/feature-usage/service/ai-cfo-usage-service";
import type { ILLMService } from "@/features/llm/service/llm-service";
import {
  llmNotConfiguredError,
  UNCONFIGURED_PROVIDER,
} from "@/features/llm/utils/fallback-language-model";
import { summarizeAiError } from "@/features/llm/utils/ai-error-summary";
import type { ILedgerReceiptWorkflow } from "@/features/ledger/workflow/ledger-receipt-workflow";
import type { IAuthorizationService } from "@/server/api/authorization";
import { resolveAgentAccessMode } from "../../agent-access";
import { BeancountAgent, estimateAgentStepTokens } from "./beancount-agent";
import type { IAgentHandler, AgentHandlerContext } from "./agent-handler";
import { prepareFileDownloads, type AgentUploads } from "./agent-file-parts";
import { TurnUsageMeter } from "./turn-usage-meter";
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
 * Tools whose service holds its own share of the AI allowance. A turn hands
 * its hold back before one runs, so the tool is admitted exactly as it is
 * outside a turn rather than refused for the turn's own hold.
 */
const SELF_METERED_TOOLS: ReadonlySet<string> = new Set(["parseReceipt"]);

/**
 * A turn's hold on the AI allowance, settled once: to the turn's usage when
 * it ends, to what it had used when its client disconnects first, or released
 * (settled to 0) when the turn fails or runs a self-metered tool. A turn that
 * released its hold for a tool is still charged its usage, and no turn is
 * charged twice.
 */
class TurnAllowance {
  private held: AiUsageHold | undefined;
  private charged = false;

  constructor(
    private readonly usage: IAiCfoUsageService,
    private readonly userId: string,
    hold: AiUsageHold,
  ) {
    this.held = hold;
  }

  async release(): Promise<void> {
    const held = this.held;
    this.held = undefined;
    if (!held) return;
    try {
      await this.usage.settle(this.userId, held, 0);
    } catch (err) {
      handlerLogger.error("Failed to release AI usage hold", {
        userId: this.userId,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  /**
   * Charge the turn's usage, recording its hold against the model that
   * answered (a provider fallback's when the primary failed), or the one
   * asked when none did. Only the first charge counts: a disconnected turn
   * may still finish.
   */
  async charge(totalTokens: number, answeredBy?: string): Promise<void> {
    if (this.charged) return;
    this.charged = true;
    const held = this.held;
    this.held = undefined;
    try {
      if (held)
        await this.usage.settle(
          this.userId,
          { ...held, model: answeredBy ?? held.model },
          totalTokens,
        );
      else await this.usage.addTokenUsage(this.userId, totalTokens);
    } catch (err) {
      handlerLogger.error("Failed to record token usage", {
        userId: this.userId,
        totalTokens,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
}

/**
 * The **in-process agent** (Path B) behind `POST /api-gateway/agent`: a bounded
 * tool-loop over the ledger services, running inside this process on the
 * fallback LanguageModel. This is the chat surface for mobile and the dashboard.
 */
export class SelfHostedAgentHandler implements IAgentHandler {
  constructor(
    private readonly model: LanguageModelV4,
    private readonly aiCfoUsage: IAiCfoUsageService,
    private readonly llmService: ILLMService,
    private readonly ledgerReceiptWorkflow: ILedgerReceiptWorkflow,
    private readonly authorization: IAuthorizationService,
    private readonly uploads: AgentUploads,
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
    if (this.model.provider === UNCONFIGURED_PROVIDER) {
      throw llmNotConfiguredError();
    }
    // One step's worth of the allowance is held before any agent work. A turn
    // is admitted while the month's count, holds included, is below the
    // limit, so a burst of turns near the limit reaches the model once.
    const allowance = new TurnAllowance(this.aiCfoUsage, userId, {
      ...(await this.aiCfoUsage.reserveOrRefuse(
        userId,
        estimateAgentStepTokens(messages),
      )),
      surface: "agent",
      model: this.model.modelId,
    });
    const meter = new TurnUsageMeter();
    const disconnected = new AbortController();
    const onClose = () => {
      if (res.writableEnded) {
        // The turn ended here: a finished one is already charged, and a
        // failed one is not.
        void allowance.release();
        return;
      }
      // The client left first. Charge what the turn used so far, then stop
      // the model call. A tool that is already running completes.
      void allowance.charge(meter.tokens(), meter.answeredBy);
      disconnected.abort();
    };
    res.once("close", onClose);
    // It may have closed while the turn was being admitted.
    if (res.destroyed) onClose();

    let result;
    let settled;
    try {
      const agent = new BeancountAgent(
        meter.wrap(this.model),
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
        // An AI SDK conversion error carries the message it refused.
        handlerLogger.error("Failed to convert messages", {
          error: summarizeAiError(err),
        });
        throw new BadUserInputError("invalid message format");
      }

      const download = await prepareFileDownloads(
        modelMessages,
        identity,
        this.uploads,
        disconnected.signal,
      );
      if (disconnected.signal.aborted) return;

      result = await agent.stream(modelMessages, {
        abortSignal: disconnected.signal,
        experimental_download: download,
        onToolExecutionStart: async ({ toolCall }) => {
          if (SELF_METERED_TOOLS.has(toolCall.toolName))
            await allowance.release();
        },
        onFinish: async ({ totalUsage, finalStep }) => {
          const totalTokens =
            (totalUsage.inputTokens ?? 0) + (totalUsage.outputTokens ?? 0);
          handlerLogger.debug("AI CFO token usage", {
            userId,
            inputTokens: totalUsage.inputTokens,
            outputTokens: totalUsage.outputTokens,
            totalTokens,
          });
          // The model that answered the turn's last step, as its provider
          // reports it.
          await allowance.charge(totalTokens, finalStep.response.modelId);
        },
      });
    } catch (err) {
      await allowance.release();
      if (disconnected.signal.aborted) return;
      throw err;
    }

    ctx.onStreamReady?.();
    pipeUIMessageStreamToResponse({
      response: res,
      stream: streamSettledToolCalls(result.toUIMessageStream(), settled),
    });
  }
}
