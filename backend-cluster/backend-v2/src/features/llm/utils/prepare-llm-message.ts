import { type ImagePart, type FilePart, type ModelMessage } from "ai";
import { classifyFile, resolveMediaType } from "./media-type-utils";
import { decodeTextUpload } from "./decode-text-upload";
import { ServiceUnavailableError } from "@/shared/errors";
import { readCappedBody } from "@/shared/read-capped-body";

type PromptBuilders = {
  system: (format: string) => string;
  text: (format: string, content: string) => string;
  image: () => string;
  file: (format: string) => string;
};

/**
 * The model request for an upload. Text is downloaded and decoded here, by
 * `charset` (the stored type's parameter) and what its bytes say
 * (`decodeTextUpload`), and returned as `sourceText` too, so grounding reads
 * exactly what the model read. Text is read up to `maxBytes`: past it the
 * download is cancelled with a `BodyTooLargeError`, since the upload URL can
 * replace a checked object with a larger one.
 */
export async function prepareLlmMessage({
  fileUrl,
  format,
  mediaType,
  charset,
  maxBytes,
  prompts,
}: {
  fileUrl: string;
  format: string;
  mediaType?: string;
  charset?: string;
  maxBytes: number;
  prompts: PromptBuilders;
}): Promise<{
  system: string;
  messages: ModelMessage[];
  sourceText?: string;
}> {
  const system = prompts.system(format);
  const category = classifyFile(format, mediaType);

  if (category === "text") {
    const response = await fetch(fileUrl);
    if (!response.ok) {
      throw new ServiceUnavailableError(
        `File download (${response.status} ${response.statusText})`.trim(),
      );
    }
    const textContent = decodeTextUpload(
      await readCappedBody(response, maxBytes),
      charset,
    );
    return {
      system,
      sourceText: textContent,
      messages: [
        {
          role: "user",
          content: prompts.text(format, textContent),
        },
      ],
    };
  }

  if (category === "image") {
    const imagePart: ImagePart = { type: "image", image: fileUrl };
    return {
      system,
      messages: [
        {
          role: "user",
          content: [imagePart, { type: "text", text: prompts.image() }],
        },
      ],
    };
  }

  const filePart: FilePart = {
    type: "file",
    mediaType: resolveMediaType(format, mediaType),
    data: fileUrl,
  };
  return {
    system,
    messages: [
      {
        role: "user",
        content: [filePart, { type: "text", text: prompts.file(format) }],
      },
    ],
  };
}
