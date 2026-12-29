import { deleteExpiredOauthAdapterRecords } from "@/features/oauth/data/oauth-adapter-model";
import { logger } from "@/shared/logger";
import type { JobFactory } from "../types";

const jobLogger = logger.child({ module: "OauthAdapterCleanupJob" });

export const createOauthAdapterCleanupJob: JobFactory = (layers, _config) => {
  return {
    // Every 10 minutes, which is as long as an unfinished sign-in lasts.
    schedule: "*/10 * * * *",
    task: async () => {
      await deleteExpiredOauthAdapterRecords(layers.database.db);
      jobLogger.debug("Cleaned up expired OAuth adapter records");
    },
  };
};
