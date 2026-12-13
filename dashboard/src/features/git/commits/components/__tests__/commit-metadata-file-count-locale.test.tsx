import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createLocalization } from "@/i18n/init";
import { LocalizationProvider } from "@/i18n/provider";
import { CommitMetadata } from "../commit-metadata";

vi.unmock("react-i18next");
vi.unmock("@/common/hooks/use-translations");
vi.unmock("@/common/hooks/use-date-locale");

afterEach(cleanup);

describe("CommitMetadata file count", () => {
  // The line used to join a raw number to `commits.file` or `commits.files`
  // on an English one/other test: "31 файлов", Latin "31 فایل‌ها".
  it.each([
    ["ru", 31, "31 файл"],
    ["ru", 2, "2 файла"],
    ["ru", 5, "5 файлов"],
    ["uk", 31, "31 файл"],
    ["sk", 31, "31 súborov"],
    ["fa", 31, "۳۱ فایل"],
    ["en", 1, "1 file"],
    ["en", 31, "31 files"],
  ])("reads %s %i files as %s", async (language, fileCount, text) => {
    const localization = createLocalization();
    await localization.changeLanguage(language);
    render(
      <LocalizationProvider localization={localization}>
        <CommitMetadata
          sha="1234567890abcdef"
          message="Synthetic commit"
          author={{
            name: "Ada",
            email: "ada@example.com",
            date: "2026-07-27T12:00:00.000Z",
          }}
          fileCount={fileCount}
          stats={{ additions: 6068, deletions: 806, total: 6874 }}
        />
      </LocalizationProvider>,
    );
    expect(screen.getByText(text)).toBeInTheDocument();
  });

  // w23-routine/391: Persian's zero `۰` is a dot at mid height, so the middle
  // dot before "۳۱ فایل" read as one more zero.
  it("marks the parts off with the Persian comma in Persian", async () => {
    const localization = createLocalization();
    await localization.changeLanguage("fa");
    render(
      <LocalizationProvider localization={localization}>
        <CommitMetadata
          sha="1234567890abcdef"
          message="Synthetic commit"
          author={{
            name: "Ada",
            email: "ada@example.com",
            date: "2026-07-27T12:00:00.000Z",
          }}
          fileCount={31}
          stats={{ additions: 6068, deletions: 806, total: 6874 }}
        />
      </LocalizationProvider>,
    );
    expect(screen.getAllByText("،")).toHaveLength(3);
    expect(screen.getByTestId("commit-metadata")).not.toHaveTextContent("·");
  });
});
