import {
  convertToModelMessages,
  pipeUIMessageStreamToResponse,
  type UIMessage,
  type UIMessageChunk,
} from "ai";
import type { LanguageModelV4 } from "@ai-sdk/provider";
import type { ServerResponse } from "node:http";
import { logger } from "@/shared/logger";
import { BadUserInputError, RateLimitedError } from "@/shared/errors";
import {
  AllowanceTooSmallError,
  type AiUsageCall,
  type AiUsageHold,
  type IAiCfoUsageService,
} from "@/features/feature-usage/service/ai-cfo-usage-service";
import type { ILLMService } from "@/features/llm/service/llm-service";
import {
  llmNotConfiguredError,
  UNCONFIGURED_PROVIDER,
} from "@/features/llm/utils/fallback-language-model";
import { summarizeAiError } from "@/features/llm/utils/ai-error-summary";
import { resolveObjectKey } from "@/features/ledger/utils/object-key-alias";
import type { ILedgerReceiptWorkflow } from "@/features/ledger/workflow/ledger-receipt-workflow";
import type { IAuthorizationService } from "@/server/api/authorization";
import { resolveAgentAccessMode } from "../../agent-access";
import {
  BeancountAgent,
  estimateAgentStepTokens,
  estimateNextAgentStepTokens,
} from "./beancount-agent";
import type { IAgentHandler, AgentHandlerContext } from "./agent-handler";
import {
  noteDeletedUploads,
  overAllowanceRefusal,
  refuseDownloads,
  resolveFileParts,
  sentTextTokens,
  type AgentUploads,
  type SentText,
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
 * A turn's hold on the AI allowance: one model call's worth, held before each
 * call. Before each call after the first the turn is charged what it has used
 * so far, so that call is admitted or refused on a count that includes the
 * turn's own usage. The plan is looked up once, when the turn is admitted.
 * However the turn ends (it finishes, fails, or its client disconnects first)
 * it is charged what `meter` counted, and a turn that used nothing is charged
 * nothing. Before a self-metered tool it is charged its usage so far and holds
 * nothing until the next model call. Every settle charges only what is not yet
 * charged, so no usage is charged twice.
 */
class TurnAllowance {
  private held: AiUsageHold | undefined;
  /** The plan's limit, from the reservation that admitted the turn. */
  private maxAllowed: number | undefined;
  private callTokens = 0;
  private chargedTokens = 0;
  private ended = false;
  /** When the allowance renews, once it has refused the turn a model call. */
  usedUpUntil: string | undefined;

  constructor(
    private readonly usage: IAiCfoUsageService,
    private readonly userId: string,
    private readonly call: AiUsageCall,
    private readonly meter: TurnUsageMeter,
  ) {}

  /**
   * Hold the turn's first model call, `callTokens`, or throw the account's
   * monthly refusal. `sentTexts`, the text files that call reads for the first
   * time, must fit in what is left of the month, or their refusal is thrown.
   */
  async admit(callTokens: number, sentTexts: SentText[]): Promise<void> {
    this.callTokens = callTokens;
    let hold;
    try {
      hold = await this.reserve(sentTextTokens(sentTexts));
    } catch (err) {
      throw err instanceof AllowanceTooSmallError
        ? overAllowanceRefusal(sentTexts, err)
        : err;
    }
    await this.keep(hold);
  }

  /**
   * Charge what the turn has used so far and hold nothing; it goes on. A turn
   * that has called no model yet keeps its hold, which is for that call.
   */
  async settleSoFar(): Promise<void> {
    if (!this.ended && this.meter.calls > 0) await this.record();
  }

  /**
   * Before a model call after the first: charge what the turn has used so
   * far, then hold the next call. False when the allowance refuses it (and
   * `usedUpUntil` then says when it renews), the usage store cannot say, or
   * the turn has ended: the turn then makes no further model call.
   */
  async holdStep(): Promise<boolean> {
    if (this.ended) return false;
    await this.record();
    this.callTokens = Math.max(
      this.callTokens,
      estimateNextAgentStepTokens(this.meter.lastCallTokens),
    );
    let hold;
    try {
      hold = await this.reserve();
    } catch (err) {
      // The usage service has logged the refusal or the store failure. The
      // refusal (not a store failure) says when the allowance renews.
      if (err instanceof RateLimitedError)
        this.usedUpUntil = String(err.metadata?.blockedUntil);
      return false;
    }
    await this.keep(hold);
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

  /** A hold for the next call, on the limit the turn was admitted under. */
  private async reserve(mustFit = 0): Promise<AiUsageHold> {
    const reservation = await this.usage.reserveOrRefuse(
      this.userId,
      this.callTokens,
      this.maxAllowed,
      mustFit,
    );
    this.maxAllowed ??= reservation.maxAllowed;
    return { ...reservation, ...this.call };
  }

  /** Keep `hold`, or release it if the turn ended while it was taken. */
  private async keep(hold: AiUsageHold): Promise<void> {
    if (this.ended) await this.settle(hold, 0);
    else this.held = hold;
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
 * The UI part that ends a turn the allowance refused another model call
 * (ADR 0011 D4): the month's allowance is used up, and `blockedUntil` says
 * when it renews. It is written here, not by a model, and costs nothing.
 */
export const ALLOWANCE_USED_UP_PART = "data-allowance-used-up";

/** Adds the allowance notice right before `finish` when `usedUpUntil` says so. */
function streamAllowanceNotice(
  stream: ReadableStream<UIMessageChunk>,
  usedUpUntil: () => string | undefined,
): ReadableStream<UIMessageChunk> {
  return stream.pipeThrough(
    new TransformStream<UIMessageChunk, UIMessageChunk>({
      transform(chunk, controller) {
        const blockedUntil =
          chunk.type === "finish" ? usedUpUntil() : undefined;
        if (blockedUntil !== undefined)
          controller.enqueue({
            type: ALLOWANCE_USED_UP_PART,
            data: { blockedUntil },
          });
        controller.enqueue(chunk);
      },
    }),
  );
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
    const meter = new TurnUsageMeter();
    const allowance = new TurnAllowance(
      this.aiCfoUsage,
      userId,
      { surface: "agent", model: this.model.modelId },
      meter,
    );
    const disconnected = new AbortController();
    const onClose = () => {
      // A finished turn is already charged. One that failed, or whose client
      // left first, is charged what its model calls used so far: nothing when
      // none answered.
      void allowance.charge();
      // The client left first: stop the downloads or the model call. A tool
      // that is already running completes.
      if (!res.writableEnded) disconnected.abort();
    };
    res.once("close", onClose);
    // It may have closed before the turn began.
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

      const files = await resolveFileParts(
        modelMessages,
        identity,
        this.uploads,
        disconnected.signal,
      );
      if (disconnected.signal.aborted) return;
      modelMessages = files.messages;
      // Recording a receipt deletes its upload, so the model calls after it
      // get a note instead of a dead link.
      const deletedUploads = new Set<string>();
      // The first model call is held once the turn's files are known: the
      // text inlined from them, and the images and PDFs the provider reads.
      // It is admitted while the month's count, holds included, is below the
      // limit, so a burst of turns near the limit reaches the model once. The
      // files of a turn tried again need not fit: its first try may have been
      // admitted, and charged, before the connection was lost.
      await allowance.admit(
        estimateAgentStepTokens(modelMessages),
        ctx.isRetry ? [] : files.sentTexts,
      );
      // It may have closed while the turn was being admitted.
      if (disconnected.signal.aborted) return;

      result = await agent.stream(modelMessages, {
        abortSignal: disconnected.signal,
        experimental_download: refuseDownloads,
        onToolExecutionStart: async ({ toolCall }) => {
          if (SELF_METERED_TOOLS.has(toolCall.toolName))
            await allowance.settleSoFar();
        },
        onToolExecutionEnd: ({ toolCall, toolOutput }) => {
          if (
            toolCall.toolName === "insertReceiptTransaction" &&
            toolOutput.type === "tool-result" &&
            (toolOutput.output as { ok: boolean }).ok
          )
            deletedUploads.add(
              resolveObjectKey(toolCall.input as { receiptObjectKey?: string }),
            );
        },
        beforeModelCall: (sent) => noteDeletedUploads(sent, deletedUploads),
        // Each later model call is held after the turn is charged what it
        // has used; a turn refused one ends with the step that just ran.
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
      stream: streamAllowanceNotice(
        streamSettledToolCalls(result.toUIMessageStream(), settled),
        () => allowance.usedUpUntil,
      ),
    });
  }
}
