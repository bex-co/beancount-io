import { assertTempAssetKey } from "@/features/s3/temp-asset-key";
import {
  assertTempAssetSize,
  tempAssetTooLargeError,
} from "@/features/s3/temp-asset-size";
import type { IFavaClientFactory } from "@/foundation/clients/fava-client-factory";
import type { IAssetStorageService } from "@/features/s3/service/asset-storage-service";
import type {
  AiUsageSurface,
  IAiCfoUsageService,
} from "@/features/feature-usage/service/ai-cfo-usage-service";
import type { AppConfig } from "@/config/config";
import { LedgerAccountService } from "@/features/ledger/service/ledger-account-service";
import type { Identity } from "@/server/api/identity";
import {
  AUTHORIZATION_ACTIONS,
  ledgerResource,
  tempAssetResource,
  type IAuthorizationService,
  userResource,
} from "@/server/api/authorization";
import { LLMClient } from "../utils/llm-client";
import {
  isLlmConfigured,
  llmNotConfiguredError,
} from "../utils/fallback-language-model";
import { extractTransactionsFromFile } from "../utils/extract-transactions-from-file";
import { extractReceiptFromFile } from "../utils/extract-receipt-from-file";
import { recommendAccounts } from "../utils/recommend-accounts";
import { normalizeReceiptDate } from "../utils/normalize-receipt-date";
import { categorizeTransactions } from "../utils/categorize-transactions";
import { estimateCategorizationTokens } from "../utils/categorize-transactions/estimate-tokens";
import { estimateFileParseTokens } from "../utils/extract-transactions-from-file/estimate-tokens";
import { estimateReceiptParseTokens } from "../utils/extract-receipt-from-file/estimate-tokens";
import { assertSuggestBatchSize } from "../utils/suggest-categories-cap";
import { modelProxyError } from "../utils/model-proxy-error";
import { UndecodableTextError } from "../utils/decode-text-upload";
import { mediaTypeCharset } from "@/shared/media-type";
import { BodyTooLargeError } from "@/shared/read-capped-body";
import {
  isUnreadableFile,
  statementMediaType,
  uploadedMediaType,
} from "../utils/media-type-utils";
import { parseLedgerId } from "@/shared/str";
import { DirectiveType } from "@/foundation/fava";
import { BadUserInputError, ConfigurationError } from "@/shared/errors";
import { assertAssistedQuota, withAssistedQuota } from "./assisted-ai-quota";
import type { RecentTransactionExample, TokenUsage } from "../types";
import { logger } from "@/shared/logger";

/** The output cap the raw proxy sends when a request names none (w3-routine/m52/t001). */
const DEFAULT_PROXY_MAX_COMPLETION_TOKENS = 1500;

/** Image formats the parsing models read. */
const MODEL_IMAGE_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/gif",
  "image/webp",
]);

/** Receipt formats the parsing models accept. */
const RECEIPT_CONTENT_TYPES = new Set([
  ...MODEL_IMAGE_TYPES,
  "application/pdf",
]);

const llmServiceLogger = logger.child({ module: "llm-service" });

/** About how many bytes of a forwarded request body make one input token. */
const PROXY_BODY_BYTES_PER_TOKEN = 4;

/**
 * The most one proxy call can cost: its forwarded body as input tokens plus
 * the output cap it names (the route caps that at 4,096).
 */
function proxyCallEstimate(
  body: string,
  request: Readonly<Record<string, unknown>>,
): number {
  const cap = request.max_completion_tokens ?? request.max_tokens;
  return (
    Math.ceil(Buffer.byteLength(body) / PROXY_BODY_BYTES_PER_TOKEN) +
    (typeof cap === "number" ? cap : DEFAULT_PROXY_MAX_COMPLETION_TOKENS)
  );
}

