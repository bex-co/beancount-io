import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { UploadStep } from "../index";

/**
 * What Smart Import tells the reader before any AI is spent: why the free
 * CSV reading refused a file (w5/1446), which images the AI reads
 * (w5/1480), and that a file the server refused is not worth retrying. Real
 * bytes go through the real reader and parser; only the server's AI parser
 * is stubbed, so a test that never sees it called proves nothing was
 * uploaded.
 */
const parseLLMFile = vi.fn();

vi.mock("../../../../hooks/use-llm-parser", () => ({
  useLLMParser: () => ({ parseFile: parseLLMFile }),
}));
vi.mock("@/common/hooks/use-translations", () => ({
  useTranslations: () => ({
    t: (key: string, params?: Record<string, unknown>) =>
      params ? `${key}(${Object.values(params).join(",")})` : key,
    i18n: { language: "en" },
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
vi.mock("@/common/hooks/use-hides-billing", () => ({
  useHidesBilling: () => false,
}));

function choose(container: HTMLElement, file: File) {
  const input = container.querySelector<HTMLInputElement>("input[type=file]");
  if (!input) throw new Error("file input missing");
  fireEvent.change(input, { target: { files: [file] } });
}

const csv = (lines: string[]) =>
  new File([lines.join("\n")], "qa-export.csv", { type: "text/csv" });

beforeEach(() => {
  parseLLMFile.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("the AI offer says why the free reading refused the CSV (w5/1446)", () => {
  it.each([
    [
      "an extra Currency column",
      [
        "Date,Payee,Description,Amount,Currency",
        "2026-08-02,qa,Lunch,-12.50,EUR",
      ],
      "importer.aiOffer.reason.currencyColumn(Currency)",
    ],
    [
      "a DEBIT/CREDIT Type column",
      ["Date;Payee;Description;Amount;Type", "2026-08-02;qa;Lunch;12,50;DEBIT"],
      "importer.aiOffer.reason.directionColumn(Type)",
    ],
    [
      "an S/H column under a blank header",
      ["Date;Payee;Description;Amount; ", "2026-08-02;qa;Lunch;12,50;S"],
      "importer.aiOffer.reason.unnamedDirectionColumn(5)",
    ],
    [
      "a Withdrawals column",
      [
        "Date,Payee,Description,Amount,Withdrawals",
        "2026-08-02,qa,Lunch,-12.50,12.50",
      ],
      "importer.aiOffer.reason.amountColumn(Withdrawals)",
    ],
    [
      "an unterminated quote",
      ["Date,Payee,Description,Amount", '2026-08-02,qa,"Lunch,-12.50'],
      "importer.aiOffer.reason.malformed(2)",
    ],
    [
      "a header missing a column",
      ["Date,Payee,Amount", "2026-08-02,qa,-12.50"],
      "importer.aiOffer.reason.columns",
    ],
    [
      "the line of a header missing a column under a preamble (w5/1530)",
      [
        "Account: Checking ****1234",
        "Date,Payee,Amount",
        "2026-08-02,qa,-12.50",
      ],
      "importer.aiOffer.reason.columnsOnLine(2)",
    ],
    [
      "a header in words it does not know, cell by cell (w5/1561)",
      ["Data,Opis,Kwota,Saldo", "2026-08-01,Kawa,-4.50,995.50"],
      "importer.aiOffer.reason.unknownHeader(1,Data, Opis, Kwota, Saldo)",
    ],
  ])("names %s above the buttons", async (_, lines, reason) => {
    const { container } = render(<UploadStep onParseComplete={vi.fn()} />);

    choose(container, csv(lines));

    expect(await screen.findByText(reason)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "importer.aiOffer.parseWithAi" }),
    ).toBeInTheDocument();
    expect(parseLLMFile).not.toHaveBeenCalled();
  });

  it("previews a Balance column with no offer at all", async () => {
    const onParseComplete = vi.fn();
    const { container } = render(
      <UploadStep onParseComplete={onParseComplete} />,
    );

    choose(
      container,
      csv([
        "Date,Payee,Description,Amount,Balance",
        "2026-08-02,qa,Lunch,-12.50,987.50",
      ]),
    );

    await waitFor(() => expect(onParseComplete).toHaveBeenCalledTimes(1));
    expect(onParseComplete.mock.calls[0][0].validCount).toBe(1);
    expect(screen.queryByText("importer.aiOffer.title")).toBeNull();
  });

  it.each([
    [
      "an account line above Date,Description,Amount,Balance",
      [
        "Account: Checking ****1234",
        "",
        "Date,Description,Amount,Balance",
        "2026-08-01,Coffee,-4.50,995.50",
        "2026-08-02,Salary,1234.56,2230.06",
      ],
      ["-4.50", "1234.56"],
    ],
    [
      "Excel's sep=; line",
      ["sep=;", "Date;Payee;Description;Amount", "2026-08-01;qa;Lunch;-12,50"],
      ["-12,50"],
    ],
    [
      "the German hint's column names",
      [
        "Datum;Beschreibung;Betrag;Saldo",
        "01.08.2026;Bäckerei Brötchen;-4,50;995,50",
        "02.08.2026;Gehalt August;1.234,56;2.230,06",
      ],
      ["-4,50", "1.234,56"],
    ],
  ])(
    "previews %s for free with the bank's amounts (w5/1530, w5/1561)",
    async (_, lines, amounts) => {
      const onParseComplete = vi.fn();
      const { container } = render(
        <UploadStep onParseComplete={onParseComplete} />,
      );

      choose(container, csv(lines));

      await waitFor(() => expect(onParseComplete).toHaveBeenCalledTimes(1));
      const result = onParseComplete.mock.calls[0][0];
      expect(result.validCount).toBe(amounts.length);
      expect(result.errorCount).toBe(0);
      expect(
        result.rows.map((row: { amountInput: string }) => row.amountInput),
      ).toEqual(amounts);
      expect(screen.queryByText("importer.aiOffer.title")).toBeNull();
      expect(parseLLMFile).not.toHaveBeenCalled();
    },
  );

  it("forgets the reason when the reader goes back for another file", async () => {
    const { container } = render(<UploadStep onParseComplete={vi.fn()} />);
    choose(
      container,
      csv(["Date,Payee,Description,Amount,Currency", "2026-08-02,qa,L,-1,EUR"]),
    );
    fireEvent.click(
      await screen.findByRole("button", {
        name: "importer.error.uploadDifferentFile",
      }),
    );
    choose(container, csv(["Booking|Value", "x|y"]));

    expect(
      await screen.findByText("importer.aiOffer.title"),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/importer\.aiOffer\.reason/),
    ).not.toBeInTheDocument();
  });
});

describe("images the AI cannot read are refused in the page (w5/1480)", () => {
  it.each([
    ["qa-photo.heic", "image/heic", "HEIC"],
    ["qa-scan.tiff", "image/tiff", "TIFF"],
    ["qa-logo.svg", "image/svg+xml", "SVG"],
    // Windows hands a HEIC over with no type.
    ["qa-photo.heic", "", "HEIC"],
    ["qa-scan", "image/tiff", "TIFF"],
  ])(
    "refuses %s (%s), naming %s, with no upload",
    async (name, type, format) => {
      const { container } = render(<UploadStep onParseComplete={vi.fn()} />);

      choose(container, new File(["img"], name, { type }));

      expect(await screen.findByRole("alert")).toHaveTextContent(
        `importer.upload.unsupportedImageError(${format})`,
      );
      expect(parseLLMFile).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["qa.jpg", "image/jpeg"],
    ["qa.png", "image/png"],
    ["qa.gif", "image/gif"],
    ["qa.webp", "image/webp"],
  ])("still sends %s to AI parsing", async (name, type) => {
    parseLLMFile.mockResolvedValue({
      rows: [],
      validCount: 0,
      errorCount: 0,
      hasErrors: false,
    });
    const onParseComplete = vi.fn();
    const { container } = render(
      <UploadStep onParseComplete={onParseComplete} />,
    );

    choose(container, new File(["img"], name, { type }));

    await waitFor(() => expect(onParseComplete).toHaveBeenCalledTimes(1));
    expect(parseLLMFile).toHaveBeenCalledTimes(1);
    expect(parseLLMFile.mock.calls[0][1]).toBe("image");
  });

  it("offers only the readable images in the file picker", () => {
    const { container } = render(<UploadStep onParseComplete={vi.fn()} />);
    const accept = container
      .querySelector<HTMLInputElement>("input[type=file]")!
      .accept.split(",");

    expect(accept).not.toContain("image/*");
    expect(accept).toEqual(
      expect.arrayContaining([
        ".csv",
        ".pdf",
        ".ofx",
        ".jpg",
        ".png",
        ".gif",
        ".webp",
        "image/jpeg",
        "image/png",
        "image/gif",
        "image/webp",
      ]),
    );
  });
});

describe("a file the server refused is not a passing outage (w5/1480)", () => {
  const refusal = {
    errors: [
      {
        message:
          "objectKey must name a CSV, OFX, QIF or PDF export, or an image (JPEG, PNG, GIF, WEBP); it was uploaded as image/png",
        extensions: { code: "BAD_USER_INPUT" },
      },
    ],
  };

  it("says what to upload instead, not to try again", async () => {
    parseLLMFile.mockRejectedValue(refusal);
    const { container } = render(<UploadStep onParseComplete={vi.fn()} />);

    choose(
      container,
      new File(["%PDF"], "qa.pdf", { type: "application/pdf" }),
    );

    const message = await screen.findByRole("alert");
    expect(message).toHaveTextContent("importer.error.unreadableFile");
    expect(message).toHaveTextContent(
      "importer.error.unreadableFileDescription",
    );
    expect(screen.queryByText("importer.error.serverError")).toBeNull();
    expect(
      screen.getByRole("button", {
        name: "importer.error.uploadDifferentFile",
      }),
    ).toBeInTheDocument();
  });

  it("keeps the try-again message for a network failure", async () => {
    parseLLMFile.mockRejectedValue(new TypeError("Failed to fetch"));
    const { container } = render(<UploadStep onParseComplete={vi.fn()} />);

    choose(
      container,
      new File(["%PDF"], "qa.pdf", { type: "application/pdf" }),
    );

    expect(
      await screen.findByText("importer.error.serverError"),
    ).toBeInTheDocument();
    expect(screen.queryByText("importer.error.unreadableFile")).toBeNull();
  });
});
