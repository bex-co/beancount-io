import { useEffect, useState, type RefObject } from "react";

export function useHasMoreInline(
  scrollerRef: RefObject<HTMLDivElement | null>,
  {
    enabled = true,
    onEnd,
  }: {
    enabled?: boolean;
    onEnd?: (scroller: HTMLDivElement) => void;
  } = {},
) {
  const [hasMore, setHasMore] = useState(false);

  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!enabled || !scroller) return;

    const measure = () => {
      // scrollLeft runs from zero toward the hidden columns in either direction.
      const remaining =
        scroller.scrollWidth -
        scroller.clientWidth -
        Math.abs(scroller.scrollLeft);
      const more = remaining > 2;
      if (!more) onEnd?.(scroller);
      setHasMore(more);
    };

    measure();
    scroller.addEventListener("scroll", measure, { passive: true });
    const table = scroller.querySelector("table");
    let observer: ResizeObserver | undefined;
    if (typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(measure);
      observer.observe(scroller);
      // Row or column changes can resize the table within the same scroll box.
      if (table) observer.observe(table);
    }

    return () => {
      scroller.removeEventListener("scroll", measure);
      observer?.disconnect();
    };
  }, [enabled, onEnd, scrollerRef]);

  return hasMore;
}