/** The provider's reported `usage.total_tokens`, or 0 when it reports none. */
function reportedTotalTokens(response: unknown): number {
  const total = (response as { usage?: { total_tokens?: unknown } } | null)
    ?.usage?.total_tokens;
  return typeof total === "number" && Number.isFinite(total) && total > 0
    ? Math.ceil(total)
    : 0;
}

/**
 * What to do about an upload stored as the wrong type (w1/231). REST, GraphQL
 * and MCP all parse an upload, so it names each surface's upload-URL request;
 * it named `generateTempAssetUploadUrl` only, which REST has no operation
 * called (w31-routine/410). The in-product agent cannot upload, so it is told
 * to ask the user instead (w31-routine/484).
 */
export const REUPLOAD_HINT =
  "request an upload URL with its `mimeType` (MCP and GraphQL `generateTempAssetUploadUrl`, REST `POST /api-gateway/v1/temp-assets/upload-url`) and PUT with the `uploadHeaders` it returns.";
export const UPLOAD_TYPE_HINT = `Upload the file again: ${REUPLOAD_HINT}`;

/**
 * What to do about a statement in a format the models do not read: a
 * spreadsheet workbook, a Word file, an iPhone's HEIC (w21/325, w31-routine/411).
 */
export const UNREADABLE_STATEMENT_HINT = `Save or export it in a format the models read (a spreadsheet as CSV UTF-8, a document as PDF, a photo as JPEG or PNG) and upload that: ${REUPLOAD_HINT}`;

/**
 * What to do about a text statement whose bytes are not text in the encoding
 * it names or in UTF-8 or Windows-1252 (w31-routine/412).
 */
export const TEXT_ENCODING_HINT = `Export it as UTF-8 (in Excel, save as "CSV UTF-8"), or name its encoding in the upload's type (\`text/csv; charset=windows-1250\`), and upload that: ${REUPLOAD_HINT}`;

// Domain types (transport-agnostic, no TypeGraphQL decorators)
type ParsedTransaction = {
  date: string;
  payee: string;
  description: string;
  amount: number;
};

export type ParseFileResult = { rows: ParsedTransaction[] };

export type ParseReceiptResult = Omit<ParsedTransaction, "date"> & {
  // null when the receipt has no clearly visible date; consumers default to today
  date: string | null;
  currency: string | null;
  sourceAccount?: string;
  targetAccount?: string;
};

const receiptCurrencies = new Set(Intl.supportedValuesOf("currency"));

export type TransactionToCategorizeDomain = {
  rowIndex: number;
  date: string;
  payee: string;
  description: string;
  amount: number;
};

export type CategorySuggestionResult = {
  rowIndex: number;
  targetAccount: string;
  confidence: number;
  source: "llm";
  reasoning?: string;
};

/**
 * Every public verb takes the caller's real `Identity` and makes its canonical
 * PDP decision before quota, S3, ledger, or model work. Receipt parsing and
 * categorization compose current ledger relationships with AI/asset authority;
 * file parsing composes exact-self AI use with the uploader-bound temp key.
 */
export interface ILLMService {
  parseFile(
    identity: Identity,
    s3ObjectKey: string,
    fileFormat: string,
    platform?: "web" | "mobile",
  ): Promise<ParseFileResult>;
  parseReceipt(
    identity: Identity,
    s3ObjectKey: string,
    ledgerId: string,
    platform?: "web" | "mobile",
  ): Promise<ParseReceiptResult>;
  suggestCategories(
    identity: Identity,
    ledgerId: string,
    transactions: TransactionToCategorizeDomain[],
    platform?: "web" | "mobile",
  ): Promise<CategorySuggestionResult[]>;
  invokeOpenAI(
    identity: Identity,
    request: Readonly<Record<string, unknown>>,
  ): Promise<unknown>;
}

function getFormatFromContentType(contentType: string): string {
  if (contentType === "application/pdf") return "pdf";
  if (contentType.startsWith("image/")) {
    const sub = contentType.split("/")[1];
    return sub === "jpeg" ? "jpg" : sub;
  }
  return "image";
}

