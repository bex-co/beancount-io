import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { FileUpload } from "../file-upload";

/**
 * A file input keeps its last choice even after the page refuses it, and
 * Chrome sends no change for the same path chosen again: a refused file
 * fixed in place could not be chosen again (w5/1313). jsdom sends the change
 * either way, so the test pins the cause instead: the handler takes the
 * file, then the input is emptied. Upload Receipt has the same test beside
 * its upload zone.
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

describe("choosing a refused file again on Smart Import (w5/1313)", () => {
  it("Smart Import checks the file as it is now, at the same path", async () => {
    const onFileSelected = vi.fn();
    const { container } = render(
      <FileUpload onFileSelected={onFileSelected} />,
    );

    const tooLarge = choose(
      container,
      new File([bytes(11)], "qa-statement.csv", { type: "text/csv" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "importer.upload.fileSizeError",
    );
    expect(tooLarge()).toBe("");

    const stillTooLarge = choose(
      container,
      new File([bytes(11)], "qa-statement.csv", { type: "text/csv" }),
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "importer.upload.fileSizeError",
    );
    expect(stillTooLarge()).toBe("");
    expect(onFileSelected).not.toHaveBeenCalled();

    const fixed = new File(
      ["Date,Payee,Description,Amount\n"],
      "qa-statement.csv",
      {
        type: "text/csv",
      },
    );
    const accepted = choose(container, fixed);
    await waitFor(() => expect(onFileSelected).toHaveBeenCalledWith(fixed));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(accepted()).toBe("");
  });
});
