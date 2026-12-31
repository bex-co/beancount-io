import Router from "@koa/router";
import { type UIMessage } from "ai";
import { type AppLayers } from "@/foundation/composition";
import type { AppConfig } from "@/config/config";
import { logger } from "@/shared/logger";
import { BadUserInputError } from "@/shared/errors";
import { requireOwnPage } from "@/server/rest/v1-route";
import { resolveAuthUser } from "../utils/route-guards";
import { parseClientClock } from "../utils/client-clock";
import {
  SelfHostedAgentHandler,
  type IAgentHandler,
} from "../service/agent-handler";
import { createFallbackLanguageModel } from "@/features/llm/utils/fallback-language-model";
import { inlinedTextBytes } from "@/features/llm/utils/inlined-text-bytes";

const agentLogger = logger.child({ module: "agent-routes" });

export function setAgentRoute(
  router: Router,
  layers: AppLayers,
  config: AppConfig,
): void {
  const model = createFallbackLanguageModel();
  const handler: IAgentHandler = new SelfHostedAgentHandler(
    model,
    layers.services.aiCfoUsage,
    layers.services.llm,
    layers.workflows.ledgerReceipt,
    layers.services.authorization,
    {
      assetStorage: layers.services.assetStorage,
      maxBytes: config.tempAssetMaxBytes,
      maxTextBytes: inlinedTextBytes(model.modelId),
    },
  );

  // Files: a `file` part's URL must be the download URL of the caller's own
  // upload, expired or not, except images and PDFs, which may be hosted
  // elsewhere. Any other URL in the message being sent is a 400; in an earlier
  // message a note to the model takes its place. One turn reads at most
  // `tempAssetMaxBytes`, and gives the model at most `inlinedTextBytes` of text.
  router.post("/api-gateway/agent", requireOwnPage(config), async (ctx) => {
    agentLogger.debug("Received agent request");

    const body = ctx.request.body as {
      messages?: unknown;
      ledgerId?: unknown;
      sessionId?: unknown;
      timeZone?: unknown;
      trigger?: unknown;
    };
    const messages = body.messages as UIMessage[] | undefined;
    const ledgerId = body.ledgerId as string | undefined;
    const sessionId =
      typeof body.sessionId === "string" ? body.sessionId : undefined;

    agentLogger.debug("Agent session", { sessionId, ledgerId });

    if (!messages || !Array.isArray(messages) || messages.length === 0) {
      throw new BadUserInputError("messages array cannot be empty");
    }
    if (!ledgerId || typeof ledgerId !== "string") {
      throw new BadUserInputError("ledgerId is required");
    }

    const { user, identity } = await resolveAuthUser(ctx, {
      models: layers.database.models,
      db: layers.database.db,
      config,
    });

    await handler.handle(
      {
        messages,
        ledgerId,
        userId: user.id,
        services: {
          ledgerShell: layers.services.ledgerShell,
          ledgerRepo: layers.services.ledgerRepo,
          ledgerData: layers.services.ledgerData,
          ledgerFinance: layers.services.ledgerFinance,
          ledgerJournal: layers.services.ledgerJournal,
          ledgerAccount: layers.services.ledgerAccount,
          plaidItem: layers.services.plaidItem,
          plaidSync: layers.services.plaidSync,
        },
        identity,
        sessionId,
        // The AI SDK's chat client says so when its user tries again.
        isRetry: body.trigger === "regenerate-message",
        // The caller's zone, for the date the agent is told (w21/856).
        clock: parseClientClock(body.timeZone),
        onStreamReady: () => {
          ctx.respond = false;
        },
      },
      ctx.res,
    );
  });
}