export class LLMService implements ILLMService {
  private readonly llmClient: LLMClient;
  private readonly ledgerAccountService: LedgerAccountService;

  constructor(
    private readonly favaClientFactory: IFavaClientFactory,
    private readonly assetStorage: IAssetStorageService,
    private readonly aiCfoUsageService: IAiCfoUsageService,
    private readonly config: Pick<AppConfig, "openai" | "tempAssetMaxBytes">,
    private readonly authorization: IAuthorizationService,
  ) {
    this.llmClient = new LLMClient();
    this.ledgerAccountService = new LedgerAccountService(
      favaClientFactory,
      authorization,
    );
  }

  /**
   * Fail with a clear domain error before any quota, S3, or ledger work when
   * no LLM provider credential is present (ADR 0011 D5) — the alternative is
   * a masked INTERNAL_SERVER_ERROR from deep inside the model call.
   */
  private assertLlmConfigured(): void {
    if (!isLlmConfigured()) throw llmNotConfiguredError();
  }

  private async assertAssistedQuotaAvailable(
    userId: string,
    platform: "web" | "mobile",
  ): Promise<void> {
    if (platform === "mobile") return;
    await assertAssistedQuota(this.aiCfoUsageService, userId);
  }

  /**
   * One assisted model call, metered against the caller's AI allowance (ADR
   * 0011 D4). The web holds `estimatedTokens` right before the call and
   * settles the hold to what the call used, or 0 when it fails, so calls in
   * flight together pass the allowance by at most one hold, recorded with the
   * model that answered (`modelId`, when the call reports one). Mobile is not
   * gated and is charged what a completed call used.
   */
  private async meterAssistedCall<T extends { tokenUsage: TokenUsage }>(
    userId: string,
    platform: "web" | "mobile",
    metered: { surface: AiUsageSurface; estimatedTokens: number },
    call: () => Promise<T>,
  ): Promise<T> {
    if (platform !== "mobile") {
      return withAssistedQuota(
        this.aiCfoUsageService,
        userId,
        { ...metered, model: this.llmClient.modelId },
        call,
      );
    }
    const result = await call();
    const { inputTokens, outputTokens } = result.tokenUsage;
    await this.recordUsage(userId, inputTokens + outputTokens);
    return result;
  }

  private async readUpload(
    s3ObjectKey: string,
  ): Promise<{ stored: string | undefined; contentLength: number }> {
    const { contentType, contentLength } =
      await this.assetStorage.getObjectMetadata(s3ObjectKey);
    if (contentLength === 0) {
      throw new BadUserInputError(
        "objectKey names an empty file",
        "objectKey",
        "Choose a non-empty file and upload it again.",
      );
    }
    // Before the download, the model and any charge: a text upload is read
    // whole into memory, and the upload URL signs no length, so a 5 GiB
    // object passed here.
    assertTempAssetSize(
      contentLength,
      this.config.tempAssetMaxBytes,
      "objectKey",
    );
    return { stored: contentType, contentLength: contentLength ?? 0 };
  }

