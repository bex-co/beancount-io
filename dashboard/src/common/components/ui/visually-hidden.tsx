import * as React from "react";

import { cn } from "@/common/lib/utils/utils.ts";

/**
 * Hides its children visually while keeping them in the accessibility tree,
 * so dialogs can expose a `DialogDescription` to screen readers without
 * showing it on screen. This lives here (rather than importing
 * `@radix-ui/react-visually-hidden`, which is only a transitive dependency)
 * so features import it from `@/common/components/ui/` like every other
 * shared Radix-based primitive.
 */
function VisuallyHidden({ className, ...props }: React.ComponentProps<"span">) {
  return (
    <span
      data-slot="visually-hidden"
      className={cn("sr-only", className)}
      {...props}
    />
  );
}

export { VisuallyHidden };
