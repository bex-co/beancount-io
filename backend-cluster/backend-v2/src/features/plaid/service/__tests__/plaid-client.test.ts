import {
  AxiosError,
  AxiosHeaders,
  type AxiosResponse,
  type InternalAxiosRequestConfig,
} from "axios";
import { PlaidApi } from "plaid";

jest.mock("@/shared/logger", () => ({
  logger: {
    child: jest.fn().mockReturnValue({
      debug: jest.fn(),
      info: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
    }),
  },
}));

import { PlaidClient } from "../plaid-client";

const config = {
  headers: new AxiosHeaders(),
} as InternalAxiosRequestConfig;

/** The error the Plaid SDK rejects with when Plaid answers `status`. */
function plaidErrorResponse(status: number, errorCode: string) {
  const response: AxiosResponse = {
    status,
    statusText: "",
    headers: {},
    config,
    data: {
      error_type: status === 400 ? "INVALID_INPUT" : "API_ERROR",
      error_code: errorCode,
      error_message: "",
      display_message: null,
      request_id: "req-1",
    },
  };
  return new AxiosError(
    `Request failed with status code ${status}`,
    AxiosError.ERR_BAD_REQUEST,
    config,
    {},
    response,
  );
}

function plaidClient() {
  return new PlaidClient({
    clientId: "client-id",
    secret: "secret",
    environment: "sandbox",
    webhookUrl: "",
  });
}

describe("PlaidClient.getWebhookVerificationKey", () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("returns the key Plaid serves", async () => {
    const key = { kid: "kid-1", kty: "EC", crv: "P-256" };
    jest
      .spyOn(PlaidApi.prototype, "webhookVerificationKeyGet")
      .mockResolvedValue({
        data: { key, request_id: "req-1" },
      } as unknown as Awaited<
        ReturnType<PlaidApi["webhookVerificationKeyGet"]>
      >);

    await expect(
      plaidClient().getWebhookVerificationKey("kid-1"),
    ).resolves.toEqual(key);
  });

  it("returns null when Plaid answers that it has no key with that id", async () => {
    jest
      .spyOn(PlaidApi.prototype, "webhookVerificationKeyGet")
      .mockRejectedValue(
        plaidErrorResponse(400, "INVALID_WEBHOOK_VERIFICATION_KEY_ID"),
      );

    await expect(
      plaidClient().getWebhookVerificationKey("kid-unknown"),
    ).resolves.toBeNull();
  });

  it.each([
    ["a Plaid server error", plaidErrorResponse(500, "INTERNAL_SERVER_ERROR")],
    ["another Plaid input error", plaidErrorResponse(400, "INVALID_API_KEYS")],
    [
      "a network error",
      new AxiosError("socket hang up", AxiosError.ERR_NETWORK, config, {}),
    ],
  ])("rethrows %s", async (_case, error) => {
    jest
      .spyOn(PlaidApi.prototype, "webhookVerificationKeyGet")
      .mockRejectedValue(error);

    await expect(plaidClient().getWebhookVerificationKey("kid-1")).rejects.toBe(
      error,
    );
  });
});
