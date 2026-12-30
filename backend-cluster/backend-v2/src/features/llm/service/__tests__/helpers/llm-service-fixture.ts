import type { IFeatureUsageModel } from "@/features/feature-usage/data/feature-usage-model/types";
import { AiCfoUsageService } from "@/features/feature-usage/service/ai-cfo-usage-service";
import { FeatureUsageService } from "@/features/feature-usage/service/feature-usage-service";
import { LLMService } from "../../llm-service";

/** The open accounts of the ledger the service reads. */
export const ACCOUNTS = ["Assets:Cash", "Expenses:Coffee"];

/**
 * The usage table in memory. Every call yields before it touches the row,
 * as a database round trip would, so concurrent requests interleave; each
 * method then acts in one step, as its single SQL statement does.
 */
export function memoryUsageModel() {
  const rows = new Map<string, number>();
  const key = (userId: string, featureKey: string, month: string) =>
    `${userId}/${featureKey}/${month}`;
  const roundTrip = () => new Promise((resolve) => setImmediate(resolve));
  const model: IFeatureUsageModel = {
    async getCount(_db, userId, featureKey, month) {
      await roundTrip();
      return rows.get(key(userId, featureKey, month)) ?? 0;
    },
    async addAndGetCount(_db, userId, featureKey, month, tokens) {
      await roundTrip();
      const next = (rows.get(key(userId, featureKey, month)) ?? 0) + tokens;
      rows.set(key(userId, featureKey, month), next);
      return next;
    },
    async reserveAndGetCount(_db, userId, featureKey, month, tokens, max) {
      await roundTrip();
      const k = key(userId, featureKey, month);
      if (!rows.has(k)) {
        rows.set(k, tokens);
        return tokens;
      }
      const current = rows.get(k)!;
      if (current >= max) return null;
      rows.set(k, current + tokens);
      return current + tokens;
    },
    async releaseCount(_db, userId, featureKey, month, tokens) {
      await roundTrip();
      const k = key(userId, featureKey, month);
      if (rows.has(k)) rows.set(k, Math.max(0, rows.get(k)! - tokens));
    },
  };
  return { model, total: () => [...rows.values()].reduce((a, b) => a + b, 0) };
}

/** The real service and usage service over faked ledger, storage and PDP. */
export function makeServiceWithSpies(
  model: IFeatureUsageModel,
  assetStorage: unknown = {},
  openai = { apiKey: "", baseUrl: "" },
) {
  const envelope = (data: unknown) => ({ data: { success: true, data } });
  const getJournal = jest.fn(async () => envelope({ items: [] }));
  const getLedgerPlugins = jest.fn(async () => envelope([]));
  const getLedgerAccounts = jest.fn(async () =>
    envelope(
      Object.fromEntries(
        ACCOUNTS.map((account) => [account, { close_date: null }]),
      ),
    ),
  );
  const fava = {
    getApiContext: async () => ({
      favaApiClient: {
        journal: { getJournal },
        reports: { getLedgerPlugins },
      },
    }),
    getPublicApiClient: async () => ({
      reports: {
        getLedgerAccounts,
      },
    }),
  };
  const authorizeOrThrow = jest.fn(async () => ({ allowed: true }));
  const allow = {
    authorize: jest.fn(async () => ({ allowed: true })),
    authorizeOrThrow,
  };
  const usage = new AiCfoUsageService(
    new FeatureUsageService({ featureUsage: model }, {} as never),
    {} as never,
    allow as never,
  );
  const service = new LLMService(
    fava as never,
    assetStorage as never,
    usage,
    {
      openai,
      tempAssetMaxBytes: 20 * 1024 * 1024,
    } as never,
    allow as never,
  );
  return {
    service,
    usage,
    authorizeOrThrow,
    getJournal,
    getLedgerPlugins,
    getLedgerAccounts,
  };
}

/** A stored upload of this type and size, and its download URL. */
export function storedUpload(contentType: string, contentLength: number) {
  return {
    getObjectMetadata: async () => ({ contentType, contentLength }),
    generateDownloadUrl: async () => ({
      downloadUrl: "https://storage.invalid/upload",
      expiresIn: 600,
    }),
  };
}
