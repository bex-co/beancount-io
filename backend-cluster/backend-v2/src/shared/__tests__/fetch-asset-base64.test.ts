import { fetchAssetAsBase64 } from "../fetch-asset-base64";

describe("fetchAssetAsBase64", () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it("strips the prefix from a data: URI and returns its base64 payload and type", async () => {
    const base64 = Buffer.from("hello").toString("base64");

    const result = await fetchAssetAsBase64(`data:text/plain;base64,${base64}`);

    expect(result).toEqual({ base64, contentType: "text/plain" });
  });

  it("keeps a data: URI type's parameters and answers no type when it has none", async () => {
    await expect(
      fetchAssetAsBase64("data:image/heic;name=r.heic;base64,AAAA"),
    ).resolves.toEqual({
      base64: "AAAA",
      contentType: "image/heic;name=r.heic",
    });
    await expect(fetchAssetAsBase64("data:;base64,AAAA")).resolves.toEqual({
      base64: "AAAA",
    });
  });

  it("fetches a remote URL and returns base64 of the body with the type it was served as", async () => {
    const bytes = Buffer.from("receipt-bytes");
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      headers: new Headers({ "content-type": "image/png" }),
      arrayBuffer: async () =>
        bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length),
    }) as unknown as typeof fetch;

    const result = await fetchAssetAsBase64("https://example.com/receipt.png");

    expect(result).toEqual({
      base64: bytes.toString("base64"),
      contentType: "image/png",
    });
    expect(global.fetch).toHaveBeenCalledWith(
      "https://example.com/receipt.png",
    );
  });

  it("answers no type for a remote body served without one", async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      headers: new Headers(),
      arrayBuffer: async () => new ArrayBuffer(0),
    }) as unknown as typeof fetch;

    await expect(
      fetchAssetAsBase64("https://example.com/receipt"),
    ).resolves.toEqual({ base64: "" });
  });

  it("throws when the remote response is not ok", async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: false,
      status: 404,
    }) as unknown as typeof fetch;

    await expect(
      fetchAssetAsBase64("https://example.com/missing.png"),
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
      fetchAssetAsBase64("https://example.com/missing.png", () => missing),
    ).rejects.toBe(missing);
  });

  it("keeps any other failure unexpected even with a missing error", async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: false,
      status: 503,
    }) as unknown as typeof fetch;

    await expect(
      fetchAssetAsBase64("https://example.com/a.png", () => new Error("no")),
    ).rejects.toThrow("asset download failed with status 503");
  });
});
