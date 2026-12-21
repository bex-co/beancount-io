import { prepareLlmMessage } from "../prepare-llm-message";
import { BodyTooLargeError } from "@/shared/read-capped-body";
import { startStreamingObjectServer } from "@/shared/__tests__/helpers/streaming-object-server";

const url = "https://storage.invalid/source";
const maxBytes = 1024 * 1024;
const prompts = {
  system: (format: string) => `System ${format}`,
  text: (format: string, text: string) => `Text ${format}: ${text}`,
  image: () => "Analyze image",
  file: (format: string) => `Analyze ${format}`,
};

afterEach(() => jest.restoreAllMocks());

it("returns exactly the downloaded text used in the model message without another fetch", async () => {
  const source =
    '\uFEFFDate;Memo;Amount\r\n2026-10-01;"Café\nFrühstück";-23,10\r\n';
  const fetchFile = jest
    .spyOn(global, "fetch")
    .mockResolvedValue(new Response(source));
  const prepared = await prepareLlmMessage({
    fileUrl: url,
    format: "csv",
    mediaType: "text/csv",
    maxBytes,
    prompts,
  });
  // The decoder drops the UTF-8 BOM once; grounding and the model must
  // receive the same decoded string, including its line endings.
  const decoded = source.slice(1);
  expect(prepared).toEqual({
    system: "System csv",
    sourceText: decoded,
    messages: [{ role: "user", content: `Text csv: ${decoded}` }],
  });
  expect(fetchFile).toHaveBeenCalledTimes(1);
  expect(fetchFile).toHaveBeenCalledWith(url);
});

// w31-routine/412: the stored type's charset decodes the bytes, for the model and
// grounding alike; Windows-1250 bytes read as Windows-1252 would be "£ódŸ".
it("decodes downloaded text in the charset it is given", async () => {
  jest
    .spyOn(global, "fetch")
    .mockResolvedValue(new Response(Buffer.from([0xa3, 0xf3, 0x64, 0x9f])));
  const prepared = await prepareLlmMessage({
    fileUrl: url,
    format: "csv",
    mediaType: "text/csv",
    charset: "windows-1250",
    maxBytes,
    prompts,
  });
  expect(prepared.sourceText).toBe("Łódź");
  expect(prepared.messages).toEqual([
    { role: "user", content: "Text csv: Łódź" },
  ]);
});

it.each([
  {
    format: "png",
    mediaType: "image/png",
    part: { type: "image", image: url },
    prompt: "Analyze image",
  },
  {
    format: "pdf",
    mediaType: "application/pdf",
    part: { type: "file", mediaType: "application/pdf", data: url },
    prompt: "Analyze pdf",
  },
])(
  "does not invent sourceText or download binary $format payloads",
  async ({ format, mediaType, part, prompt }) => {
    const fetchFile = jest.spyOn(global, "fetch");
    const prepared = await prepareLlmMessage({
      fileUrl: url,
      format,
      mediaType,
      maxBytes,
      prompts,
    });
    expect(prepared).toEqual({
      system: `System ${format}`,
      messages: [
        { role: "user", content: [part, { type: "text", text: prompt }] },
      ],
    });
    expect(prepared).not.toHaveProperty("sourceText");
    expect(fetchFile).not.toHaveBeenCalled();
  },
);

// The upload URL can replace a checked object with a larger one until it
// expires, so the text download stops at the cap instead of reading a body of
// any size into memory before the model.
it("cancels a text download over the cap instead of reading it whole", async () => {
  const size = 64 * maxBytes;
  const store = await startStreamingObjectServer({
    size,
    declareLength: false,
  });
  try {
    await expect(
      prepareLlmMessage({
        fileUrl: store.url,
        format: "csv",
        mediaType: "text/csv",
        maxBytes,
        prompts,
      }),
    ).rejects.toBeInstanceOf(BodyTooLargeError);
    expect(await store.closedEarly).toBe(true);
    expect(store.sent()).toBeLessThan(size);
  } finally {
    await store.close();
  }
});
