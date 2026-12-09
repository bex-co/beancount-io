import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ReceiptUploadZone } from "../receipt-upload-zone";

/**
 * A file input keeps its last choice even after the page refuses it, and
 * Chrome sends no change for the same path chosen again: a refused file
 * fixed in place could not be chosen again (w5/1313). jsdom sends the change
 * either way, so the test pins the cause instead: the handler takes the
 * file, then the input is emptied. Smart Import has the same test beside
 * its file picker.
 */
vi.mock("@/common/hooks/use-translations", () => ({
  useTranslations: () => ({
    t: (key: string) => key,
    i18n: { language: "en" },
  }),
}));
vi.mock("@tanstack/react-router", async () => {
  const { routerMock } = await import("@/test/mocks/router");
  return routerMock;
});

/** The input's value as the page leaves it; jsdom cannot hold a real path. */
function trackValue(input: HTMLInputElement, path: string) {
  let value = path;
  Object.defineProperty(input, "value", {
    configurable: true,
    get: () => value,
    set: (next: string) => {
      value = next;
    },
  });
  return () => value;
}

function choose(container: HTMLElement, file: File) {
  const input = container.querySelector<HTMLInputElement>("input[type=file]")!;
  const value = trackValue(input, `C:\\fakepath\\${file.name}`);
  fireEvent.change(input, { target: { files: [file] } });
  return value;
}

const bytes = (megabytes: number) => new Uint8Array(megabytes * 1024 * 1024);

describe("choosing a refused file again on Upload Receipt (w5/1313)", () => {
  it("refuses an empty receipt before handing it to upload", () => {
    const onFileAccepted = vi.fn();
    const { container } = render(
      <ReceiptUploadZone onFileAccepted={onFileAccepted} isUploading={false} />,
    );

    const empty = choose(
      container,
      new File([], "qa-receipt.png", { type: "image/png" }),
    );

    expect(screen.getByRole("alert")).toHaveTextContent(
      "receipt.upload.emptyFile",
    );
    expect(onFileAccepted).not.toHaveBeenCalled();
    expect(empty()).toBe("");
  });

  it("checks the file as it is now, at the same path", () => {
    const onFileAccepted = vi.fn();
    const { container } = render(
      <ReceiptUploadZone onFileAccepted={onFileAccepted} isUploading={false} />,
    );

    const tooLarge = choose(
      container,
      new File([bytes(6)], "qa-receipt.png", { type: "image/png" }),
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "receipt.upload.fileTooLarge",
    );
    expect(tooLarge()).toBe("");
    expect(onFileAccepted).not.toHaveBeenCalled();

    const fixed = new File(["png"], "qa-receipt.png", { type: "image/png" });
    const accepted = choose(container, fixed);
    expect(onFileAccepted).toHaveBeenCalledWith(fixed);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(accepted()).toBe("");
  });
});
