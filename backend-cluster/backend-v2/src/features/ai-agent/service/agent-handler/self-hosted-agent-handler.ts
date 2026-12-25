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
  AiUsageCall,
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
import {
  inlineTextFiles,
  refuseDownloads,
  type AgentUploads,
} from "./agent-file-parts";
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
 * Tools whose service holds its own share of the AI allowance. A turn is
 * charged what it has used and holds nothing while one runs, so the tool is
 * admitted exactly as it is outside a turn rather than refused for the turn's
 * own hold.
 */
const SELF_METERED_TOOLS: ReadonlySet<string> = new Set(["parseReceipt"]);

/**
 * A turn's hold on the AI allowance: one step's worth, held before each model
 * call. However the turn ends (it finishes, fails, or its client disconnects
 * first) it is charged what `meter` counted, and a turn that used nothing is
 * charged nothing. Before a self-metered tool it is charged its usage so far
 * and holds nothing until the next model call. Every settle charges only
 * what is not yet charged, so no usage is charged twice.
 */
class TurnAllowance {
  private held: AiUsageHold | undefined;
  private chargedTokens = 0;
  private ended = false;

  constructor(
    private readonly usage: IAiCfoUsageService,
    private readonly userId: string,
    private readonly call: AiUsageCall,
    private readonly stepTokens: number,
    private readonly meter: TurnUsageMeter,
  ) {}

  /** Hold the turn's first step, or throw the account's monthly refusal. */
  async admit(): Promise<void> {
    this.held = await this.reserve();
  }

  /** Charge what the turn has used so far and hold nothing; it goes on. */
  async settleSoFar(): Promise<void> {
    if (!this.ended) await this.record();
  }

  /**
   * Hold a step for the next model call, if the turn holds none. False when
   * the allowance refuses it, the usage store cannot say, or the turn has
   * ended: the turn then makes no further model call.
   */
  async holdStep(): Promise<boolean> {
    if (!this.ended && !this.held) {
      let hold;
      try {
        hold = await this.reserve();
      } catch {
        // The usage service has logged the refusal or the store failure.
        return false;
      }
      // The turn may have ended while the step was being held.
      if (this.ended) await this.settle(hold, 0);
      else this.held = hold;
    }
    return !this.ended;
  }

  /**
   * Charge the turn's usage: what the meter counted, or `reportedTokens` when
   * that is more. The hold is recorded against the model that answered (a
   * provider fallback's when the primary failed), or the one asked when none
   * did. Only the first charge counts: a disconnected turn may still finish.
   */
  async charge(reportedTokens = 0, answeredBy?: string): Promise<void> {
    if (this.ended) return;
    this.ended = true;
    await this.record(reportedTokens, answeredBy);
  }

  private async reserve(): Promise<AiUsageHold> {
    return {
      ...(await this.usage.reserveOrRefuse(this.userId, this.stepTokens)),
      ...this.call,
    };
  }

  /** Charge what the turn used beyond what it has been charged. */
  private async record(reportedTokens = 0, answeredBy = this.meter.answeredBy) {
    const held = this.held;
    this.held = undefined;
    const used = Math.max(reportedTokens, this.meter.tokens());
    const tokens = Math.max(0, used - this.chargedTokens);
    this.chargedTokens += tokens;
    await this.settle(
      held && { ...held, model: answeredBy ?? held.model },
      tokens,
    );
  }

  /** Settle `hold` to `tokens`, or with no hold add them to the count. */
  private async settle(hold: AiUsageHold | undefined, tokens: number) {
    try {
      if (hold) await this.usage.settle(this.userId, hold, tokens);
      else await this.usage.addTokenUsage(this.userId, tokens);
    } catch (err) {
      handlerLogger.error("Failed to record token usage", {
        userId: this.userId,
        totalTokens: tokens,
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
    const meter = new TurnUsageMeter();
    const allowance = new TurnAllowance(
      this.aiCfoUsage,
      userId,
      { surface: "agent", model: this.model.modelId },
      estimateAgentStepTokens(messages),
      meter,
    );
    await allowance.admit();
    const disconnected = new AbortController();
    const onClose = () => {
      // A finished turn is already charged. One that failed, or whose client
      // left first, is charged what its model calls used so far: nothing when
      // none answered.
      void allowance.charge();
      // The client left first: stop the model call. A tool that is already
      // running completes.
      if (!res.writableEnded) disconnected.abort();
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
          { ignoreIncompleteToolCalls: true, tools: agent.tools },
        );
      } catch (err) {
        // An AI SDK conversion error carries the message it refused.
        handlerLogger.error("Failed to convert messages", {
          error: summarizeAiError(err),
        });
        throw new BadUserInputError("invalid message format");
      }

      modelMessages = await inlineTextFiles(
        modelMessages,
        identity,
        this.uploads,
        disconnected.signal,
      );
      if (disconnected.signal.aborted) return;

      result = await agent.stream(modelMessages, {
        abortSignal: disconnected.signal,
        experimental_download: refuseDownloads,
        onToolExecutionStart: async ({ toolCall }) => {
          if (SELF_METERED_TOOLS.has(toolCall.toolName))
            await allowance.settleSoFar();
        },
        // A turn refused another step after a self-metered tool ends with
        // the step that ran it.
        mayContinue: () => allowance.holdStep(),
        onFinish: async ({ totalUsage, finalStep, finishReason, steps }) => {
          const totalTokens =
            (totalUsage.inputTokens ?? 0) + (totalUsage.outputTokens ?? 0);
          handlerLogger.info("AI CFO token usage", {
            userId,
            modelId: finalStep.response.modelId,
            finishReason,
            steps: steps.length,
            inputTokens: totalUsage.inputTokens,
            cacheReadTokens: totalUsage.inputTokenDetails.cacheReadTokens,
            cacheWriteTokens: totalUsage.inputTokenDetails.cacheWriteTokens,
            outputTokens: totalUsage.outputTokens,
            totalTokens,
          });
          // A turn whose later model call failed reports no usage; the meter
          // still counts the calls that finished. The model is the one that
          // answered the turn's last step, as its provider reports it.
          await allowance.charge(totalTokens, finalStep.response.modelId);
        },
      });
    } catch (err) {
      await allowance.charge();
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
