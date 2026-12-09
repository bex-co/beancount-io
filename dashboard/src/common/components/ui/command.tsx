import * as React from "react";
import { type DialogProps } from "@radix-ui/react-dialog";
// import { Search } from "lucide-react";
import { Command as CommandPrimitive } from "cmdk";

import { cn } from "@/common/lib/utils/utils.ts";
import { Dialog, DialogContent } from "@/common/components/ui/dialog.tsx";

/**
 * cmdk 1.1.1 refreshes the input's aria-activedescendant only when the
 * selected value changes, so a filter that leaves the already-selected item
 * as the only row never announces it (dip/cmdk#413; w4/252). Keep the input
 * pointing at the row cmdk itself renders as selected, whenever that row or
 * its selection changes. cmdk's own attribute agrees once it catches up.
 */
function useActiveDescendantSync(root: React.RefObject<HTMLDivElement | null>) {
  React.useEffect(() => {
    const element = root.current;
    if (!element || typeof MutationObserver === "undefined") return;
    const sync = () => {
      const input = element.querySelector<HTMLInputElement>("[cmdk-input]");
      if (!input) return;
      const selected = element.querySelector<HTMLElement>(
        '[cmdk-item][aria-selected="true"]',
      );
      const id = selected?.id ?? null;
      if (input.getAttribute("aria-activedescendant") === id) return;
      if (id) input.setAttribute("aria-activedescendant", id);
      else input.removeAttribute("aria-activedescendant");
    };
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(element, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["aria-selected", "aria-activedescendant", "id"],
    });
    return () => observer.disconnect();
  }, [root]);
}

function Command({
  className,
  onKeyDown,
  ...props
}: React.ComponentPropsWithoutRef<typeof CommandPrimitive>) {
  const root = React.useRef<HTMLDivElement | null>(null);
  useActiveDescendantSync(root);
  return (
    <CommandPrimitive
      ref={root}
      className={cn(
        "flex h-full w-full flex-col overflow-hidden rounded-md bg-popover text-popover-foreground",
        className,
      )}
      onKeyDown={(event) => {
        onKeyDown?.(event);
        if (
          event.key !== "Enter" ||
          event.defaultPrevented ||
          event.nativeEvent.isComposing ||
          event.keyCode === 229 ||
          !(event.target instanceof HTMLElement)
        )
          return;

        // cmdk dispatches a select event on Enter. For an option rendered as
        // a link, activate the anchor so pointer and keyboard share its href.
        const option = 'a[href][cmdk-item]:not([aria-disabled="true"])';
        const link = event.target.matches("[cmdk-input]")
          ? event.currentTarget.querySelector<HTMLAnchorElement>(
              `${option}[aria-selected="true"]`,
            )
          : event.target.closest<HTMLAnchorElement>(option);
        if (link) {
          event.preventDefault();
          link.click();
        }
      }}
      {...props}
    />
  );
}

function CommandDialog({ children, ...props }: DialogProps) {
  return (
    <Dialog {...props}>
      <DialogContent className="overflow-hidden p-0">
        <Command className="[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-muted-foreground [&_[cmdk-group]:not([hidden])_~[cmdk-group]]:pt-0 [&_[cmdk-group]]:px-2 [&_[cmdk-input-wrapper]_svg]:h-5 [&_[cmdk-input-wrapper]_svg]:w-5 [&_[cmdk-input]]:h-12 [&_[cmdk-item]]:px-2 [&_[cmdk-item]]:py-3 [&_[cmdk-item]_svg]:h-5 [&_[cmdk-item]_svg]:w-5">
          {children}
        </Command>
      </DialogContent>
    </Dialog>
  );
}

function CommandInput({
  className,
  ...props
}: React.ComponentProps<typeof CommandPrimitive.Input>) {
  return (
    <div className="flex items-center border-b px-3" cmdk-input-wrapper="">
      {/* <Search className="mr-2 h-4 w-4 shrink-0 opacity-50" /> */}
      <CommandPrimitive.Input
        className={cn(
          "flex h-10 w-full rounded-md bg-transparent py-3 text-sm outline-none placeholder:text-muted-foreground disabled:cursor-not-allowed disabled:opacity-50",
          className,
        )}
        {...props}
      />
    </div>
  );
}

/**
 * `label` is required: cmdk names the listbox "Suggestions" in English when
 * it is missing (w5/1224). Pass a translated word for what the list holds.
 */
function CommandList({
  className,
  ...props
}: React.ComponentPropsWithoutRef<typeof CommandPrimitive.List> & {
  label: string;
}) {
  return (
    <CommandPrimitive.List
      className={cn(
        "max-h-[300px] overflow-y-auto overflow-x-hidden",
        className,
      )}
      {...props}
    />
  );
}

function CommandEmpty(
  props: React.ComponentPropsWithoutRef<typeof CommandPrimitive.Empty>,
) {
  return (
    <CommandPrimitive.Empty className="py-6 text-center text-sm" {...props} />
  );
}

function CommandGroup({
  className,
  ...props
}: React.ComponentPropsWithoutRef<typeof CommandPrimitive.Group>) {
  return (
    <CommandPrimitive.Group
      className={cn(
        "overflow-hidden p-1 text-foreground [&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-muted-foreground",
        className,
      )}
      {...props}
    />
  );
}

function CommandSeparator({
  className,
  ...props
}: React.ComponentPropsWithoutRef<typeof CommandPrimitive.Separator>) {
  return (
    <CommandPrimitive.Separator
      className={cn("-mx-1 h-px bg-border", className)}
      {...props}
    />
  );
}

function CommandItem({
  className,
  ...props
}: React.ComponentPropsWithoutRef<typeof CommandPrimitive.Item>) {
  return (
    <CommandPrimitive.Item
      className={cn(
        "relative flex cursor-pointer gap-2 select-none items-center rounded-sm px-2 py-1.5 text-sm outline-none data-[disabled=true]:pointer-events-none data-[selected=true]:bg-accent data-[selected=true]:text-accent-foreground data-[selected=true]:forced-selected data-[disabled=true]:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
        className,
      )}
      {...props}
    />
  );
}

function CommandShortcut({
  className,
  ...props
}: React.HTMLAttributes<HTMLSpanElement>) {
  return (
    <span
      className={cn(
        "ml-auto text-xs tracking-widest text-muted-foreground",
        className,
      )}
      {...props}
    />
  );
}

export {
  Command,
  CommandDialog,
  CommandInput,
  CommandList,
  CommandEmpty,
  CommandGroup,
  CommandItem,
  CommandSeparator,
  CommandShortcut,
};
