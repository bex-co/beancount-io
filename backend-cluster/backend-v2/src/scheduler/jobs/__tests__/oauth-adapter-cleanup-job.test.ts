import type { AppConfig } from "@/config/config";
import type { AppLayers } from "@/foundation/composition";
import { oauthAdapterStorage } from "@/features/oauth/data/oauth-adapter-model";
import { createOauthAdapterCleanupJob } from "../oauth-adapter-cleanup-job";

describe("createOauthAdapterCleanupJob", () => {
  const where = jest.fn();
  const db = { delete: jest.fn(() => ({ where })) };
  const job = createOauthAdapterCleanupJob(
    { database: { db } } as unknown as AppLayers,
    {} as AppConfig,
  );

  it("runs every 10 minutes", () => {
    expect(job.schedule).toBe("*/10 * * * *");
  });

  it("deletes from the OAuth storage, and leaves a failure to the scheduler", async () => {
    where.mockResolvedValueOnce(undefined);
    await job.task();
    expect(db.delete).toHaveBeenCalledWith(oauthAdapterStorage);

    where.mockRejectedValueOnce(new Error("Database error"));
    await expect(job.task()).rejects.toThrow("Database error");
  });
});
