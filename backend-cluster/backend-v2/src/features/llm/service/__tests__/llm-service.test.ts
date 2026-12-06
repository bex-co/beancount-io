// The model calls are stubbed: a parse that gets past its gates must never
// spend the shared AI quota from a unit test.
jest.mock("../../utils/call-llm", () => ({ callLLM: jest.fn() }));
jest.mock("../../utils/recommend-accounts", () => ({
  recommendAccounts: jest.fn(),
}));

import { LLMService, UNREADABLE_STATEMENT_HINT } from "../llm-service";
import type { Identity } from "@/server/api/identity";
import { AuthorizationService } from "@/server/api/authorization";
import { LedgerAccountService } from "@/features/ledger/service/ledger-account-service";
import { callLLM } from "../../utils/call-llm";
import { recommendAccounts } from "../../utils/recommend-accounts";

/**
 * The parse verbs turn a caller-supplied S3 key into object metadata plus a
 * presigned read handed to the LLM — the key is the only authorization on
 * that path, so these tests pin the uploader-ownership check in front of
 * every S3 call. The ledger-scope side of the same verbs is covered by
 * `llm-service-scope.test.ts`; a session identity is used here so the scope
 * gate passes and only the key ownership can be what refuses.
 */
describe("LLMService temp-asset ownership", () => {
  const sessionUser: Identity = {
    userId: "usr_1",
    method: "session",
    scopes: new Set(),
  };

  const getObjectMetadata = jest.fn();
  const generateDownloadUrl = jest.fn();
  const usageCheck = jest.fn();

  function makeService() {
    const authorization = new AuthorizationService({
      check: async ({ user, object }) => {
        if (object.startsWith("user:")) return user === object;
        const key = object.slice("temp_asset:".length);
        return (
          object.startsWith("temp_asset:") &&
          key.startsWith(`tmp/${user.slice("user:".length)}/`) &&
          key.length > `tmp/${user.slice("user:".length)}/`.length
        );
      },
    });
    return new LLMService(
      { getApiContext: jest.fn() } as never,
      { getObjectMetadata, generateDownloadUrl } as never,
      { check: usageCheck, addTokenUsage: jest.fn() } as never,
      {
        openai: { apiKey: "test-key", baseUrl: "https://api.openai.com/v1" },
      } as never,
      authorization,
    );
  }

  beforeEach(() => {
    jest.clearAllMocks();
    usageCheck.mockResolvedValue({ allowed: true });
  });

  it("parseFile refuses another tenant's key before touching S3", async () => {
    await expect(
      makeService().parseFile(sessionUser, "tmp/other/statement.csv", "csv"),
    ).rejects.toMatchObject({ category: "NOT_FOUND" });

    expect(getObjectMetadata).not.toHaveBeenCalled();
    expect(generateDownloadUrl).not.toHaveBeenCalled();
  });

  it("parseFile refuses an ownerless (pre-binding) key", async () => {
    await expect(
      makeService().parseFile(
        sessionUser,
        "tmp/2026-01-01-statement.csv",
        "csv",
      ),
    ).rejects.toMatchObject({ category: "NOT_FOUND" });

    expect(getObjectMetadata).not.toHaveBeenCalled();
  });

  it("parseReceipt refuses another tenant's key before touching S3", async () => {
    await expect(
      makeService().parseReceipt(
        sessionUser,
        "tmp/other/receipt.jpg",
        "alice/a",
      ),
    ).rejects.toMatchObject({ category: "NOT_FOUND" });

    expect(getObjectMetadata).not.toHaveBeenCalled();
    expect(generateDownloadUrl).not.toHaveBeenCalled();
  });

  it("parseReceipt refuses a permanent-asset key", async () => {
    await expect(
      makeService().parseReceipt(
        sessionUser,
        "assets/repo_42/receipt.jpg",
        "alice/a",
      ),
    ).rejects.toMatchObject({ category: "NOT_FOUND" });

    expect(getObjectMetadata).not.toHaveBeenCalled();
  });
});

