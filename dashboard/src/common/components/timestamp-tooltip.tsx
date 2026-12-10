import { useRef, useState } from "react";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/common/components/ui/tooltip";
import { cn } from "@/common/lib/utils/utils";

export function TimestampTooltip({
  dateTime,
  exactTime,
  children,
  className,
}: {
  dateTime: string;
  exactTime: string;
  children: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const openBeforeTap = useRef<boolean | null>(null);

  return (
    <Tooltip open={open} onOpenChange={setOpen}>
      <TooltipTrigger asChild>
        <time
          dateTime={dateTime}
          tabIndex={0}
          aria-label={exactTime}
          onPointerDown={(event) => {
            // Radix closes on pointerdown. Use the starting state so the tap
            // toggles the tooltip once, even when it was already open.
            openBeforeTap.current = event.pointerType === "touch" ? open : null;
          }}
          onPointerCancel={() => {
            openBeforeTap.current = null;
          }}
          onClick={(event) => {
            const wasOpen = openBeforeTap.current;
            if (wasOpen === null) return;
            openBeforeTap.current = null;
            event.preventDefault();
            setOpen(!wasOpen);
          }}
          className={cn(
            "rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:inline-flex pointer-coarse:min-h-6 pointer-coarse:items-center pointer-coarse:underline pointer-coarse:decoration-dotted pointer-coarse:underline-offset-2",
            className,
          )}
        >
          {children}
        </time>
      </TooltipTrigger>
      <TooltipContent>{exactTime}</TooltipContent>
    </Tooltip>
  );
}