  async parseFile(
    identity: Identity,
    s3ObjectKey: string,
    fileFormat: string,
    platform: "web" | "mobile" = "web",
  ): Promise<ParseFileResult> {
    const { userId } = identity;
    assertTempAssetKey(s3ObjectKey, "objectKey");
    const format = typeof fileFormat === "string" ? fileFormat.trim() : "";
    if (format === "") {
      throw new BadUserInputError(
        "fileFormat must not be empty",
        "fileFormat",
        "Pass the file's format, such as csv, ofx, qif, pdf, or jpg.",
      );
    }
    await this.authorization.authorizeOrThrow({
      principal: identity,
      action: AUTHORIZATION_ACTIONS.ASSISTED_FILE_PARSE,
      resource: [userResource(userId), tempAssetResource(s3ObjectKey)],
    });
    this.assertLlmConfigured();
    await this.assertAssistedQuotaAvailable(userId, platform);

    const { stored, contentLength } = await this.readUpload(s3ObjectKey);
    const mediaType = statementMediaType(stored, s3ObjectKey, format);

    // Only formats the models read, refused before the download, the model
    // and any charge. An image of another kind (an iPhone's HEIC, a TIFF)
    // failed at the model as a generic parse error (w21/325, as w21/108 did
    // for receipts), and a spreadsheet or Word file failed before the request
    // as an internal error (w31-routine/411).
    if (
      (mediaType?.startsWith("image/") && !MODEL_IMAGE_TYPES.has(mediaType)) ||
      isUnreadableFile(format, mediaType)
    ) {
      throw new BadUserInputError(
        `objectKey must name a CSV, OFX, QIF or PDF export, or an image (JPEG, PNG, GIF, WEBP); it was uploaded as ${stored ?? "no type"}`,
        "objectKey",
        UNREADABLE_STATEMENT_HINT,
      );
    }

    const { downloadUrl } =
      await this.assetStorage.generateDownloadUrl(s3ObjectKey);

    // A text upload is decoded by its byte-order mark, the stored type's
    // charset, UTF-8, its own header's charset, or Windows-1252; bytes none
    // of those read are refused before the model and any charge (w31-routine/412).
    const { transactions, removedDescriptionCount } =
      await this.meterAssistedCall(
        userId,
        platform,
        {
          surface: "parseFile",
          estimatedTokens: estimateFileParseTokens({
            format,
            mediaType,
            contentLength,
          }),
        },
        () =>
          extractTransactionsFromFile({
            llmClient: this.llmClient,
            fileUrl: downloadUrl,
            format,
            mediaType,
            charset: mediaTypeCharset(stored),
            maxBytes: this.config.tempAssetMaxBytes,
          }),
      ).catch((error: unknown) => {
        // The object grew past the cap after its size was checked.
        if (error instanceof BodyTooLargeError)
          throw tempAssetTooLargeError("objectKey", error.maxBytes);
        if (!(error instanceof UndecodableTextError)) throw error;
        throw new BadUserInputError(
          `objectKey must name UTF-8 text, UTF-16 with a byte-order mark, or text in a charset its type or header names; ${error.message}`,
          "objectKey",
          TEXT_ENCODING_HINT,
        );
      });

    if (removedDescriptionCount) {
      llmServiceLogger.warn("Removed unsupported transaction descriptions", {
        removedDescriptionCount,
      });
    }

    return {
      rows: transactions.map((txn) => ({
        date: txn.date,
        payee: txn.payee,
        description: txn.description,
        amount: txn.amount,
      })),
    };
  }

