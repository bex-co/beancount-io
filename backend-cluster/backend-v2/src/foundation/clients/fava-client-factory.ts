import { NodePgDatabase } from "drizzle-orm/node-postgres";
import { type AppConfig } from "@/config/config";
import { IModels } from "@/foundation/models";
import {
  createAnonymousFavaApi,
  createFavaApi,
  FavaApiClient,
  rethrowFavaError,
} from "@/foundation/fava";
import { FavaApiContext } from "@/foundation/types";
import { parseLedgerId } from "@/shared/str";
import {
  UnauthenticatedError,
  NotFoundError,
  ForbiddenError,
} from "@/shared/errors";

/**
 * Provisions per-user / per-ledger Fava API clients. Extracted from
 * `ServerContainer` so workflows and services can depend on this narrow factory
 * without reaching for the full `IService` container (layering:
 * `src/__tests__/architecture.test.ts`).
 */
export interface IFavaClientFactory {
  getApiContext(userId: string): Promise<FavaApiContext>;
  getPublicApiClient(ledgerId: string, userId?: string): Promise<FavaApiClient>;
  /** Returns a Fava API client with admin credentials. Use with caution. */
  getAdminClient(): FavaApiClient;
}

export class FavaClientFactory implements IFavaClientFactory {
  constructor(
    private readonly models: Pick<IModels, "user">,
    private readonly db: NodePgDatabase,
    private readonly config: Pick<AppConfig, "favaApi">,
    /** Told when a client acting as `userId` completes a write. */
    private readonly onUserWrite?: (userId: string) => void,
  ) {}

  /**
   * Gets the Fava API context (client + credentials) for a specific user.
   */
  public async getApiContext(userId: string): Promise<FavaApiContext> {
    const user = await this.models.user.getById(this.db, userId);
    if (!user) {
      throw new UnauthenticatedError("User not found");
    }

    const favaApiClient = createFavaApi(
      this.config.favaApi.baseUrl,
      user.ledger_username,
      user.ledger_password,
      this.writeHook(userId),
    );

    const favaUser = {
      username: user.ledger_username,
      password: user.ledger_password,
    };

    return { favaApiClient, favaUser };
  }

  /**
   * Gets a public Fava API client for a specific ledger. Handles both
   * authenticated users and public access to non-private ledgers.
   */
  public async getPublicApiClient(
    ledgerId: string,
    userId?: string,
  ): Promise<FavaApiClient> {
    if (userId) {
      const user = await this.models.user.getById(this.db, userId);
      if (!user) {
        throw new UnauthenticatedError("User not found");
      }
      return createFavaApi(
        this.config.favaApi.baseUrl,
        user.ledger_username,
        user.ledger_password,
        this.writeHook(userId),
      );
    }

    const { ledgerOwner, ledgerName } = parseLedgerId(ledgerId);
    const adminApiClient = createFavaApi(
      this.config.favaApi.baseUrl,
      this.config.favaApi.adminUser,
      this.config.favaApi.adminPassword,
    );
    const response = await adminApiClient.ledgers
      .getLedger(ledgerOwner, ledgerName)
      .catch(rethrowFavaError("fetch ledger detail"));
    if (response.data?.success !== true) {
      throw new NotFoundError("Invalid ledger ID");
    }
    if (response.data.data?.private !== false) {
      throw new ForbiddenError("Ledger is private");
    }
    return createAnonymousFavaApi(this.config.favaApi.baseUrl);
  }

  private writeHook(userId: string): (() => void) | undefined {
    const { onUserWrite } = this;
    return onUserWrite ? () => onUserWrite(userId) : undefined;
  }

  public getAdminClient(): FavaApiClient {
    return createFavaApi(
      this.config.favaApi.baseUrl,
      this.config.favaApi.adminUser,
      this.config.favaApi.adminPassword,
    );
  }
}
