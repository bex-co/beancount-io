import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { BudgetFilterPills, BudgetFilterSelect } from "../budget-filter-pills";

/**
 * The selected pill's fill, ring and shadow disappear in forced colors, so
 * All and Monthly painted alike (w4/m43). Each pill carries `forced-selected`
 * behind its own pressed state; the paint was measured in a real browser.
 */
function Harness() {
  const [value, setValue] = useState("all");
  return (
    <BudgetFilterPills
      label="Interval"
      options={[
        { value: "all", label: "All" },
        { value: "monthly", label: "Monthly" },
      ]}
      value={value}
      onChange={setValue}
    />
  );
}

const pressed = () =>
  screen.getAllByRole("button").filter((pill) => {
    expect(pill).toHaveClass("aria-pressed:forced-selected");
    return pill.getAttribute("aria-pressed") === "true";
  });

describe("Budget filter pills under forced colors", () => {
  it("gates the highlight on the pressed pill, which follows the selection", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    expect(pressed().map((pill) => pill.textContent)).toEqual(["All"]);

    await user.click(screen.getByRole("button", { name: "Monthly" }));
    expect(pressed().map((pill) => pill.textContent)).toEqual(["Monthly"]);
  });
});

describe("Budget filter on narrow screens", () => {
  it("allows a long translated value to wrap and leaves the date range below it", () => {
    render(
      <BudgetFilterSelect
        label="Časové obdobie"
        options={[{ value: "last12", label: "Posledných 12 mesiacov" }]}
        value="last12"
        onChange={vi.fn()}
        detail="2025-12-01 – 2026-11-30"
      />,
    );
    const trigger = screen.getByRole("combobox", { name: "Časové obdobie" });
    expect(trigger).toHaveTextContent("Posledných 12 mesiacov");
    expect(trigger).toHaveClass(
      "data-[size=default]:h-auto",
      "whitespace-normal",
      "text-start",
      "pointer-coarse:min-h-11",
    );
    expect(trigger).not.toHaveClass("data-[size=default]:h-9");
    expect(trigger).not.toHaveClass("whitespace-nowrap");
    expect(trigger.nextElementSibling).toHaveTextContent(
      "2025-12-01 – 2026-11-30",
    );
  });
});