// w21/108: any image/* passed, so an iPhone HEIC reached the model and failed
// there as an unreadable receipt.
describe("LLMService receipt formats", () => {
  const user: Identity = {
    userId: "usr_1",
    method: "session",
    scopes: new Set(),
  };
  const getObjectMetadata = jest.fn();
  const generateDownloadUrl = jest.fn();

  function makeService() {
    return new LLMService(
      { getApiContext: jest.fn() } as never,
      { getObjectMetadata, generateDownloadUrl } as never,
      {
        check: jest.fn().mockResolvedValue({ allowed: true }),
        addTokenUsage: jest.fn(),
      } as never,
      {
        openai: { apiKey: "test-key", baseUrl: "https://api.openai.com/v1" },
      } as never,
      new AuthorizationService({ check: async () => true }),
    );
  }

  it("refuses a HEIC with a clear message before the model sees it", async () => {
    getObjectMetadata.mockResolvedValue({ contentType: "image/heic" });
    await expect(
      makeService().parseReceipt(user, "tmp/usr_1/receipt.heic", "alice/a"),
    ).rejects.toMatchObject({
      category: "BAD_USER_INPUT",
      message: expect.stringContaining("JPEG, PNG, GIF, WEBP"),
    });
    expect(generateDownloadUrl).not.toHaveBeenCalled();
  });

  // w1/231: a PUT without a Content-Type stored the JPEG as
  // binary/octet-stream, and the parser refused it as "not an image".
  it.each(["binary/octet-stream", "application/octet-stream", undefined])(
    "reads a JPEG stored as %p by its key's extension",
    async (contentType) => {
      getObjectMetadata.mockResolvedValue({ contentType });
      generateDownloadUrl.mockRejectedValue(new Error("past the gate"));
      await expect(
        makeService().parseReceipt(user, "tmp/usr_1/receipt.jpg", "alice/a"),
      ).rejects.toThrow("past the gate");
    },
  );

  it("names objectKey and the stored type when neither says image", async () => {
    getObjectMetadata.mockResolvedValue({ contentType: "binary/octet-stream" });
    generateDownloadUrl.mockReset();
    await expect(
      makeService().parseReceipt(user, "tmp/usr_1/receipt", "alice/a"),
    ).rejects.toMatchObject({
      category: "BAD_USER_INPUT",
      message:
        "objectKey must name an image (JPEG, PNG, GIF, WEBP) or PDF file; it was uploaded as binary/octet-stream",
      metadata: {
        field: "objectKey",
        hint: expect.stringContaining("uploadHeaders"),
      },
    });
    expect(generateDownloadUrl).not.toHaveBeenCalled();
  });

  // w31/396: reading the format does not widen it. Another image type is
  // refused in any spelling, and the message names the type as stored.
  it.each(["image/heic", "Image/HEIC; charset=binary"])(
    "still refuses %p on a key with no extension",
    async (contentType) => {
      getObjectMetadata.mockResolvedValue({ contentType });
      generateDownloadUrl.mockReset();
      await expect(
        makeService().parseReceipt(user, "tmp/usr_1/receipt", "alice/a"),
      ).rejects.toMatchObject({
        category: "BAD_USER_INPUT",
        message: `objectKey must name an image (JPEG, PNG, GIF, WEBP) or PDF file; it was uploaded as ${contentType}`,
        metadata: { field: "objectKey" },
      });
      expect(generateDownloadUrl).not.toHaveBeenCalled();
    },
  );
});