  async parseReceipt(
    identity: Identity,
    s3ObjectKey: string,
    ledgerId: string,
    platform: "web" | "mobile" = "web",
  ): Promise<ParseReceiptResult> {
    const { userId } = identity;
    assertTempAssetKey(s3ObjectKey, "objectKey");
    await this.authorization.authorizeOrThrow({
      principal: identity,
      action: AUTHORIZATION_ACTIONS.ASSISTED_RECEIPT_PARSE,
      resource: [tempAssetResource(s3ObjectKey), ledgerResource(ledgerId)],
    });
    this.assertLlmConfigured();
    await this.assertAssistedQuotaAvailable(userId, platform);

    const { ledgerOwner, ledgerName } = parseLedgerId(ledgerId);
    const { stored } = await this.readUpload(s3ObjectKey);
    const mediaType = uploadedMediaType(stored, s3ObjectKey);

    // Exactly the formats the models read. Any `image/*` used to pass, so an
    // iPhone's HEIC reached the model, failed there, and read only as "Could
    // not read receipt" (w21/108). The type is the stored one's essence, so a
    // signed `Application/PDF` or `image/jpeg; charset=binary` passes too
    // (w31-routine/396).
    if (!mediaType || !RECEIPT_CONTENT_TYPES.has(mediaType)) {
      throw new BadUserInputError(
        `objectKey must name an image (JPEG, PNG, GIF, WEBP) or PDF file; it was uploaded as ${stored ?? "no type"}`,
        "objectKey",
        UPLOAD_TYPE_HINT,
      );
    }

    const { downloadUrl } =
      await this.assetStorage.generateDownloadUrl(s3ObjectKey);
    const format = getFormatFromContentType(mediaType);

    // One hold covers both model calls, so a parse is never refused or
    // charged between its extraction and its recommendation.
    const { txn, recommendation } = await this.meterAssistedCall(
      userId,
      platform,
      {
        surface: "parseReceipt",
        estimatedTokens: estimateReceiptParseTokens({ format, mediaType }),
      },
      async () => {
        const [{ transaction, tokenUsage: parseUsage, modelId }, accountItems] =
          await Promise.all([
            extractReceiptFromFile({
              llmClient: this.llmClient,
              fileUrl: downloadUrl,
              format,
              mediaType,
              maxBytes: this.config.tempAssetMaxBytes,
            }),
            this.ledgerAccountService.getAccountDirectives(
              ledgerOwner,
              ledgerName,
              identity,
            ),
          ]);

        const openAccounts = accountItems
          .filter((item) => !item.closedAt)
          .map((item) => item.account);

        // A refund reverses the same expense and payment accounts as its
        // purchase. The recommender uses a positive amount to pick income
        // accounts.
        const purchase =
          transaction.amount > 0
            ? { ...transaction, amount: -transaction.amount }
            : transaction;
        const { recommendation, tokenUsage: recommendUsage } =
          await recommendAccounts(this.llmClient, purchase, openAccounts);
        return {
          txn: transaction,
          recommendation,
          tokenUsage: {
            inputTokens: parseUsage.inputTokens + recommendUsage.inputTokens,
            outputTokens: parseUsage.outputTokens + recommendUsage.outputTokens,
          },
          // The extraction, which reads the receipt, holds most of the
          // tokens, so the hold names the model that answered it.
          modelId,
        };
      },
    );

    return {
      date: normalizeReceiptDate(txn.date),
      payee: txn.payee,
      description: txn.description,
      amount: txn.amount,
      currency:
        typeof txn.currency === "string" && receiptCurrencies.has(txn.currency)
          ? txn.currency
          : null,
      sourceAccount: recommendation.sourceAccount ?? undefined,
      targetAccount: recommendation.targetAccount ?? undefined,
    };
  }

  async suggestCategories(
    identity: Identity,
    ledgerId: string,
    transactions: TransactionToCategorizeDomain[],
    platform: "web" | "mobile" = "web",
  ): Promise<CategorySuggestionResult[]> {
    const { userId } = identity;
    assertSuggestBatchSize(transactions);
    await this.authorization.authorizeOrThrow({
      principal: identity,
      action: AUTHORIZATION_ACTIONS.ASSISTED_CATEGORIES_SUGGEST,
      resource: ledgerResource(ledgerId),
    });
    await this.assertAssistedQuotaAvailable(userId, platform);

    this.assertLlmConfigured();

    const { ledgerOwner, ledgerName } = parseLedgerId(ledgerId);
    const { favaApiClient } =
      await this.favaClientFactory.getApiContext(userId);

    const existingAccounts = await this.ledgerAccountService.getAccounts(
      ledgerOwner,
      ledgerName,
      "open",
      identity,
    );

    const journalResponse = await favaApiClient.journal.getJournal(
      ledgerOwner,
      ledgerName,
      { limit: 50, directive_types: [DirectiveType.Transaction] },
    );

    const recentExamples: RecentTransactionExample[] = [];
    if (journalResponse.data?.data?.items) {
      for (const item of journalResponse.data.data.items) {
        if ("payee" in item && "narration" in item && "postings" in item) {
          const payee = item.payee || "";
          const narration = item.narration || "";
          const targetPosting = item.postings.find(
            (p) =>
              !p.account.startsWith("Assets:") &&
              !p.account.startsWith("Liabilities:"),
          );
          if (targetPosting && payee) {
            recentExamples.push({
              payee,
              narration,
              account: targetPosting.account,
            });
          }
        }
      }
    }

    const ledgerPluginsResponse = await favaApiClient.reports.getLedgerPlugins(
      ledgerOwner,
      ledgerName,
    );
    const ledgerPlugins = ledgerPluginsResponse.data?.data || [];
    const supportAutoAccountsPlugins = [
      "beancount.plugins.auto_accounts",
      "beancount.plugins.auto",
    ];
    const autoAccounts = supportAutoAccountsPlugins.some((plugin) =>
      ledgerPlugins.includes(plugin),
    );

    const request = {
      transactions,
      existingAccounts,
      recentExamples: recentExamples.slice(0, 30),
      autoAccounts,
    };
    const { suggestions } = await this.meterAssistedCall(
      userId,
      platform,
      {
        surface: "suggestCategories",
        estimatedTokens: estimateCategorizationTokens(request),
      },
      () => categorizeTransactions(this.llmClient, request),
    );

    return suggestions.map((s) => ({
      rowIndex: s.rowIndex,
      targetAccount: s.targetAccount,
      confidence: s.confidence,
      source: "llm" as const,
      reasoning: s.reasoning,
    }));
  }

