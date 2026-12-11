import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AccountName, AccountPath } from "../account-name";

describe("AccountName", () => {
  it("reads as the ledger's whole name, said once", () => {
    const { container } = render(
      <AccountName account="Expenses:Taxes:Y2017:US:Federal" />,
    );

    // Assistive technology hears one name, not a title and its path.
    const accessibleName = screen.getByText("Expenses:Taxes:Y2017:US:Federal");
    expect(accessibleName).toHaveClass("sr-only", "select-none");
    const shown = container.querySelector("[aria-hidden='true']");
    expect(shown?.textContent).toBe("Expenses:Taxes:Y2017:US:Federal");
    expect(shown).not.toHaveClass("select-none");
    // The last segment stands out and never shrinks; the path gives way.
    expect(screen.getByText("Federal")).toHaveClass("font-medium");
    expect(screen.getByText("Expenses:Taxes:Y2017:US")).toHaveClass(
      "truncate",
      "text-muted-foreground",
    );
    expect(screen.getByText("Federal").parentElement).toHaveClass("shrink-0");
  });

  it("gives the path no break, so it ellipsizes on one line", () => {
    // Chromium breaks at <wbr> even under `white-space: nowrap`, which put
    // the parent segment on a second line below the leaf (w5/1215).
    const { container } = render(
      <AccountName account="Assets:US:ETrade:Cash" />,
    );

    expect(container.querySelector("wbr")).toBeNull();
    expect(screen.getByText("Assets:US:ETrade")).toHaveClass("truncate");
  });

  it("shows a root-only name without a separator", () => {
    const { container } = render(<AccountName account="Equity" />);

    expect(container.querySelector("[aria-hidden='true']")?.textContent).toBe(
      "Equity",
    );
  });

  it.each(["rtl", "ltr"] as const)(
    "keeps the path root first in %s with Persian segments",
    (direction) => {
      const account = "Expenses:Qa:خوراک:سفر:رستوران";
      const { container } = render(
        <div dir={direction}>
          <AccountName account={account} />
        </div>,
      );
      const visible = container.querySelector('[aria-hidden="true"]')!;
      expect(visible).toHaveAttribute("dir", "ltr");
      expect(visible).toHaveClass("[unicode-bidi:isolate]");
      expect(visible.textContent).toBe(account);
      expect(
        Array.from(
          visible.querySelectorAll('[dir="auto"]'),
          (segment) => segment.textContent,
        ),
      ).toEqual(account.split(":"));
      expect(screen.getByText(account)).toHaveClass("sr-only");
      expect(
        screen.getByText(account).closest('[data-slot="account-name"]'),
      ).toHaveAttribute("translate", "no");
    },
  );
});

describe("AccountPath", () => {
  it("may wrap after each colon by default", () => {
    const { container } = render(<AccountPath account="Assets:US:ETrade" />);

    const path = container.firstElementChild!;
    expect(path).toHaveAttribute("translate", "no");
    expect(path.textContent).toBe("Assets:US:ETrade");
    expect(path.querySelectorAll("wbr")).toHaveLength(2);
    expect(
      Array.from(path.querySelectorAll("wbr"), (wbr) =>
        wbr.previousSibling?.textContent?.endsWith(":"),
      ),
    ).toEqual([true, true]);
  });

  it("keeps one run of text with wrap off", () => {
    const { container } = render(
      <AccountPath account="Assets:US:ETrade" wrap={false} />,
    );

    expect(container.firstElementChild!.textContent).toBe("Assets:US:ETrade");
    expect(container.querySelector("wbr")).toBeNull();
  });
});
