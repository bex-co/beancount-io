import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CombinedGraphQLErrors } from "@apollo/client/errors";
import { UploadStep } from "../index";

/**
 * An empty CSV was offered to AI parsing, which spends tokens on a file with
 * nothing in it, and a spreadsheet or an oversized file was refused through a
 * blocking browser alert outside the page (w2/128). Real bytes run through the
 * real reader and parser; only the server's AI parser is stubbed.
 */
const parseLLMFile = vi.fn();

vi.mock("../../../../hooks/use-llm-parser", () => ({
  useLLMParser: () => ({ parseFile: parseLLMFile }),
}));
vi.mock("@/common/hooks/use-translations", () => ({
  useTranslations: () => ({
    t: (key: string, params?: Record<string, unknown>) =>
      params ? `${key} ${JSON.stringify(params)}` : key,
  }),
}));
vi.mock("@/common/analytics", () => ({ track: vi.fn() }));
vi.mock("@tanstack/react-router", async () => {
  const { routerMock } = await import("@/test/mocks/router");
  return routerMock;
});
vi.mock("@/common/hooks/use-user-limits", () => ({
  useUserLimits: () => ({ tier: "FREE" }),
}));

function upload(container: HTMLElement, file: File) {
  const input = container.querySelector<HTMLInputElement>("input[type=file]");
  if (!input) throw new Error("file input missing");
  fireEvent.change(input, { target: { files: [file] } });
}

function drop(file: File) {
  fireEvent.drop(screen.getByText("importer.upload.dragAndDrop"), {
    dataTransfer: { files: [file] },
  });
}

const csv = (bytes: BlobPart) =>
  new File([bytes], "qa-20261110-export.csv", { type: "text/csv" });