  async invokeOpenAI(
    identity: Identity,
    request: Readonly<Record<string, unknown>>,
  ): Promise<unknown> {
    const boundedRequest =
      request.max_tokens === undefined &&
      request.max_completion_tokens === undefined
        ? {
            ...request,
            max_completion_tokens: DEFAULT_PROXY_MAX_COMPLETION_TOKENS,
          }
        : request;
    return this.invokeModelProxy(
      identity,
      `${this.config.openai.baseUrl}/chat/completions`,
      boundedRequest,
      { Authorization: `Bearer ${this.config.openai.apiKey}` },
    );
  }

  /**
   * Forward one request, metered against the caller's monthly allowance: the
   * most the call can cost is held right before the upstream request, and the
   * hold is settled to the provider's reported usage (0 when the call fails).
   * The hold is atomic, so concurrent calls near the limit pass it by at most
   * one call rather than each reading the same remaining allowance.
   */
  private async invokeModelProxy(
    identity: Identity,
    url: string,
    request: Readonly<Record<string, unknown>>,
    headers: Readonly<Record<string, string>> = {},
  ): Promise<unknown> {
    await this.authorization.authorizeOrThrow({
      principal: identity,
      action: AUTHORIZATION_ACTIONS.AI_MODEL_INVOKE,
      resource: userResource(identity.userId),
    });
    if (!this.config.openai.apiKey) {
      throw new ConfigurationError(
        "Model proxy is not configured on this deployment",
        "Set OPENAI_API_KEY (see .env.example)",
      );
    }
    const body = JSON.stringify({ ...request, stream: false });
    const reservation = await this.aiCfoUsageService.reserveOrRefuse(
      identity.userId,
      proxyCallEstimate(body, request),
    );

    let usedTokens = 0;
    try {
      const upstream = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body,
      });
      if (!upstream.ok) {
        const text = await upstream.text();
        throw modelProxyError(
          upstream.status,
          text,
          upstream.headers.get("retry-after"),
        );
      }
      const response: unknown = await upstream.json();
      usedTokens = reportedTotalTokens(response);
      return response;
    } finally {
      await this.aiCfoUsageService.settle(
        identity.userId,
        {
          ...reservation,
          surface: "proxy",
          model: typeof request.model === "string" ? request.model : undefined,
        },
        usedTokens,
      );
    }
  }

  /** Charge what a completed, ungated call used, when it used anything. */
  private async recordUsage(
    userId: string,
    totalTokens: number,
  ): Promise<void> {
    if (totalTokens > 0) {
      await this.aiCfoUsageService.addTokenUsage(userId, totalTokens);
    }
  }
}
