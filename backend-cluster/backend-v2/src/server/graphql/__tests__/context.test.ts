import "reflect-metadata";
import { IContext, createContext } from "../context";
import { FavaApiContext } from "@/foundation/types";
import type { DatabaseLayer } from "@/foundation/composition";
import { AppConfig } from "@/config/config";
import { UnauthenticatedError } from "@/shared/errors";
import { apiKeyDigest } from "@/features/apikeys/service/api-key-service";

// Mock auth utils
jest.mock("@/features/auth/utils/auth", () => ({
  getTokenFromCtx: jest.fn(),
}));

// No token verifies as OAuth unless a test says so; with no issuer configured
// the real verifier refuses every token the same way.
const resolveOidcIdentityMock = jest.fn().mockResolvedValue(null);
jest.mock("@/features/oauth/utils/oidc-verify", () => ({
  resolveOidcIdentity: (...args: unknown[]) => resolveOidcIdentityMock(...args),
}));

// Mock fava client creation
jest.mock("@/foundation/fava", () => ({
  createFavaApi: jest.fn(),
}));

const makeTestContext = (overrides: Partial<IContext> = {}): IContext => ({
  reqHeaders: {},
  clientIp: "unknown",
  platform: "web",
  config: {} as AppConfig,
  koaCtx: {} as IContext["koaCtx"],
  getCurrentUserId: jest.fn(),
  getCurrentUser: jest.fn(),
  getCurrentIdentity: jest.fn(),
  ...overrides,
});