// w31/396: the upload URL signs a declared type exactly as given, parameters
// and case included, so the stored object keeps that spelling. Media types are
// case-insensitive and parameters do not change the format (RFC 9110 §8.3.1),
// so the parse reads the lowercased `type/subtype`. The keys carry no
// extension, so only the stored type can pass the gate.
describe("LLMService reads a signed type's format", () => {
  const user: Identity = {
    userId: "usr_1",
    method: "session",
    scopes: new Set(),
  };
  const downloadUrl = "https://storage.invalid/upload";
  const tokenUsage = { inputTokens: 3, outputTokens: 2 };
  const receipt = {
    date: "2026-12-01",
    payee: "QA Synthetic Cafe",
    description: "Coffee",
    amount: -4.5,
  };
  const getObjectMetadata = jest.fn();
  const generateDownloadUrl = jest.fn();

  function makeService() {
    return new LLMService(
      { getApiContext: jest.fn() } as never,
      { getObjectMetadata, generateDownloadUrl } as never,
      {
        check: jest.fn().mockResolvedValue({ allowed: true }),
        addTokenUsage: jest.fn(),
      } as never,
      {
        openai: { apiKey: "test-key", baseUrl: "https://api.openai.com/v1" },
      } as never,
      new AuthorizationService({ check: async () => true }),
    );
  }

  beforeEach(() => {
    jest.mocked(callLLM).mockReset();
    getObjectMetadata.mockReset();
    generateDownloadUrl.mockReset();
    generateDownloadUrl.mockResolvedValue({ downloadUrl, expiresIn: 600 });
    jest.mocked(callLLM).mockResolvedValue({
      transactions: [receipt],
      tokenUsage,
    });
    jest.mocked(recommendAccounts).mockResolvedValue({
      recommendation: {
        sourceAccount: null,
        targetAccount: null,
        confidence: 0,
        reasoning: "",
      },
      tokenUsage,
    });
    jest
      .spyOn(LedgerAccountService.prototype, "getAccountDirectives")
      .mockResolvedValue([]);
  });

  afterEach(() => jest.restoreAllMocks());

  const pdfPart = {
    type: "file",
    mediaType: "application/pdf",
    data: downloadUrl,
  };
  const imagePart = { type: "image", image: downloadUrl };

  it.each([
    ["application/pdf", pdfPart],
    ['application/pdf; name="r.pdf"', pdfPart],
    ["Application/PDF", pdfPart],
    ["image/jpeg", imagePart],
    ["image/jpeg; charset=binary", imagePart],
    ["IMAGE/JPEG", imagePart],
  ])(
    "parseReceipt reads a receipt stored as %p",
    async (contentType, modelPart) => {
      getObjectMetadata.mockResolvedValue({ contentType });
      await expect(
        makeService().parseReceipt(user, "tmp/usr_1/receipt", "alice/a"),
      ).resolves.toMatchObject({ payee: receipt.payee, amount: -4.5 });
      expect(callLLM).toHaveBeenCalledTimes(1);
      expect(callLLM).toHaveBeenCalledWith(
        expect.objectContaining({
          messages: [{ role: "user", content: [modelPart, expect.anything()] }],
        }),
      );
    },
  );

  it.each(['Application/PDF; name="s.pdf"', "APPLICATION/PDF"])(
    "parseFile hands the model application/pdf for a statement stored as %p",
    async (contentType) => {
      getObjectMetadata.mockResolvedValue({ contentType });
      await makeService().parseFile(user, "tmp/usr_1/statement", "pdf");
      expect(callLLM).toHaveBeenCalledWith(
        expect.objectContaining({
          messages: [{ role: "user", content: [pdfPart, expect.anything()] }],
        }),
      );
    },
  );
});

