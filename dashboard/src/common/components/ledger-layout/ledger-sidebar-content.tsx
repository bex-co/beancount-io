import { useEffect, useRef, useState, type ReactNode } from "react";
import { SidebarContent } from "@/common/components/ui/sidebar";

export function LedgerSidebarContent({
  inRail,
  currentPath,
  children,
}: {
  inRail: boolean;
  currentPath: string;
  children: ReactNode;
}) {
  const contentRef = useRef<HTMLDivElement>(null);
  const [overflow, setOverflow] = useState({ above: false, below: false });

  useEffect(() => {
    const content = contentRef.current;
    if (!inRail || !content) return;

    let revealed = false;
    const update = () => {
      if (!content.clientHeight) return;
      if (!revealed) {
        const active = content.querySelector(
          '[data-sidebar="menu-button"][data-active="true"]',
        );
        if (active) {
          // Reveal the current icon without shifting focus or scrolling an ancestor.
          const visible = content.getBoundingClientRect();
          const item = active.getBoundingClientRect();
          if (item.top < visible.top)
            content.scrollTop += item.top - visible.top;
          else if (item.bottom > visible.bottom) {
            content.scrollTop += item.bottom - visible.bottom;
          }
          revealed = true;
        }
      }
      const above = content.scrollTop > 1;
      const below =
        content.scrollTop + content.clientHeight < content.scrollHeight - 1;
      setOverflow((previous) =>
        previous.above === above && previous.below === below
          ? previous
          : { above, below },
      );
    };

    update();
    content.addEventListener("scroll", update, { passive: true });
    const observer =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    if (observer) {
      observer.observe(content);
      if (content.firstElementChild)
        observer.observe(content.firstElementChild);
    }
    return () => {
      content.removeEventListener("scroll", update);
      observer?.disconnect();
    };
  }, [inRail, currentPath]);

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <SidebarContent ref={contentRef}>{children}</SidebarContent>
      {inRail && overflow.above && (
        <div
          data-slot="sidebar-scroll-above"
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-3 bg-linear-to-b from-sidebar"
        />
      )}
      {inRail && overflow.below && (
        <div
          data-slot="sidebar-scroll-below"
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 h-3 bg-linear-to-t from-sidebar"
        />
      )}
    </div>
  );
}