describe("Context Types", () => {
  describe("IContext", () => {
    it("should accept valid context with all required fields", () => {
      const context = makeTestContext({
        userId: "user-123",
        token: "jwt-token",
        reqHeaders: { authorization: "Bearer token" },
      });

      expect(context.userId).toBe("user-123");
      expect(context.token).toBe("jwt-token");
      expect(context.reqHeaders).toEqual({ authorization: "Bearer token" });
      expect(context.config).toBeDefined();
    });

    it("should accept context without optional token field", () => {
      const context = makeTestContext({
        userId: "user-123",
      });

      expect(context.token).toBeUndefined();
      expect(context.userId).toBe("user-123");
    });

    it("should accept empty userId", () => {
      const context = makeTestContext({
        userId: "",
      });

      expect(context.userId).toBe("");
    });

    it("should accept empty reqHeaders", () => {
      const context = makeTestContext({
        userId: "user-123",
      });

      expect(context.reqHeaders).toEqual({});
    });

    it("should accept reqHeaders with multiple entries", () => {
      const headers = {
        authorization: "Bearer token",
        "content-type": "application/json",
        "x-custom-header": "value",
      };

      const context = makeTestContext({
        userId: "user-123",
        reqHeaders: headers,
      });

      expect(context.reqHeaders).toEqual(headers);
    });
  });

  describe("FavaApiContext", () => {
    it("should accept valid FavaApiContext", () => {
      const favaContext: FavaApiContext = {
        favaApiClient: {} as FavaApiContext["favaApiClient"],
        favaUser: {
          username: "testuser",
          password: "testpass",
        },
      };

      expect(favaContext.favaApiClient).toBeDefined();
      expect(favaContext.favaUser.username).toBe("testuser");
      expect(favaContext.favaUser.password).toBe("testpass");
    });

    it("should have correct favaUser structure", () => {
      const favaContext: FavaApiContext = {
        favaApiClient: {} as FavaApiContext["favaApiClient"],
        favaUser: {
          username: "user@example.com",
          password: "securepass",
        },
      };

      expect(typeof favaContext.favaUser.username).toBe("string");
      expect(typeof favaContext.favaUser.password).toBe("string");
    });
  });

  describe("Context integration", () => {
    it("should support full context structure", () => {
      const context = makeTestContext({
        userId: "user-123",
        token: "jwt-token",
        reqHeaders: {
          authorization: "Bearer jwt-token",
        },
        config: {
          favaApi: {
            baseUrl: "http://localhost:5000",
          },
        } as unknown as AppConfig,
      });

      // Verify context structure
      expect(context.userId).toBeTruthy();
      expect(context.token).toBeTruthy();
      expect(context.config.favaApi.baseUrl).toBe("http://localhost:5000");
    });
  });

  describe("createContext", () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { getTokenFromCtx } = require("@/features/auth/utils/auth");

    beforeEach(() => {
      jest.clearAllMocks();
    });

    it("should create context with authenticated user", async () => {
      const mockToken = "valid-jwt-token";
      const mockUserId = "user-123";
      const sessionVerification = {
        userId: mockUserId,
        issuedAt: 1_700_000_000,
        expiresAt: 1_800_000_000,
      };

      getTokenFromCtx.mockReturnValue(mockToken);

      const mockService = {
        db: {} as any,
        models: {
          jwt: {
            verify: jest.fn().mockResolvedValue(sessionVerification),
          },
          user: {
            getById: jest
              .fn()
              .mockResolvedValue({ id: mockUserId, isBlocked: false }),
            updateLastSeenAt: jest.fn().mockResolvedValue(undefined),
          },
        },
      } as unknown as DatabaseLayer;

      const mockConfig = {
        favaApi: {
          baseUrl: "http://localhost:5000",
        },
      } as unknown as AppConfig;

      const mockCtx = {
        headers: {
          authorization: `Bearer ${mockToken}`,
          "content-type": "application/json",
        },
      };

      const context = await createContext(mockCtx, mockService, mockConfig);

      expect(context.userId).toBe(mockUserId);
      expect(context.token).toBe(mockToken);
      expect(context.config).toBe(mockConfig);
      expect(context.reqHeaders).toEqual({
        authorization: `Bearer ${mockToken}`,
        "content-type": "application/json",
      });
      expect(context.getCurrentIdentity().userId).toBe(mockUserId);
    });

    it("should create context with empty userId when no token", async () => {
      getTokenFromCtx.mockReturnValue(undefined);

      const mockService = {
        db: {} as any,
        models: {
          jwt: {
            verify: jest.fn(),
          },
          user: {
            getById: jest.fn(),
          },
        },
      } as unknown as DatabaseLayer;

      const mockConfig = {} as AppConfig;

      const mockCtx = {
        headers: {},
      };

      const context = await createContext(mockCtx, mockService, mockConfig);

      expect(context.userId).toBeUndefined();
      expect(context.token).toBeUndefined();
      expect(mockService.models.jwt.verify).not.toHaveBeenCalled();
      expect(() => context.getCurrentIdentity()).toThrow(UnauthenticatedError);
    });

    it("should handle array headers by taking first value", async () => {
      getTokenFromCtx.mockReturnValue(undefined);

      const mockService = {
        db: {} as any,
        models: {
          jwt: {
            verify: jest.fn(),
          },
        },
      } as unknown as DatabaseLayer;

      const mockConfig = {} as AppConfig;

      const mockCtx = {
        headers: {
          "x-custom-header": ["value1", "value2"],
          "x-single-header": "single-value",
        },
      };

      const context = await createContext(mockCtx, mockService, mockConfig);

      expect(context.reqHeaders).toEqual({
        "x-custom-header": "value1",
        "x-single-header": "single-value",
      });
    });

    it("should exclude undefined header values", async () => {
      getTokenFromCtx.mockReturnValue(undefined);

      const mockService = {
        db: {} as any,
        models: {
          jwt: {
            verify: jest.fn(),
          },
        },
      } as unknown as DatabaseLayer;

      const mockConfig = {} as AppConfig;

      const mockCtx = {
        headers: {
          "defined-header": "value",
          "undefined-header": undefined,
        },
      };

      const context = await createContext(mockCtx, mockService, mockConfig);

      expect(context.reqHeaders).toEqual({
        "defined-header": "value",
      });
      expect(context.reqHeaders).not.toHaveProperty("undefined-header");
    });

    describe("platform", () => {
      const appIds = ["beancount-mobile", "mobile-beancount"];
      const userId = "usr_platform";

      /**
       * The token resolves as one credential kind on the real gate: an OAuth
       * token through the verifier and its grant, an API key through the key
       * store, anything else as a session JWT.
       */
      function signedIn(kind: "session" | "appOAuth" | "apikey"): {
        token: string;
        database: DatabaseLayer;
      } {
        const token =
          kind === "apikey"
            ? "bcio_platform_fixture_key"
            : kind === "appOAuth"
              ? "app-access-token"
              : "legacy-session-jwt";
        if (kind === "appOAuth") {
          resolveOidcIdentityMock.mockResolvedValue({
            userId,
            accountId: userId,
            clientId: "beancount-mobile",
            scopes: ["ledger.read", "ledger.write", "ledger.admin"],
            grantId: "grant_app",
          });
        }
        const database = {
          db: {} as any,
          models: {
            jwt: {
              verify: jest.fn().mockResolvedValue({
                userId,
                issuedAt: 1_700_000_000,
                expiresAt: 1_800_000_000,
              }),
            },
            oauthGrant: {
              findLive: jest.fn().mockResolvedValue({
                accountId: userId,
                clientId: "beancount-mobile",
              }),
            },
            apiKey: {
              findByDigest: jest.fn().mockResolvedValue({
                id: "key_platform",
                userId,
                keyDigest: apiKeyDigest(token),
                scopes: ["ledger.read", "ledger.write", "ledger.admin"],
                createdAt: new Date(),
              }),
              touchLastUsedAt: jest.fn().mockResolvedValue(undefined),
            },
            user: {
              getById: jest
                .fn()
                .mockResolvedValue({ id: userId, isBlocked: false }),
              updateLastSeenAt: jest.fn().mockResolvedValue(undefined),
            },
          },
        } as unknown as DatabaseLayer;
        getTokenFromCtx.mockReturnValue(token);
        return { token, database };
      }

      afterEach(() => {
        resolveOidcIdentityMock.mockResolvedValue(null);
      });

      it("defaults to web when x-app-id is absent", async () => {
        const { database } = signedIn("session");

        const context = await createContext(
          { headers: {} },
          database,
          {} as AppConfig,
        );

        expect(context.identity?.method).toBe("session");
        expect(context.platform).toBe("web");
      });

      it("defaults to web for an unrecognized x-app-id value", async () => {
        const { database } = signedIn("session");

        const context = await createContext(
          { headers: { "x-app-id": "some-other-app" } },
          database,
          {} as AppConfig,
        );

        expect(context.platform).toBe("web");
      });

      // ADR 001 D2: released app versions sign in with a session JWT (before
      // the OAuth sign-in, and installs that still hold it) or the app's own
      // OAuth client; both keep the waiver while the switch is off.
      it.each(
        (["session", "appOAuth"] as const).flatMap((kind) =>
          appIds.map((appId) => ({ kind, appId })),
        ),
      )(
        "is mobile for the app's $kind sign-in sending $appId",
        async ({ kind, appId }) => {
          const { database } = signedIn(kind);

          const context = await createContext(
            { headers: { "x-app-id": appId } },
            database,
            {} as AppConfig,
          );

          expect(context.identity).toMatchObject(
            kind === "session"
              ? { method: "session" }
              : { method: "oauth", oauthClientId: "beancount-mobile" },
          );
          expect(context.platform).toBe("mobile");
        },
      );

      it.each(appIds)("is web for an API key sending %s", async (appId) => {
        const { database } = signedIn("apikey");

        const context = await createContext(
          { headers: { "x-app-id": appId } },
          database,
          {} as AppConfig,
        );

        expect(context.identity?.method).toBe("apikey");
        expect(context.platform).toBe("web");
      });

      it.each(appIds)(
        "is web for an unauthenticated request sending %s",
        async (appId) => {
          getTokenFromCtx.mockReturnValue(undefined);
          const database = {
            db: {} as any,
            models: { jwt: { verify: jest.fn() } },
          } as unknown as DatabaseLayer;

          const context = await createContext(
            { headers: { "x-app-id": appId } },
            database,
            {} as AppConfig,
          );

          expect(context.identity).toBeUndefined();
          expect(context.platform).toBe("web");
        },
      );

      it("is web for the app once MOBILE_PLAN_LIMITS is on (ADR 001 D2)", async () => {
        const { database } = signedIn("appOAuth");

        const context = await createContext(
          { headers: { "x-app-id": "beancount-mobile" } },
          database,
          { mobilePlanLimits: true } as AppConfig,
        );

        expect(context.identity?.oauthClientId).toBe("beancount-mobile");
        expect(context.platform).toBe("web");
      });
    });

    describe("getCurrentUserId", () => {
      it("should return userId when user is authenticated", async () => {
        const mockToken = "valid-jwt-token";
        const mockUserId = "user-123";
        const sessionVerification = {
          userId: mockUserId,
          issuedAt: 1_700_000_000,
          expiresAt: 1_800_000_000,
        };

        getTokenFromCtx.mockReturnValue(mockToken);

        const mockService = {
          db: {} as any,
          models: {
            jwt: {
              verify: jest.fn().mockResolvedValue(sessionVerification),
            },
            user: {
              getById: jest
                .fn()
                .mockResolvedValue({ id: mockUserId, isBlocked: false }),
              updateLastSeenAt: jest.fn().mockResolvedValue(undefined),
            },
          },
        } as unknown as DatabaseLayer;

        const mockConfig = {} as AppConfig;
        const mockCtx = { headers: {} };

        const context = await createContext(mockCtx, mockService, mockConfig);
        const result = context.getCurrentUserId();

        expect(result).toBe(mockUserId);
      });

      it("should throw AuthenticationError when user is not authenticated", async () => {
        getTokenFromCtx.mockReturnValue(undefined);

        const mockService = {
          db: {} as any,
          models: {
            jwt: {
              verify: jest.fn(),
            },
          },
        } as unknown as DatabaseLayer;

        const mockConfig = {} as AppConfig;
        const mockCtx = { headers: {} };

        const context = await createContext(mockCtx, mockService, mockConfig);

        expect(() => context.getCurrentUserId()).toThrow(UnauthenticatedError);
        expect(() => context.getCurrentUserId()).toThrow(
          "Authentication required",
        );
      });
    });
  });
});
