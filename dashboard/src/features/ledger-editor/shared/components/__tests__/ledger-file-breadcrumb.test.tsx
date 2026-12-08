import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { renderLedgerNavigation } from "@/test/render-ledger-navigation";
import { chevronDirections } from "@/test/tailwind";
import LedgerFileBreadcrumb from "../ledger-file-breadcrumb";

const rootPath = "/ledger/alice/books/files/tree/main";
const filters = "?account=Assets&filter=sample&time=2026";

describe("LedgerFileBreadcrumb", () => {
  it.each([undefined, ""])("links to Files for root path %s", async (path) => {
    const { container } = await renderLedgerNavigation(
      <LedgerFileBreadcrumb type="dir" path={path} className="breadcrumb" />,
      "files",
    );
    expect(screen.getByRole("link", { name: "Files" })).toHaveAttribute(
      "href",
      rootPath,
    );
    expect(container.firstChild).toHaveClass("breadcrumb");
    expect(container.querySelector(".lucide-folder-open")).toBeInTheDocument();
  });

  it.each(["accounts/2024/january", "/accounts/2024/january/"])(
    "links to each cumulative folder in %s",
    async (path) => {
      const { container, router } = await renderLedgerNavigation(
        <LedgerFileBreadcrumb type="dir" path={path} />,
        "files",
        filters,
      );
      const expected = [
        ["Files", ""],
        ["accounts", "/accounts"],
        ["2024", "/accounts/2024"],
        ["january", "/accounts/2024/january"],
      ];
      for (const [name, destination] of expected) {
        expect(screen.getByRole("link", { name, exact: true })).toHaveAttribute(
          "href",
          rootPath + destination + filters,
        );
      }
      expect(container.querySelectorAll(".lucide-chevron-right")).toHaveLength(
        3,
      );
      const user = userEvent.setup();
      screen.getByRole("link", { name: "2024" }).focus();
      await user.keyboard("{Enter}");
      await waitFor(() =>
        expect(router.state.location.href).toBe(
          rootPath + "/accounts/2024" + filters,
        ),
      );
    },
  );

  it("links to a file's parent folder and leaves the current filename as text", async () => {
    const { router } = await renderLedgerNavigation(
      <LedgerFileBreadcrumb
        type="file"
        path="FY 2024/receipt.pdf"
        name="Receipt"
      />,
      "files",
      filters,
    );
    const folder = screen.getByRole("link", { name: "FY 2024" });
    expect(folder).toHaveAttribute("href", rootPath + "/FY%202024" + filters);
    expect(
      screen.queryByRole("link", { name: "Receipt" }),
    ).not.toBeInTheDocument();
    expect(screen.getByText("Receipt")).toHaveClass("font-semibold");

    await userEvent.click(folder);
    await waitFor(() =>
      expect(router.state.location.href).toBe(
        rootPath + "/FY%202024" + filters,
      ),
    );
  });

  it("separates folders and the filename with arrows that follow the page direction", async () => {
    const { container } = await renderLedgerNavigation(
      <LedgerFileBreadcrumb type="file" path="accounts/2026/main.bean" />,
      "files",
    );
    const arrows = container.querySelectorAll(".lucide-chevron-right");
    expect(arrows).toHaveLength(3);
    for (const arrow of arrows) {
      expect(await chevronDirections(arrow)).toEqual({
        ltr: "right",
        rtl: "left",
      });
    }
  });

  // jsdom does no layout, so these pin the classes that keep a folder's name
  // whole on a phone (w5/1282), where "Files" once read "File / s".
  it("never breaks a folder name inside a word, and a narrow pane titles the file by its name alone", async () => {
    await renderLedgerNavigation(
      <LedgerFileBreadcrumb
        type="file"
        path="transactions/capital-improvements.bean"
      />,
      "files",
    );
    const files = screen.getByRole("link", { name: "Files" });
    const folder = screen.getByRole("link", { name: "transactions" });
    expect(files).toHaveClass("whitespace-nowrap");
    expect(folder).toHaveClass("whitespace-nowrap");
    // Below the pane's 2xl width the folders leave the row (the header
    // names them above it), so they never squeeze against the name.
    expect(files.parentElement).toHaveClass("hidden", "@2xl/pane:flex");
    expect(files.parentElement).toContainElement(folder);
    // A name wider than the row ends in an ellipsis instead of overflowing.
    expect(screen.getByText("capital-improvements.bean")).toHaveClass(
      "min-w-0",
      "truncate",
    );
  });

  it("wraps a folder's breadcrumb between whole names", async () => {
    await renderLedgerNavigation(
      <LedgerFileBreadcrumb type="dir" path="transactions/2026" />,
      "files",
    );
    const links = screen.getAllByRole("link");
    expect(links.map((link) => link.textContent)).toEqual([
      "Files",
      "transactions",
      "2026",
    ]);
    for (const link of links) expect(link).toHaveClass("whitespace-nowrap");
    expect(links[0].parentElement).toHaveClass("flex-wrap");
  });

  it.each([
    ["main.bean", "main.bean"],
    ["", undefined],
  ])("renders a root file breadcrumb for %s", async (path, filename) => {
    await renderLedgerNavigation(
      <LedgerFileBreadcrumb type="file" path={path} />,
      "files",
    );
    expect(screen.getAllByRole("link")).toHaveLength(1);
    if (filename) expect(screen.getByText(filename)).toBeVisible();
  });
});
