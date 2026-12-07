import { cleanup, render, screen } from "@testing-library/react";
import { useQuery } from "@apollo/client/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createLocalization } from "@/i18n/init";
import { LocalizationProvider } from "@/i18n/provider";
import { DatasetTable } from "../holdings-table";

vi.unmock("@/common/hooks/use-translations");
vi.unmock("react-i18next");
vi.mock("@apollo/client/react", () => ({ useQuery: vi.fn() }));
vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => vi.fn(),
  Link: ({ children }: Pick<React.ComponentProps<"a">, "children">) => (
    <a href="#account">{children}</a>
  ),
}));

afterEach(cleanup);

async function renderRows(language: string, count: number) {
  vi.mocked(useQuery).mockReturnValue({
    data: {
      queryShell: {
        resultType: "table",
        table: {
          types: [{ name: "account" }],
          rows: Array.from({ length: count }, (_, i) => [`Assets:Bank${i}`]),
        },
        text: null,
      },
    },
    loading: false,
    error: undefined,
  } as unknown as ReturnType<typeof useQuery>);
  const localization = createLocalization();
  await localization.changeLanguage(language);
  render(
    <LocalizationProvider localization={localization}>
      <DatasetTable
        query="SELECT account"
        ledgerId="alice/books"
        ariaLabel="Holdings"
      />
    </LocalizationProvider>,
  );
}

describe("Holdings result count", () => {
  // The badge used to join the number to `page.holdings.row` or
  // `common.rows` on an English one/other test: "115 Строки".
  it.each([
    ["ru", 1, "1 строка"],
    ["ru", 2, "2 строки"],
    ["ru", 11, "11 строк"],
    ["ru", 115, "115 строк"],
    ["uk", 115, "115 рядків"],
    ["sk", 115, "115 riadkov"],
    ["fa", 115, "۱۱۵ ردیف"],
    ["fa", 2, "۲ ردیف"],
    ["en", 1, "1 row"],
    ["en", 2, "2 rows"],
  ])("reads %s %i rows as %s", async (language, count, text) => {
    await renderRows(language, count);
    expect(screen.getByText(text)).toBeInTheDocument();
  });
});
