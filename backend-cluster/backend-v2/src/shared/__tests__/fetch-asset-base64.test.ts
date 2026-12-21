import { fetchAssetAsBase64 } from "../fetch-asset-base64";
import { BodyTooLargeError } from "../read-capped-body";
import { startStreamingObjectServer } from "./helpers/streaming-object-server";

const MIB = 1024 * 1024;
const options = { maxBytes: MIB };

describe("fetchAssetAsBase64", () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it("strips the prefix from a data: URI and returns its base64 payload and type", async () => {
    const base64 = Buffer.from("hello").toString("base64");

    const result = await fetchAssetAsBase64(
      `data:text/plain;base64,${base64}`,
      options,
    );

    expect(result).toEqual({ base64, contentType: "text/plain" });
  });

  it("keeps a data: URI type's parameters and answers no type when it has none", async () => {
    await expect(
      fetchAssetAsBase64("data:image/heic;name=r.heic;base64,AAAA", options),
    ).resolves.toEqual({
      base64: "AAAA",
      contentType: "image/heic;name=r.heic",
    });
    await expect(
      fetchAssetAsBase64("data:;base64,AAAA", options),
    ).resolves.toEqual({
      base64: "AAAA",
    });
  });

  it("fetches a remote URL and returns base64 of the body with the type it was served as", async () => {
    const bytes = Buffer.from("receipt-bytes");
    global.fetch = jest
      .fn()
      .mockResolvedValue(
        new Response(bytes, { headers: { "content-type": "image/png" } }),
      ) as unknown as typeof fetch;

    const result = await fetchAssetAsBase64(
      "https://example.com/receipt.png",
      options,
    );

    expect(result).toEqual({
      base64: bytes.toString("base64"),
      contentType: "image/png",
    });
    expect(global.fetch).toHaveBeenCalledWith(
      "https://example.com/receipt.png",
    );
  });

  it("answers no type for a remote body served without one", async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValue(new Response(null)) as unknown as typeof fetch;

    await expect(
      fetchAssetAsBase64("https://example.com/receipt", options),
    ).resolves.toEqual({ base64: "" });
  });

  it("throws when the remote response is not ok", async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: false,
      status: 404,
    }) as unknown as typeof fetch;

    await expect(
      fetchAssetAsBase64("https://example.com/missing.png", options),
    ).rejects.toThrow("asset download failed with status 404");
  });

  // w1/190: an issued but never-uploaded receipt is the caller's miss.
  it("throws the caller's error for a 404 when it names one", async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: false,
      status: 404,
    }) as unknown as typeof fetch;
    const missing = new Error("Temporary asset not found");

    await expect(
      fetchAssetAsBase64("https://example.com/missing.png", {
        ...options,
        missing: () => missing,
      }),
    ).rejects.toBe(missing);
  });

  it("keeps any other failure unexpected even with a missing error", async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: false,
      status: 503,
    }) as unknown as typeof fetch;

    await expect(
      fetchAssetAsBase64("https://example.com/a.png", {
        ...options,
        missing: () => new Error("no"),
      }),
    ).rejects.toThrow("asset download failed with status 503");
  });
});

// The upload URL signs no length and can replace a checked object until it
// expires, so the download itself stops at the cap instead of buffering a
// body of any size whole (a 96 MiB object grew memory by about 4x).
describe("fetchAssetAsBase64 byte cap", () => {
  it.each([
    ["declares its length", true],
    ["declares no length", false],
  ])(
    "cancels a body over the cap that %s, before reading it whole",
    async (_label, declareLength) => {
      const size = 64 * MIB;
      const store = await startStreamingObjectServer({ size, declareLength });
      try {
        await expect(
          fetchAssetAsBase64(store.url, { maxBytes: MIB }),
        ).rejects.toBeInstanceOf(BodyTooLargeError);
        expect(await store.closedEarly).toBe(true);
        expect(store.sent()).toBeLessThan(size);
      } finally {
        await store.close();
      }
    },
  );

  it("throws the caller's error for a body over the cap when it names one", async () => {
    const store = await startStreamingObjectServer({
      size: 2 * MIB,
      declareLength: false,
    });
    const tooLarge = new Error("receipt too large");
    try {
      await expect(
        fetchAssetAsBase64(store.url, {
          maxBytes: MIB,
          tooLarge: () => tooLarge,
        }),
      ).rejects.toBe(tooLarge);
    } finally {
      await store.close();
    }
  });

  it("reads a body of exactly the cap whole", async () => {
    const store = await startStreamingObjectServer({
      size: MIB,
      contentType: "application/pdf",
    });
    try {
      await expect(
        fetchAssetAsBase64(store.url, { maxBytes: MIB }),
      ).resolves.toEqual({
        base64: Buffer.alloc(MIB, "1").toString("base64"),
        contentType: "application/pdf",
      });
      expect(await store.closedEarly).toBe(false);
    } finally {
      await store.close();
    }
  });
});
