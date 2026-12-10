import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { VisuallyHidden } from "../visually-hidden";

describe("VisuallyHidden", () => {
  it("should render with data-slot='visually-hidden'", () => {
    const { container } = render(<VisuallyHidden>hidden text</VisuallyHidden>);

    const el = container.firstChild as HTMLElement;
    expect(el).toHaveAttribute("data-slot", "visually-hidden");
  });

  it("should hide its children with the sr-only base class", () => {
    render(<VisuallyHidden>hidden text</VisuallyHidden>);

    expect(screen.getByText("hidden text")).toHaveClass("sr-only");
  });

  it("should accept and apply additional className", () => {
    render(<VisuallyHidden className="extra">hidden text</VisuallyHidden>);

    const el = screen.getByText("hidden text");
    expect(el).toHaveClass("extra");
    // Base class should still be present
    expect(el).toHaveClass("sr-only");
  });

  it("should pass through other span props", () => {
    render(<VisuallyHidden id="hidden-id">hidden text</VisuallyHidden>);

    expect(screen.getByText("hidden text")).toHaveAttribute("id", "hidden-id");
  });
});
