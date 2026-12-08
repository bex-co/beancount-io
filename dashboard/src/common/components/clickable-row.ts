import type { HTMLAttributes, KeyboardEvent, MouseEvent } from "react";
import { cn } from "@/common/lib/utils/utils";

const interactiveElementSelector = [
  "a[href]",
  "button",
  "input",
  "select",
  "textarea",
  "[contenteditable='true']",
  "[role='button']",
  "[role='link']",
  "[tabindex]:not([tabindex='-1'])",
].join(",");

const focusClassName =
  "cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";

type ClickableRowRole = "button" | "link";

interface ClickableRowOptions {
  className?: string;
  role?: ClickableRowRole;
  /**
   * Keep native TR/TD semantics for data tables. Pointer activation remains,
   * but the row is not exposed as a link/button (keyboard uses cell controls).
   */
  preserveTableSemantics?: boolean;
}

function isFromInteractiveChild(
  event: MouseEvent<HTMLElement> | KeyboardEvent<HTMLElement>,
): boolean {
  const target = event.target;
  const row = event.currentTarget;

  if (!(target instanceof Element) || target === row) {
    return false;
  }

  // React events from a row's portals bubble to the row outside its DOM tree.
  if (!row.contains(target)) return true;

  const control = target.closest(interactiveElementSelector);
  return control !== null && control !== row && row.contains(control);
}

function hasSelectedText(row: HTMLElement): boolean {
  const selection = row.ownerDocument.getSelection();
  if (!selection || selection.isCollapsed) return false;

  const range = selection.getRangeAt(0);
  return range.intersectsNode(row) && range.toString().trim() !== "";
}

export function getClickableRowProps<T extends HTMLElement>(
  onActivate: (event: MouseEvent<T> | KeyboardEvent<T>) => void,
  {
    className,
    role = "link",
    preserveTableSemantics = false,
  }: ClickableRowOptions = {},
): Pick<
  HTMLAttributes<T>,
  "className" | "onClick" | "onKeyDown" | "role" | "tabIndex"
> {
  const onClick: HTMLAttributes<T>["onClick"] = (event) => {
    if (
      event.button === 0 &&
      !event.altKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.shiftKey &&
      !event.defaultPrevented &&
      !isFromInteractiveChild(event) &&
      !hasSelectedText(event.currentTarget)
    ) {
      onActivate(event);
    }
  };

  if (preserveTableSemantics) {
    return {
      className: cn("cursor-pointer", className),
      onClick,
    };
  }

  return {
    className: cn(focusClassName, className),
    role,
    tabIndex: 0,
    onClick,
    onKeyDown: (event) => {
      if (
        !isFromInteractiveChild(event) &&
        (event.key === "Enter" || event.key === " ")
      ) {
        event.preventDefault();
        onActivate(event);
      }
    },
  };
}
