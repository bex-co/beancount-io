// The model calls are stubbed: a parse that gets past its gates must never
// spend the shared AI quota from a unit test.
jest.mock("../../utils/call-llm", () => ({ callLLM: jest.fn() }));
jest.mock("../../utils/recommend-accounts", () => ({
  recommendAccounts: jest.fn(),
}));

import {
  LLMService,
  TEXT_ENCODING_HINT,
  UNREADABLE_STATEMENT_HINT,
} from "../llm-service";
import type { Identity } from "@/server/api/identity";
import { AuthorizationService } from "@/server/api/authorization";
import { LedgerAccountService } from "@/features/ledger/service/ledger-account-service";
import { callLLM } from "../../utils/call-llm";
import { recommendAccounts } from "../../utils/recommend-accounts";
import { BadUserInputError } from "@/shared/errors";
import { startStreamingObjectServer } from "@/shared/__tests__/helpers/streaming-object-server";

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

  // w31-routine/396: reading the format does not widen it. Another image type is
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

// w31-routine/396: the upload URL signs a declared type exactly as given, parameters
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
  const addTokenUsage = jest.fn();

  function makeService() {
    return new LLMService(
      { getApiContext: jest.fn() } as never,
      { getObjectMetadata, generateDownloadUrl } as never,
      {
        check: jest.fn().mockResolvedValue({ allowed: true }),
        addTokenUsage,
      } as never,
      {
        openai: { apiKey: "test-key", baseUrl: "https://api.openai.com/v1" },
      } as never,
      new AuthorizationService({ check: async () => true }),
    );
  }

  beforeEach(() => {
    jest.mocked(callLLM).mockReset();
    addTokenUsage.mockClear();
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

  it.each(["receipt", "statement"] as const)(
    "refuses an empty %s before the download, model, or charge",
    async (kind) => {
      getObjectMetadata.mockResolvedValue({
        contentType: "image/png",
        contentLength: 0,
      });
      const service = makeService();
      const parsing =
        kind === "receipt"
          ? service.parseReceipt(user, "tmp/usr_1/receipt.png", "alice/a")
          : service.parseFile(user, "tmp/usr_1/statement.png", "png");

      await expect(parsing).rejects.toMatchObject({
        category: "BAD_USER_INPUT",
        metadata: { field: "objectKey" },
      });
      expect(generateDownloadUrl).not.toHaveBeenCalled();
      expect(callLLM).not.toHaveBeenCalled();
      expect(addTokenUsage).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["application/pdf", pdfPart],
    ['application/pdf; name="r.pdf"', pdfPart],
    ["Application/PDF", pdfPart],
    ["image/png", imagePart],
    ["image/jpeg", imagePart],
    ["image/jpeg; charset=binary", imagePart],
    ["IMAGE/JPEG", imagePart],
  ])(
    "parseReceipt reads a receipt stored as %p",
    async (contentType, modelPart) => {
      getObjectMetadata.mockResolvedValue({ contentType, contentLength: 1 });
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

  // w31-routine/411: both providers refuse any file part but a PDF before sending a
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
    // w31-routine/411: what Windows browsers sign a `.csv` with.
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

// w31-routine/049: blank fileFormat bypassed input validation and reached PDP, quota,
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

// w31-routine/412: every text upload was read as UTF-8 with replacement, so a
// Windows-1252 OFX or CSV reached the model as "Caf� M�ller", a UTF-16 CSV as
// letters split by NULs, and grounding blanked the description a faithful
// model read. The bytes here are what the upload stores; the model is a stub
// that records its prompt and answers as one that read the statement right.
describe("LLMService decodes a text statement by what its bytes say", () => {
  const user: Identity = {
    userId: "usr_1",
    method: "session",
    scopes: new Set(),
  };
  const REPLACEMENT = String.fromCharCode(0xfffd);
  const NUL = String.fromCharCode(0);
  const csv =
    "Date,Payee,Description,Amount\r\n2026-01-05,Café Müller,Crème brûlée,-12.50\r\n";
  const ofx =
    "OFXHEADER:100\r\nDATA:OFXSGML\r\nVERSION:102\r\nSECURITY:NONE\r\nENCODING:USASCII\r\nCHARSET:1252\r\nCOMPRESSION:NONE\r\nOLDFILEUID:NONE\r\nNEWFILEUID:NONE\r\n\r\n" +
    "<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><CURDEF>EUR<BANKTRANLIST>\r\n" +
    "<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20260105<TRNAMT>-12.50<FITID>1<NAME>Café Müller<MEMO>Crème brûlée</STMTTRN>\r\n" +
    "</BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>\r\n";
  const cp1252 = (text: string) => Buffer.from(text, "latin1");
  const utf16le = (text: string) => Buffer.from(text, "utf16le");
  function utf16be(text: string): Buffer {
    const bytes = utf16le(text);
    for (let i = 0; i < bytes.length; i += 2) {
      [bytes[i], bytes[i + 1]] = [bytes[i + 1], bytes[i]];
    }
    return bytes;
  }
  const withPrefix = (prefix: number[], bytes: Buffer) =>
    Buffer.concat([Buffer.from(prefix), bytes]);
  const faithfulRow = {
    date: "2026-01-05",
    payee: "Café Müller",
    description: "Crème brûlée",
    amount: -12.5,
  };
  const getObjectMetadata = jest.fn();
  const addTokenUsage = jest.fn();

  function parse(
    bytes: Buffer,
    contentType: string,
    key = "tmp/usr_1/statement.csv",
    format = "csv",
  ) {
    getObjectMetadata.mockResolvedValue({ contentType });
    jest
      .spyOn(global, "fetch")
      .mockImplementation(async () => new Response(new Uint8Array(bytes)));
    return new LLMService(
      { getApiContext: jest.fn() } as never,
      {
        getObjectMetadata,
        generateDownloadUrl: async () => ({
          downloadUrl: "https://storage.invalid/statement",
          expiresIn: 600,
        }),
      } as never,
      {
        check: jest.fn().mockResolvedValue({ allowed: true }),
        addTokenUsage,
      } as never,
      {
        openai: { apiKey: "test-key", baseUrl: "https://api.openai.com/v1" },
      } as never,
      new AuthorizationService({ check: async () => true }),
    ).parseFile(user, key, format);
  }

  function sentText(): string {
    const [[{ messages }]] = jest.mocked(callLLM).mock.calls;
    return String(messages[0].content);
  }

  beforeEach(() => {
    jest.mocked(callLLM).mockReset();
    jest.mocked(callLLM).mockResolvedValue({
      transactions: [faithfulRow],
      tokenUsage: { inputTokens: 3, outputTokens: 2 },
    });
    addTokenUsage.mockReset();
  });

  afterEach(() => jest.restoreAllMocks());

  it.each([
    ["UTF-8 (control)", Buffer.from(csv, "utf8"), "text/csv"],
    [
      "UTF-8 with its BOM (control)",
      withPrefix([0xef, 0xbb, 0xbf], Buffer.from(csv, "utf8")),
      "text/csv",
    ],
    ["Windows-1252, undeclared", cp1252(csv), "text/csv"],
    [
      "Windows-1252, declared by its type",
      cp1252(csv),
      "text/csv; charset=windows-1252",
    ],
    [
      "UTF-16LE with its BOM (Excel's Unicode Text)",
      withPrefix([0xff, 0xfe], utf16le(csv)),
      "text/csv",
    ],
    [
      "UTF-16BE with its BOM",
      withPrefix([0xfe, 0xff], utf16be(csv)),
      "text/csv",
    ],
  ])(
    "sends a %s CSV whole and keeps the description",
    async (_name, bytes, contentType) => {
      await expect(parse(bytes, contentType)).resolves.toEqual({
        rows: [faithfulRow],
      });
      expect(sentText()).toContain(
        "2026-01-05,Café Müller,Crème brûlée,-12.50",
      );
      expect(sentText()).not.toContain(REPLACEMENT);
      expect(sentText()).not.toContain(NUL);
      expect(addTokenUsage).toHaveBeenCalledWith("usr_1", 5);
    },
  );

  it("reads an OFX 1.02 statement in the CHARSET:1252 its header declares", async () => {
    await expect(
      parse(cp1252(ofx), "application/x-ofx", "tmp/usr_1/s.ofx", "ofx"),
    ).resolves.toEqual({ rows: [faithfulRow] });
    expect(sentText()).toContain("<NAME>Café Müller<MEMO>Crème brûlée");
    expect(sentText()).not.toContain(REPLACEMENT);
  });

  it("keeps a literal U+FFFD that valid UTF-8 holds, and what a model copies of it", async () => {
    const text = `Date,Payee,Description,Amount\r\n2026-01-05,Café Müller,Cr${REPLACEMENT}me,-12.50\r\n`;
    const row = { ...faithfulRow, description: `Cr${REPLACEMENT}me` };
    jest.mocked(callLLM).mockResolvedValue({
      transactions: [row],
      tokenUsage: { inputTokens: 3, outputTokens: 2 },
    });
    await expect(parse(Buffer.from(text, "utf8"), "text/csv")).resolves.toEqual(
      { rows: [row] },
    );
  });

  it.each([
    ["UTF-16LE without a BOM", utf16le(csv), "text/csv", "NUL"],
    [
      "Windows-1252 bytes typed as UTF-8",
      cp1252(csv),
      "text/csv; charset=utf-8",
      "not valid utf-8",
    ],
    [
      "bytes Windows-1252 leaves undefined",
      Buffer.from([0x41, 0x2c, 0x81, 0x8d, 0x0d, 0x0a]),
      "text/csv",
      "neither UTF-8 nor Windows-1252",
    ],
  ])(
    "refuses %s as bad input before the model and any charge",
    async (_name, bytes, contentType, reason) => {
      await expect(parse(bytes, contentType)).rejects.toMatchObject({
        category: "BAD_USER_INPUT",
        message: expect.stringContaining(reason),
        metadata: { field: "objectKey", hint: TEXT_ENCODING_HINT },
      });
      expect(TEXT_ENCODING_HINT).toContain("CSV UTF-8");
      expect(callLLM).not.toHaveBeenCalled();
      expect(addTokenUsage).not.toHaveBeenCalled();
    },
  );
});

// The upload URL signs no length, so a 5 GiB object passed the size check
// and a text statement was read whole into memory before the model. Over the
// cap, an upload is refused before its download, the model and any charge;
// one replaced by a larger object after the check stops at the cap mid-stream.
describe("LLMService upload size cap", () => {
  const user: Identity = {
    userId: "usr_1",
    method: "session",
    scopes: new Set(),
  };
  const maxBytes = 1024 * 1024;
  const getObjectMetadata = jest.fn();
  const generateDownloadUrl = jest.fn();
  const usageCheck = jest.fn();
  const addTokenUsage = jest.fn();

  function makeService() {
    return new LLMService(
      { getApiContext: jest.fn() } as never,
      { getObjectMetadata, generateDownloadUrl } as never,
      { check: usageCheck, addTokenUsage } as never,
      {
        openai: { apiKey: "test-key", baseUrl: "https://api.openai.com/v1" },
        tempAssetMaxBytes: maxBytes,
      } as never,
      new AuthorizationService({ check: async () => true }),
    );
  }

  beforeEach(() => {
    jest.mocked(callLLM).mockReset();
    getObjectMetadata.mockReset();
    generateDownloadUrl.mockReset();
    addTokenUsage.mockReset();
    usageCheck.mockReset().mockResolvedValue({ allowed: true });
  });

  it.each([
    [
      "parseFile",
      () => makeService().parseFile(user, "tmp/usr_1/statement.csv", "csv"),
      "text/csv",
    ],
    [
      "parseReceipt",
      () =>
        makeService().parseReceipt(user, "tmp/usr_1/receipt.pdf", "alice/a"),
      "application/pdf",
    ],
  ])(
    "%s refuses an upload whose stored size is over the cap before its download, the model and any charge",
    async (_verb, run, contentType) => {
      getObjectMetadata.mockResolvedValue({
        contentType,
        contentLength: maxBytes + 1,
      });
      const refusal = run();
      await expect(refusal).rejects.toBeInstanceOf(BadUserInputError);
      await expect(refusal).rejects.toMatchObject({
        category: "BAD_USER_INPUT",
        metadata: {
          field: "objectKey",
          hint: expect.stringContaining("1 MiB (1,048,576 bytes)"),
        },
      });
      expect(generateDownloadUrl).not.toHaveBeenCalled();
      expect(callLLM).not.toHaveBeenCalled();
      expect(addTokenUsage).not.toHaveBeenCalled();
    },
  );

  it("passes an upload of exactly the cap on to its download", async () => {
    getObjectMetadata.mockResolvedValue({
      contentType: "text/csv",
      contentLength: maxBytes,
    });
    generateDownloadUrl.mockRejectedValue(new Error("past the gate"));
    await expect(
      makeService().parseFile(user, "tmp/usr_1/statement.csv", "csv"),
    ).rejects.toThrow("past the gate");
  });

  it.each([true, false])(
    "stops a text upload that grew past the cap after its check, mid-download (declares length: %s)",
    async (declareLength) => {
      const size = 64 * maxBytes;
      const store = await startStreamingObjectServer({ size, declareLength });
      getObjectMetadata.mockResolvedValue({
        contentType: "text/csv",
        contentLength: 10,
      });
      generateDownloadUrl.mockResolvedValue({
        downloadUrl: store.url,
        expiresIn: 600,
      });
      try {
        const refusal = makeService().parseFile(
          user,
          "tmp/usr_1/statement.csv",
          "csv",
        );
        await expect(refusal).rejects.toBeInstanceOf(BadUserInputError);
        await expect(refusal).rejects.toMatchObject({
          category: "BAD_USER_INPUT",
          metadata: { field: "objectKey" },
        });
        expect(await store.closedEarly).toBe(true);
        expect(store.sent()).toBeLessThan(size);
        expect(callLLM).not.toHaveBeenCalled();
        expect(addTokenUsage).not.toHaveBeenCalled();
      } finally {
        await store.close();
      }
    },
  );
});