// w21/325: a statement import sent a HEIC to the model too, and it failed as a
// generic parse error; only receipts had the allowlist.
describe("LLMService statement formats", () => {
  const user: Identity = {
    userId: "usr_1",
    method: "session",
    scopes: new Set(),
  };
  const getObjectMetadata = jest.fn();
  const generateDownloadUrl = jest.fn();

  function makeService() {
    return new LLMService(
      { getApiContext: jest.fn() } as never,
      { getObjectMetadata, generateDownloadUrl } as never,
      {
        check: jest.fn().mockResolvedValue({ allowed: true }),
        addTokenUsage: jest.fn(),
      } as never,
      {
        openai: { apiKey: "test-key", baseUrl: "https://api.openai.com/v1" },
      } as never,
      new AuthorizationService({ check: async () => true }),
    );
  }

  beforeEach(() => {
    getObjectMetadata.mockReset();
    generateDownloadUrl.mockReset();
  });

  it.each(["image/heic", "image/heif", "image/tiff", "image/bmp; charset=x"])(
    "refuses %s with the accepted formats, before the model sees it",
    async (contentType) => {
      getObjectMetadata.mockResolvedValue({ contentType });
      await expect(
        makeService().parseFile(user, "tmp/usr_1/statement.heic", "image"),
      ).rejects.toMatchObject({
        category: "BAD_USER_INPUT",
        message: expect.stringContaining("JPEG, PNG, GIF, WEBP"),
      });
      expect(generateDownloadUrl).not.toHaveBeenCalled();
    },
  );

  // w31/411: both providers refuse any file part but a PDF before sending a
  // request, so these failed as an internal error.
  it.each([
    [
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "tmp/usr_1/statement.xlsx",
      "xlsx",
    ],
    [
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "tmp/usr_1/statement.csv",
      "csv",
    ],
    ["application/vnd.ms-excel", "tmp/usr_1/statement.xls", "xls"],
    [
      "application/vnd.oasis.opendocument.spreadsheet",
      "tmp/usr_1/statement.ods",
      "ods",
    ],
    [
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "tmp/usr_1/statement.docx",
      "docx",
    ],
    ["binary/octet-stream", "tmp/usr_1/statement.xlsx", "xlsx"],
    [undefined, "tmp/usr_1/statement", "xlsx"],
  ])(
    "refuses %s at %s (fileFormat %s) as bad input, before the download",
    async (contentType, key, format) => {
      getObjectMetadata.mockResolvedValue({ contentType });
      await expect(
        makeService().parseFile(user, key, format),
      ).rejects.toMatchObject({
        category: "BAD_USER_INPUT",
        message: expect.stringContaining("CSV, OFX, QIF or PDF export"),
        metadata: {
          field: "objectKey",
          hint: UNREADABLE_STATEMENT_HINT,
        },
      });
      expect(generateDownloadUrl).not.toHaveBeenCalled();
    },
  );

  it.each([
    "text/csv",
    "application/pdf",
    "application/x-ofx",
    "image/jpeg",
    "image/png; charset=binary",
    // w31/411: what Windows browsers sign a `.csv` with.
    "application/vnd.ms-excel",
    "application/csv",
  ])("lets %s through to the model", async (contentType) => {
    getObjectMetadata.mockResolvedValue({ contentType });
    // Past the format check the service asks for the download URL.
    generateDownloadUrl.mockRejectedValue(new Error("stop here"));
    await expect(
      makeService().parseFile(user, "tmp/usr_1/statement.csv", "csv"),
    ).rejects.toThrow("stop here");
    expect(generateDownloadUrl).toHaveBeenCalled();
  });
});

// w31/049: blank fileFormat bypassed input validation and reached PDP, quota,
// S3, and the LLM system prompt ("specializing in  files").
describe("LLMService parseFile fileFormat validation", () => {
  const user: Identity = {
    userId: "usr_1",
    method: "session",
    scopes: new Set(),
  };

  it.each(["", "   ", "\t\n"])(
    "refuses blank fileFormat %j before authorization, quota, or S3",
    async (fileFormat) => {
      const authorizeOrThrow = jest.fn().mockResolvedValue({ allowed: true });
      const check = jest.fn().mockResolvedValue({ allowed: true });
      const getObjectMetadata = jest.fn();
      const generateDownloadUrl = jest.fn();
      const service = new LLMService(
        { getApiContext: jest.fn() } as never,
        { getObjectMetadata, generateDownloadUrl } as never,
        { check, addTokenUsage: jest.fn() } as never,
        {
          openai: { apiKey: "test-key", baseUrl: "https://api.openai.com/v1" },
        } as never,
        { authorize: jest.fn(), authorizeOrThrow },
      );

      await expect(
        service.parseFile(user, "tmp/usr_1/statement.csv", fileFormat),
      ).rejects.toMatchObject({
        category: "BAD_USER_INPUT",
        message: "fileFormat must not be empty",
        metadata: {
          field: "fileFormat",
          hint: expect.any(String),
        },
      });

      expect(authorizeOrThrow).not.toHaveBeenCalled();
      expect(check).not.toHaveBeenCalled();
      expect(getObjectMetadata).not.toHaveBeenCalled();
      expect(generateDownloadUrl).not.toHaveBeenCalled();
    },
  );
});
