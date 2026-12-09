import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { renderLedgerNavigation } from "@/test/render-ledger-navigation";
import { DocumentRow } from "../index";

describe("DocumentRow", () => {
  it("shows each metadata key and its full value on a separate line", async () => {
    await renderLedgerNavigation(
      <table>
        <tbody>
          <DocumentRow
            ledgerOwner="alice"
            ledgerName="books"
            document={{
              __typename: "Document",
              filename: "receipts/coffee.pdf",
              account: "Expenses:Food",
              date: "2026-05-06",
              tags: [],
              links: [],
              meta: {
                "statement-date": "2026-05-06",
                total: "12.50 USD",
                reviewed: true,
                pages: 0,
                "bank-account": "Assets:Qa20261118:Cash",
              },
            }}
            onActivate={vi.fn()}
          />
        </tbody>
      </table>,
    );

    const metadata = screen.getAllByRole("cell").at(-1)!;
    expect(
      within(metadata)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual([
      "statement-date: 2026-05-06",
      "total: 12.50 USD",
      "reviewed: true",
      "pages: 0",
      "bank-account: Assets:Qa20261118:Cash",
    ]);
  });

  it("keeps native row structure and activates from the filename control", async () => {
    const user = userEvent.setup();
    const onActivate = vi.fn();

    const { router } = await renderLedgerNavigation(
      <table>
        <tbody>
          <DocumentRow
            ledgerOwner="alice"
            ledgerName="books"
            document={{
              __typename: "Document",
              filename: "receipts/coffee.pdf",
              account: "Expenses:Food",
              date: "2024-01-01",
              tags: ["receipt"],
              links: [],
              meta: null,
            }}
            onActivate={onActivate}
          />
        </tbody>
      </table>,
      "documents",
      "?time=2026",
    );

    const filename = screen.getByRole("link", {
      name: /receipts\/coffee\.pdf/,
    });
    const documentRow = filename.closest("tr");
    expect(documentRow).not.toHaveAttribute("role");
    expect(documentRow).not.toHaveAttribute("tabindex");
    expect(documentRow?.querySelectorAll("td").length).toBeGreaterThan(0);

    expect(filename).toHaveAttribute(
      "href",
      "/ledger/alice/books/files/blob/main/receipts/coffee.pdf?time=2026",
    );
    fireEvent.click(documentRow!, { ctrlKey: true });
    fireEvent.click(filename, { metaKey: true });
    expect(onActivate).not.toHaveBeenCalled();
    expect(router.state.location.pathname).toBe(
      "/ledger/alice/books/documents",
    );
    await user.click(documentRow!);

    await user.tab();
    expect(filename).toHaveFocus();
    await user.keyboard("{Enter}");
    await waitFor(() =>
      expect(router.state.location.href).toBe(
        "/ledger/alice/books/files/blob/main/receipts/coffee.pdf?time=2026",
      ),
    );
    expect(onActivate).toHaveBeenCalledTimes(1);
  });

  it("links each tag and link to the Journal filtered by it, not to the file", async () => {
    const user = userEvent.setup();
    const onActivate = vi.fn();

    const { router } = await renderLedgerNavigation(
      <table>
        <tbody>
          <DocumentRow
            ledgerOwner="alice"
            ledgerName="books"
            document={{
              __typename: "Document",
              filename: "receipts/coffee.pdf",
              account: "Expenses:Food",
              date: "2024-01-01",
              tags: ["receipt"],
              links: ["invoice-7"],
              meta: null,
            }}
            onActivate={onActivate}
          />
        </tbody>
      </table>,
      "documents",
      // A filter left over from another page gives way to the mark; the
      // shared time filter stays.
      '?time=2026&filter=payee:"Cafe"',
    );

    const journalSearch = (control: HTMLElement) => {
      const url = new URL(
        control.getAttribute("href")!,
        "https://example.test",
      );
      expect(url.pathname).toBe("/ledger/alice/books/journal");
      return Object.fromEntries(url.searchParams);
    };
    const tag = screen.getByRole("link", {
      name: "Filter Journal by #receipt",
    });
    const link = screen.getByRole("link", {
      name: "Filter Journal by ^invoice-7",
    });
    expect(tag).toHaveTextContent("#receipt");
    expect(link).toHaveTextContent("^invoice-7");
    expect(journalSearch(tag)).toEqual({
      time: "2026",
      filter: "#receipt",
      showMarkedEntries: "true",
    });
    expect(journalSearch(link)).toEqual({
      time: "2026",
      filter: "^invoice-7",
      showMarkedEntries: "true",
    });

    // A new-tab click stays a new-tab click and opens nothing in place.
    fireEvent.click(tag, { metaKey: true });
    expect(onActivate).not.toHaveBeenCalled();

    await user.click(tag);
    await waitFor(() =>
      expect(router.state.location.pathname).toBe(
        "/ledger/alice/books/journal",
      ),
    );
    expect(router.state.location.search).toEqual({
      time: 2026,
      filter: "#receipt",
      showMarkedEntries: true,
    });
    expect(onActivate).not.toHaveBeenCalled();
  });

  it("reaches a link mark from the keyboard and opens the Journal with Enter", async () => {
    const user = userEvent.setup();
    const onActivate = vi.fn();

    const { router } = await renderLedgerNavigation(
      <table>
        <tbody>
          <DocumentRow
            ledgerOwner="alice"
            ledgerName="books"
            document={{
              __typename: "Document",
              filename: "receipts/coffee.pdf",
              account: "Expenses:Food",
              date: "2024-01-01",
              tags: ["receipt"],
              links: ["invoice-7"],
              meta: null,
            }}
            onActivate={onActivate}
          />
        </tbody>
      </table>,
      "documents",
    );

    await user.tab(); // filename
    await user.tab(); // #receipt
    await user.tab(); // ^invoice-7
    expect(
      screen.getByRole("link", { name: "Filter Journal by ^invoice-7" }),
    ).toHaveFocus();
    await user.keyboard("{Enter}");
    await waitFor(() =>
      expect(router.state.location.search).toEqual({
        filter: "^invoice-7",
        showMarkedEntries: true,
      }),
    );
    expect(router.state.location.pathname).toBe("/ledger/alice/books/journal");
    expect(onActivate).not.toHaveBeenCalled();
  });
});
