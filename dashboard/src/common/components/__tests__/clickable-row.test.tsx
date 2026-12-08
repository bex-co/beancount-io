import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createPortal } from "react-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getClickableRowProps } from "../clickable-row";

describe("getClickableRowProps", () => {
  afterEach(() => document.getSelection()?.removeAllRanges());

  it("is tabbable and activates with click, Enter, and Space", async () => {
    const user = userEvent.setup();
    const onActivate = vi.fn();

    render(
      <div {...getClickableRowProps<HTMLDivElement>(onActivate)}>Open row</div>,
    );

    const row = screen.getByRole("link", { name: "Open row" });
    expect(row).toHaveAttribute("tabindex", "0");
    expect(row).toHaveClass("focus-visible:ring-2", "focus-visible:ring-ring");

    await user.tab();
    expect(row).toHaveFocus();

    await user.keyboard("{Enter}");
    await user.keyboard(" ");
    await user.click(row);

    expect(onActivate).toHaveBeenCalledTimes(3);
  });

  it("does not activate for events from nested interactive controls", async () => {
    const user = userEvent.setup();
    const onActivate = vi.fn();
    const onNestedClick = vi.fn();

    render(
      <div {...getClickableRowProps<HTMLDivElement>(onActivate)}>
        <button type="button" onClick={onNestedClick}>
          Row action
        </button>
      </div>,
    );

    const nestedButton = screen.getByRole("button", { name: "Row action" });
    await user.click(nestedButton);
    nestedButton.focus();
    await user.keyboard("{Enter}");

    expect(onNestedClick).toHaveBeenCalledTimes(2);
    expect(onActivate).not.toHaveBeenCalled();
  });

  it("activates a plain cell inside a focusable panel", async () => {
    const onActivate = vi.fn();
    render(
      <div role="tabpanel" tabIndex={0}>
        <table>
          <tbody>
            <tr
              {...getClickableRowProps<HTMLTableRowElement>(onActivate, {
                preserveTableSemantics: true,
              })}
            >
              <td>Price</td>
            </tr>
          </tbody>
        </table>
      </div>,
    );

    await userEvent.click(screen.getByRole("cell", { name: "Price" }));
    expect(onActivate).toHaveBeenCalledOnce();
  });

  it("ignores clicks on non-interactive portal content rendered by the row", async () => {
    const onActivate = vi.fn();
    render(
      <div {...getClickableRowProps<HTMLDivElement>(onActivate)}>
        {createPortal(<p>Portal content</p>, document.body)}
      </div>,
    );

    await userEvent.click(screen.getByText("Portal content"));
    expect(onActivate).not.toHaveBeenCalled();
  });

  it.each([
    { selection: "Amount", collapsed: false, calls: 0 },
    { selection: "Amount", collapsed: true, calls: 1 },
    { selection: "Other row", collapsed: false, calls: 1 },
  ])(
    "activates $calls times with selection $selection and collapsed=$collapsed",
    ({ selection, collapsed, calls }) => {
      const onActivate = vi.fn();
      render(
        <table>
          <tbody>
            <tr
              {...getClickableRowProps<HTMLTableRowElement>(onActivate, {
                preserveTableSemantics: true,
              })}
            >
              <td>Amount</td>
            </tr>
            <tr>
              <td>Other row</td>
            </tr>
          </tbody>
        </table>,
      );
      const range = document.createRange();
      range.selectNodeContents(screen.getByRole("cell", { name: selection }));
      if (collapsed) range.collapse();
      document.getSelection()!.addRange(range);

      fireEvent.click(screen.getByRole("cell", { name: "Amount" }));
      expect(onActivate).toHaveBeenCalledTimes(calls);
    },
  );

  it("supports pointer-only table rows without overwriting native semantics", async () => {
    const user = userEvent.setup();
    const onActivate = vi.fn();

    render(
      <table>
        <tbody>
          <tr
            {...getClickableRowProps<HTMLTableRowElement>(onActivate, {
              preserveTableSemantics: true,
            })}
          >
            <td>
              <button type="button">Account</button>
            </td>
          </tr>
        </tbody>
      </table>,
    );

    const row = screen.getByRole("button", { name: "Account" }).closest("tr");
    expect(row).not.toHaveAttribute("role");
    expect(row).not.toHaveAttribute("tabindex");
    for (const gesture of [
      { metaKey: true },
      { ctrlKey: true },
      { shiftKey: true },
      { altKey: true },
      { button: 1 },
    ]) {
      fireEvent.click(row!, gesture);
    }
    expect(onActivate).not.toHaveBeenCalled();
    await user.click(row as HTMLElement);
    expect(onActivate).toHaveBeenCalledTimes(1);
  });
});
