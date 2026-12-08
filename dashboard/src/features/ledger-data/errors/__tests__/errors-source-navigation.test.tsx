import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import * as apolloClient from "@apollo/client/react";
import { renderLedgerNavigation } from "@/test/render-ledger-navigation";
import LedgerErrorsPage from "../index";

vi.mock("@apollo/client/react", () => ({
  useQuery: vi.fn(),
}));

vi.mock("@/common/hooks/use-ledger", () => ({
  useLedger: () => ({ ledgerName: "books" }),
}));

const errorRow = {
  __typename: "LedgerError",
  message: "Transaction does not balance",
  filename: "transactions/2024 #1.bean",
  lineno: 10,
};

const sourceHref =
  "/ledger/alice/books/files/blob/main/transactions/2024%20%231.bean?editMode=true&lineNumber=10&time=2024";

function renderErrors() {
  return renderLedgerNavigation(<LedgerErrorsPage />, "errors", "?time=2024");
}

function sourceLink() {
  return within(screen.getByRole("table")).getByRole("link", {
    name: errorRow.filename,
  });
}

describe("LedgerErrorsPage source navigation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(apolloClient.useQuery).mockReturnValue({
      data: { getLedgerErrors: [errorRow] },
      loading: false,
      error: undefined,
    } as any);
  });

  // w5/1238: a real link, so ⌘/Ctrl-click and middle-click open the file in a
  // new tab and leave Errors in place.
  it("links the source file at its line and leaves new-tab clicks to the browser", async () => {
    const { router } = await renderErrors();

    const link = sourceLink();
    expect(link).toHaveAttribute("href", sourceHref);
    expect(link).toHaveAttribute("dir", "auto");

    fireEvent.click(link, { metaKey: true });
    fireEvent.click(link, { ctrlKey: true });
    fireEvent.click(link, { button: 1 });
    expect(router.state.location.href).toBe(
      "/ledger/alice/books/errors?time=2024",
    );
  });

  it("opens the source location from the keyboard and a plain click", async () => {
    const user = userEvent.setup();
    const { router } = await renderErrors();

    // Activation used to live only on the <tr> onClick, which no keyboard user
    // could reach.
    sourceLink().focus();
    expect(sourceLink()).toHaveFocus();
    await user.keyboard("{Enter}");
    await waitFor(() => expect(router.state.location.href).toBe(sourceHref));

    await act(() => router.navigate({ to: "/ledger/alice/books/errors" }));
    await user.click(sourceLink());
    await waitFor(() => expect(router.state.location.href).toBe(sourceHref));
  });

  it("keeps the row as a plain table row", async () => {
    await renderErrors();

    const row = sourceLink().closest("tr");

    expect(row).not.toHaveAttribute("role");
    expect(row).not.toHaveAttribute("tabindex");
    expect(row?.className).not.toMatch(/cursor-pointer/);
  });

  it("keeps line labels together and lets source paths wrap", async () => {
    await renderErrors();

    const row = within(sourceLink().closest("tr")!);
    const line = row.getByText("Line 10", { exact: true });
    expect(line).toHaveClass("whitespace-nowrap");
    expect(line.closest("td")?.querySelector("svg")).toHaveClass("shrink-0");
    expect(sourceLink().closest("td")?.querySelector("svg")).toHaveClass(
      "shrink-0",
    );
    expect(sourceLink()).not.toHaveClass("truncate");
    expect(sourceLink().querySelector("wbr")).toBeInTheDocument();
  });

  it("does not offer a control when the error has no source file", async () => {
    vi.mocked(apolloClient.useQuery).mockReturnValue({
      data: {
        getLedgerErrors: [{ ...errorRow, filename: null, lineno: null }],
      },
      loading: false,
      error: undefined,
    } as any);

    await renderErrors();

    const table = screen.getByRole("table");
    expect(within(table).queryByRole("link")).not.toBeInTheDocument();
    expect(within(table).queryByRole("button")).not.toBeInTheDocument();
  });
});