describe("UploadStep refusals", () => {
  let alert: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    parseLLMFile.mockReset();
    vi.spyOn(console, "error").mockImplementation(() => {});
    alert = vi.spyOn(window, "alert").mockImplementation(() => {});
  });

  afterEach(() => vi.restoreAllMocks());

  it.each([
    ["a 0-byte file", ""],
    ["blank lines", "\r\n  \n\t\n"],
    ["a UTF-8 BOM and a newline", new Uint8Array([0xef, 0xbb, 0xbf, 0x0a])],
  ])(
    "says %s is empty, with no AI offer and a new-file path",
    async (_, bytes) => {
      const onParseComplete = vi.fn();
      const { container } = render(
        <UploadStep onParseComplete={onParseComplete} />,
      );

      upload(container, csv(bytes));

      const message = await screen.findByRole("alert");
      expect(message).toHaveTextContent("importer.error.emptyFile");
      expect(message).toHaveTextContent("importer.error.emptyFileDescription");
      expect(screen.queryByText("importer.aiOffer.parseWithAi")).toBeNull();
      expect(parseLLMFile).not.toHaveBeenCalled();
      expect(onParseComplete).not.toHaveBeenCalled();

      fireEvent.click(
        screen.getByRole("button", {
          name: "importer.error.uploadDifferentFile",
        }),
      );
      expect(screen.getByText("importer.upload.dragAndDrop")).toBeVisible();
    },
  );

  it("still reports a header-only CSV as parsed with no transactions", async () => {
    const onParseComplete = vi.fn();
    const { container } = render(
      <UploadStep onParseComplete={onParseComplete} />,
    );

    upload(container, csv("Date,Payee,Description,Amount\n"));

    await waitFor(() => expect(onParseComplete).toHaveBeenCalledTimes(1));
    expect(onParseComplete.mock.calls[0][0].validCount).toBe(0);
    expect(screen.queryByText("importer.error.emptyFile")).toBeNull();
  });

  it.each([
    ["statement.ofx", "application/x-ofx"],
    ["statement.qfx", "application/x-ofx"],
    ["statement.pdf", "application/pdf"],
    ["statement.png", "image/png"],
  ])("refuses an empty %s on the upload step", async (name, type) => {
    const onParseComplete = vi.fn();
    const { container } = render(
      <UploadStep onParseComplete={onParseComplete} />,
    );

    upload(container, new File([], name, { type }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "importer.error.emptyFile",
    );
    expect(parseLLMFile).not.toHaveBeenCalled();
    expect(onParseComplete).not.toHaveBeenCalled();
  });

  it.each(["statement.xlsx", "statement.xls", "budget.numbers"])(
    "refuses %s in the page, naming how to save it as CSV",
    async (name) => {
      const onParseComplete = vi.fn();
      render(<UploadStep onParseComplete={onParseComplete} />);

      drop(new File(["PK"], name));

      const message = await screen.findByRole("alert");
      expect(message).toHaveTextContent(
        `importer.upload.spreadsheetFormatError {"extension":".${name.split(".").pop()}"}`,
      );
      expect(alert).not.toHaveBeenCalled();
      expect(parseLLMFile).not.toHaveBeenCalled();
      expect(onParseComplete).not.toHaveBeenCalled();
    },
  );

  it("refuses another unsupported type in the page", async () => {
    render(<UploadStep onParseComplete={vi.fn()} />);

    drop(new File(["notes"], "notes.txt", { type: "text/plain" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "importer.upload.unsupportedFormatError",
    );
    expect(alert).not.toHaveBeenCalled();
  });

  describe("a statement the AI could not read", () => {
    async function parseFailure(extensions: Record<string, unknown>) {
      parseLLMFile.mockRejectedValue(
        new CombinedGraphQLErrors({
          errors: [{ message: "raw server message", extensions }],
        }),
      );
      const { container } = render(<UploadStep onParseComplete={vi.fn()} />);
      upload(
        container,
        new File(["%PDF-1.7"], "year.pdf", { type: "application/pdf" }),
      );
      await screen.findByText("importer.error.uploadDifferentFile");
      return container;
    }

    it("is to be split when it has too many rows, and says what the try used", async () => {
      const view = await parseFailure({
        code: "BAD_USER_INPUT",
        reasonCode: "STATEMENT_TOO_LONG",
        aiAllowanceUsed: true,
      });

      expect(screen.getByRole("alert")).toHaveTextContent(
        "importer.error.tooManyRows" +
          "importer.error.tooManyRowsForAi common.errors.aiTokensUsed",
      );
      expect(view).not.toHaveTextContent("importer.error.serverError");
      expect(view).not.toHaveTextContent("importer.error.unreadableFile");
    });

    it("says what the try used when the answer could not be read", async () => {
      expect(
        await parseFailure({
          code: "SERVICE_UNAVAILABLE",
          aiAllowanceUsed: true,
        }),
      ).toHaveTextContent(
        "importer.error.serverError common.errors.aiTokensUsed",
      );
    });

    it.each([
      ["SERVICE_UNAVAILABLE", "importer.error.serverError"],
      ["BAD_USER_INPUT", "importer.error.unreadableFileDescription"],
    ])("keeps the message of an uncharged %s", async (code, message) => {
      const view = await parseFailure({ code });
      expect(view).toHaveTextContent(message);
      expect(view).not.toHaveTextContent("common.errors.aiTokensUsed");
    });
  });

  it("refuses an 11 MB file in the page, and clears once a file is accepted", async () => {
    const onParseComplete = vi.fn();
    const { container } = render(
      <UploadStep onParseComplete={onParseComplete} />,
    );

    upload(
      container,
      new File([new Uint8Array(11 * 1024 * 1024)], "qa-20261110-large.pdf", {
        type: "application/pdf",
      }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "importer.upload.fileSizeError",
    );
    expect(alert).not.toHaveBeenCalled();
    expect(parseLLMFile).not.toHaveBeenCalled();

    upload(
      container,
      csv("Date,Payee,Description,Amount\n2026-11-10,qa,qa,-1.00\n"),
    );
    await waitFor(() => expect(onParseComplete).toHaveBeenCalledTimes(1));
  });
});
