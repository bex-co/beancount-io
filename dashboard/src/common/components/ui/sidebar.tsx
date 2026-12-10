import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { PanelLeftIcon } from "lucide-react";

import { useIsMobile } from "@/common/hooks/use-mobile";
import { cn } from "@/common/lib/utils/utils.ts";
import { Button } from "@/common/components/ui/button.tsx";
import { Input } from "@/common/components/ui/input.tsx";
import { Separator } from "@/common/components/ui/separator.tsx";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/common/components/ui/sheet.tsx";
import { Skeleton } from "@/common/components/ui/skeleton.tsx";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/common/components/ui/tooltip.tsx";
import { useTranslations } from "@/common/hooks/use-translations.ts";
import { useCookieStorageState } from "@/common/hooks/use-cookie-storage-state";
import { restoreFocusOnDialogClose } from "@/common/lib/focus/restore-focus-on-dialog-close.ts";
import {
  isPlatformShortcut,
  shortcutOverlay,
} from "@/common/lib/keyboard-shortcuts";
import {
  SIDEBAR_STATE_COOKIE,
  SIDEBAR_WIDTH_COOKIE,
  SIDEBAR_COOKIE_OPTIONS,
  SIDEBAR_DEFAULT_WIDTH_PX,
  SIDEBAR_MIN_WIDTH_PX,
  SIDEBAR_MAX_WIDTH_PX,
  SIDEBAR_COLLAPSE_AT_PX,
  SIDEBAR_WIDTH_STEP_PX,
  SIDEBAR_WIDTH_ICON_PX,
  clampSidebarWidth,
  serializeSidebarWidth,
  deserializeSidebarWidth,
} from "./sidebar-state.ts";

/**
 * Focus fallback for the narrow sidebar: after an in-sheet navigation the opener
 * is unmounted, so focus returns to the current page's sidebar trigger. Only a
 * genuinely focusable element qualifies — focusing a non-tabbable node would
 * send focus to the body, which is the behavior this is fixing.
 */
function findSidebarTriggerOnPage(): HTMLElement | null {
  if (typeof document === "undefined") return null;
  return document.querySelector<HTMLElement>('[data-slot="sidebar-trigger"]');
}

/**
 * Below 48rem the sidebar opens as a sheet. From 48rem to below 80rem it
 * rests as an icon rail and opens over the page. From 80rem it sits beside
 * the page and keeps the reader's open or collapsed choice. The hook uses
 * the same rem breakpoints as Tailwind's md and xl and the `rail` variant in
 * style.css, so these tiers follow the browser's font size from first paint.
 *
 * A workspace page (the Files editor) can ask for the tablet tier at every
 * width from 48rem with `railOnly`: its own panes need the room, so the
 * sidebar rests as the rail and opens over the page. The reader's wide-screen
 * choice is not touched and returns on the next page.
 */
const SIDEBAR_SHEET_BREAKPOINT = 768;
const SIDEBAR_RAIL_BREAKPOINT = 1280;
const SIDEBAR_WIDTH_MOBILE = "18rem";
const SIDEBAR_WIDTH_ICON = `${SIDEBAR_WIDTH_ICON_PX}px`;
const SIDEBAR_KEYBOARD_SHORTCUT = "b";

const sidebarFocusOutline =
  "outline-none forced-colors:focus-visible:[outline-style:solid] forced-colors:focus-visible:outline-2 forced-colors:focus-visible:outline-offset-2 forced-colors:focus-visible:outline-[CanvasText]";

type SidebarContextProps = {
  state: "expanded" | "collapsed";
  open: boolean;
  setOpen: (open: boolean) => void;
  openMobile: boolean;
  setOpenMobile: React.Dispatch<React.SetStateAction<boolean>>;
  isMobile: boolean;
  /**
   * 48rem to below 80rem, or from 48rem on a `railOnly` page: the sidebar
   * rests as its rail and opens over the page.
   */
  isTablet: boolean;
  /** The page asked for the rail at every width (`SidebarProvider` prop). */
  railOnly: boolean;
  /** The sidebar opened over the page on a tablet; never persisted. */
  openTablet: boolean;
  setOpenTablet: (open: boolean) => void;
  toggleSidebar: () => void;
  /**
   * Element that opened the narrow (Sheet) sidebar. The Sheet is controlled and
   * has no `SheetTrigger`, so Radix never records a trigger to return focus to;
   * this ref stands in for it on close.
   */
  mobileOpenerRef: React.RefObject<HTMLElement | null>;
  /** Current sidebar width in pixels (desktop, expanded). */
  width: number;
  /** Commit a new sidebar width; clamped and persisted to a cookie. */
  setWidth: (px: number) => void;
  /** Ref to the sidebar wrapper element that owns the `--sidebar-width` var. */
  wrapperRef: React.RefObject<HTMLDivElement | null>;
};

const SidebarContext = React.createContext<SidebarContextProps | null>(null);

function useSidebar() {
  const context = React.useContext(SidebarContext);
  if (!context) {
    throw new Error("useSidebar must be used within a SidebarProvider.");
  }

  return context;
}

function SidebarProvider({
  defaultOpen = true,
  open: openProp,
  onOpenChange: setOpenProp,
  railOnly = false,
  className,
  style,
  children,
  ...props
}: React.ComponentProps<"div"> & {
  defaultOpen?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Rest as the rail at every width from 48rem (see the tiers above). */
  railOnly?: boolean;
}) {
  const isMobile = useIsMobile(SIDEBAR_SHEET_BREAKPOINT);
  const belowRailBreakpoint = useIsMobile(SIDEBAR_RAIL_BREAKPOINT);
  const isTablet = (belowRailBreakpoint || railOnly) && !isMobile;
  // Opening over the page is a moment's choice: a reload, a navigation away
  // from the tablet range, or a link inside closes it.
  const [openTablet, setOpenTablet] = React.useState(false);
  if (!isTablet && openTablet) setOpenTablet(false);
  const [openMobile, _setOpenMobile] = React.useState(false);
  const wrapperRef = React.useRef<HTMLDivElement>(null);
  const mobileOpenerRef = React.useRef<HTMLElement | null>(null);

  // Remember what had focus at the moment the narrow sidebar opens so the Sheet
  // can hand focus back on close (see `mobileOpenerRef`).
  const setOpenMobile = React.useCallback(
    (value: boolean | ((value: boolean) => boolean)) => {
      const next = typeof value === "function" ? value(openMobile) : value;
      if (next && !openMobile) {
        const active =
          typeof document === "undefined" ? null : document.activeElement;
        mobileOpenerRef.current =
          active instanceof HTMLElement && active !== document.body
            ? active
            : null;
      }
      _setOpenMobile(next);
    },
    [openMobile],
  );

  // Internal open state, seeded from (and persisted to) the sidebar_state
  // cookie so collapse/expand survives reloads. useCookieStorageState reads
  // isomorphically, so SSR and the first client render agree.
  const [_open, _setOpen] = useCookieStorageState<boolean>(
    SIDEBAR_STATE_COOKIE,
    defaultOpen,
    { cookieOptions: SIDEBAR_COOKIE_OPTIONS },
  );
  const open = openProp ?? _open;
  const setOpen = React.useCallback(
    (value: boolean | ((value: boolean) => boolean)) => {
      // Controlled: notify the caller. Uncontrolled: persist via the cookie
      // hook, which supports functional updaters against the latest value.
      if (setOpenProp) {
        setOpenProp(typeof value === "function" ? value(open) : value);
      } else {
        _setOpen(value);
      }
    },
    [setOpenProp, _setOpen, open],
  );

  // Persisted, clamped sidebar width (px). The drag rail writes the live value
  // straight to the CSS variable; only the committed value flows through here.
  const [width, _setWidth] = useCookieStorageState<number>(
    SIDEBAR_WIDTH_COOKIE,
    SIDEBAR_DEFAULT_WIDTH_PX,
    {
      serializer: serializeSidebarWidth,
      deserializer: deserializeSidebarWidth,
      cookieOptions: SIDEBAR_COOKIE_OPTIONS,
    },
  );
  const setWidth = React.useCallback(
    (px: number) => _setWidth(clampSidebarWidth(px)),
    [_setWidth],
  );

  // Helper to toggle the sidebar.
  const toggleSidebar = React.useCallback(() => {
    if (isMobile) return setOpenMobile((open) => !open);
    if (isTablet) return setOpenTablet((open) => !open);
    return setOpen((open) => !open);
  }, [isMobile, isTablet, setOpen, setOpenMobile]);

  // Adds a keyboard shortcut to toggle the sidebar (client-only).
  React.useEffect(() => {
    // Guard against SSR (though useEffect doesn't run on server anyway, this is defensive)
    if (typeof window === "undefined") {
      return;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (!isPlatformShortcut(event, SIDEBAR_KEYBOARD_SHORTCUT)) return;

      const overlay = shortcutOverlay(event.target);
      if (
        overlay &&
        !overlay.matches('[data-slot="sidebar"][data-mobile="true"]')
      ) {
        return;
      }

      event.preventDefault();
      toggleSidebar();
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [toggleSidebar]);

  // We add a state so that we can do data-state="expanded" or "collapsed".
  // This makes it easier to style the sidebar with Tailwind classes.
  // On a tablet the rail is the resting state whatever was chosen on a wider
  // screen; that choice is kept for when the screen is wide again.
  const state = (isTablet ? openTablet : open) ? "expanded" : "collapsed";

  const contextValue = React.useMemo<SidebarContextProps>(
    () => ({
      state,
      open,
      setOpen,
      isMobile,
      isTablet,
      railOnly,
      openTablet,
      setOpenTablet,
      openMobile,
      setOpenMobile,
      toggleSidebar,
      width,
      setWidth,
      wrapperRef,
      mobileOpenerRef,
    }),
    [
      state,
      open,
      setOpen,
      isMobile,
      isTablet,
      railOnly,
      openTablet,
      openMobile,
      setOpenMobile,
      toggleSidebar,
      width,
      setWidth,
    ],
  );

  // NOTE: suppressHydrationWarning is needed due to TanStack Router hydration issues
  // with non-streaming SSR in versions > 1.95.4. See: https://github.com/TanStack/router/discussions/3263
  // The app functions correctly - this just suppresses the console warning.
  return (
    <SidebarContext.Provider value={contextValue}>
      <TooltipProvider delayDuration={0}>
        <div
          ref={wrapperRef}
          data-slot="sidebar-wrapper"
          suppressHydrationWarning
          style={
            {
              "--sidebar-width": `${width}px`,
              "--sidebar-width-icon": SIDEBAR_WIDTH_ICON,
              ...style,
            } as React.CSSProperties
          }
          className={cn(
            "group/sidebar-wrapper has-data-[variant=inset]:bg-sidebar flex min-h-svh w-full",
            className,
          )}
          {...props}
        >
          {children}
        </div>
      </TooltipProvider>
    </SidebarContext.Provider>
  );
}

function Sidebar({
  side = "left",
  variant = "sidebar",
  collapsible = "offcanvas",
  className,
  children,
  tabletToggleRef,
  ...props
}: React.ComponentProps<"div"> & {
  side?: "left" | "right";
  variant?: "sidebar" | "floating" | "inset";
  collapsible?: "offcanvas" | "icon" | "none";
  tabletToggleRef?: React.RefObject<HTMLButtonElement | null>;
}) {
  const {
    isMobile,
    isTablet,
    railOnly,
    openTablet,
    setOpenTablet,
    state,
    openMobile,
    setOpenMobile,
    mobileOpenerRef,
  } = useSidebar();
  const { t } = useTranslations();

  // Track hydration for this component to prevent conditional rendering mismatch
  const [isHydrated, setIsHydrated] = React.useState(false);

  React.useEffect(() => {
    setIsHydrated(true);
  }, []);

  // Opened over the page on a tablet: Escape closes it, as a click outside
  // or on a link inside does.
  const overlayOpen = isTablet && openTablet;
  const dismissTabletOverlay = React.useCallback(() => {
    setOpenTablet(false);
    tabletToggleRef?.current?.focus();
  }, [setOpenTablet, tabletToggleRef]);
  React.useEffect(() => {
    if (!overlayOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") dismissTabletOverlay();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [overlayOpen, dismissTabletOverlay]);

  if (collapsible === "none") {
    return (
      <div
        data-slot="sidebar"
        className={cn(
          "bg-sidebar text-sidebar-foreground flex h-full w-(--sidebar-width) flex-col",
          className,
        )}
        {...props}
      >
        {children}
      </div>
    );
  }

  // Always render desktop version until hydrated, then switch to mobile if needed
  if (isHydrated && isMobile) {
    return (
      <Sheet open={openMobile} onOpenChange={setOpenMobile} {...props}>
        <SheetContent
          data-sidebar="sidebar"
          data-slot="sidebar"
          data-mobile="true"
          className="bg-sidebar text-sidebar-foreground w-(--sidebar-width) p-0 [&>button]:hidden"
          style={
            {
              "--sidebar-width": SIDEBAR_WIDTH_MOBILE,
            } as React.CSSProperties
          }
          side={side}
          onCloseAutoFocus={(event) => {
            // Radix has no triggerRef for this controlled Sheet, so close-autofocus
            // would drop focus on the body. Return it to the opener, or — when a
            // navigation unmounted it — to the trigger on the current page.
            restoreFocusOnDialogClose(
              event,
              mobileOpenerRef.current,
              findSidebarTriggerOnPage(),
            );
          }}
        >
          <SheetHeader className="sr-only">
            <SheetTitle>{t("common.sidebar")}</SheetTitle>
            <SheetDescription>
              {t("common.sidebarDescription")}
            </SheetDescription>
          </SheetHeader>
          <div className="flex h-full w-full flex-col">{children}</div>
        </SheetContent>
      </Sheet>
    );
  }

  return (
    <div
      className="group peer text-sidebar-foreground hidden md:block"
      data-state={state}
      data-collapsible={state === "collapsed" ? collapsible : ""}
      // On a tablet the rail is the resting look from the first paint, before
      // the width is known to script (style.css, the `rail` variant). A
      // `railOnly` page rests as the rail at every width.
      data-rail={openTablet ? undefined : railOnly ? "always" : "auto"}
      data-rail-only={railOnly || undefined}
      data-variant={variant}
      data-side={side}
      data-slot="sidebar"
    >
      {overlayOpen && (
        <div
          aria-hidden="true"
          className="fixed inset-0 z-30 bg-black/20"
          onClick={dismissTabletOverlay}
        />
      )}
      {/* This is what handles the sidebar gap on desktop */}
      <div
        data-slot="sidebar-gap"
        className={cn(
          "relative w-(--sidebar-width) bg-transparent transition-[width] duration-200 ease-linear",
          "group-data-[dragging=true]/sidebar-wrapper:transition-none",
          "group-data-[collapsible=offcanvas]:w-0",
          "group-data-[side=right]:rotate-180",
          collapsible === "icon" &&
            (variant === "floating" || variant === "inset"
              ? "rail:w-[calc(var(--sidebar-width-icon)+(--spacing(4)))]"
              : "rail:w-(--sidebar-width-icon)"),
          // Opened over the page on a tablet, it leaves the page its width:
          // the rail's, or none for a sidebar that slides away.
          collapsible === "icon" &&
            "max-xl:w-(--sidebar-width-icon) group-data-[rail-only=true]:w-(--sidebar-width-icon)",
          collapsible === "offcanvas" && "rail:w-0 max-xl:w-0",
        )}
      />
      <div
        data-slot="sidebar-container"
        className={cn(
          "fixed inset-y-0 z-10 hidden h-svh w-(--sidebar-width) transition-[left,right,width] duration-200 ease-linear md:flex",
          overlayOpen && "z-40 shadow-xl",
          "group-data-[dragging=true]/sidebar-wrapper:transition-none",
          side === "left"
            ? "left-0 group-data-[collapsible=offcanvas]:left-[calc(var(--sidebar-width)*-1)]"
            : "right-0 group-data-[collapsible=offcanvas]:right-[calc(var(--sidebar-width)*-1)]",
          // A sidebar that slides away rests away on a tablet, from the first
          // paint, until opened over the page.
          collapsible === "offcanvas" &&
            (side === "left"
              ? "max-xl:group-data-[rail=auto]:left-[calc(var(--sidebar-width)*-1)]"
              : "max-xl:group-data-[rail=auto]:right-[calc(var(--sidebar-width)*-1)]"),
          // Adjust the padding for floating and inset variants.
          variant === "floating" || variant === "inset"
            ? "p-2 rail:w-[calc(var(--sidebar-width-icon)+(--spacing(4))+2px)]"
            : "rail:w-(--sidebar-width-icon) group-data-[side=left]:border-r group-data-[side=right]:border-l",
          className,
        )}
        {...props}
        onClick={(event) => {
          props.onClick?.(event);
          // A link followed from the sidebar opened over the page closes it.
          if (
            overlayOpen &&
            (event.target as Element).closest?.("a[href]") !== null
          ) {
            setOpenTablet(false);
          }
        }}
      >
        <div
          data-sidebar="sidebar"
          data-slot="sidebar-inner"
          className="bg-sidebar group-data-[variant=floating]:border-sidebar-border flex h-full w-full flex-col group-data-[variant=floating]:rounded-lg group-data-[variant=floating]:border group-data-[variant=floating]:shadow-sm"
        >
          {children}
        </div>
      </div>
    </div>
  );
}

function SidebarTrigger({
  className,
  onClick,
  ...props
}: React.ComponentProps<typeof Button>) {
  const { toggleSidebar, state, openMobile, isMobile } = useSidebar();
  const { t } = useTranslations();

  return (
    <Button
      data-sidebar="trigger"
      data-slot="sidebar-trigger"
      variant="ghost"
      size="icon"
      // A disclosure control with one constant name gave no way to tell the
      // two states apart. Report whichever sidebar this trigger governs.
      aria-expanded={isMobile ? openMobile : state === "expanded"}
      className={cn("size-7", className)}
      onClick={(event) => {
        onClick?.(event);
        toggleSidebar();
      }}
      {...props}
    >
      <PanelLeftIcon />
      <span className="sr-only">{t("common.toggleSidebar")}</span>
    </Button>
  );
}

/**
 * Drag-to-resize handle on the sidebar's trailing edge.
 *
 * Uses native Pointer Events. Drag-transient data lives in a ref so pointer
 * moves cause zero React re-renders — the live width is written straight to the
 * `--sidebar-width` CSS variable on the wrapper, and the clamped value is
 * committed to state (and the cookie) once on release. A press that never
 * moves is treated as a click and toggles the sidebar, preserving the plain
 * toggle affordance. Assumes a left-anchored sidebar (the app's only layout).
 */
function SidebarRail({ className, ...props }: React.ComponentProps<"div">) {
  const {
    toggleSidebar,
    open,
    setOpen,
    width,
    setWidth,
    wrapperRef,
    isMobile,
  } = useSidebar();
  const { t } = useTranslations();
  const drag = React.useRef<{
    pointerId: number;
    startX: number;
    left: number;
    moved: boolean;
    // Previewed collapse state, tracked on the ref so pointer moves toggle it
    // only on threshold crossings (not on every event).
    collapsed: boolean;
    width: number;
  } | null>(null);

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    // Left button only; the mobile sheet handles its own dismissal.
    if (event.button !== 0 || isMobile) return;
    const wrapper = wrapperRef.current;
    if (!wrapper) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    // Measure the wrapper's left edge once: it's fixed for the gesture, so
    // re-reading it each move would force a synchronous reflow on the hot path.
    drag.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      left: wrapper.getBoundingClientRect().left,
      moved: false,
      collapsed: !open,
      width,
    };
    wrapper.setAttribute("data-dragging", "true");
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.pointerId !== event.pointerId) return;
    if (Math.abs(event.clientX - d.startX) > 3) d.moved = true;
    if (!d.moved) return;
    const raw = event.clientX - d.left;
    const collapsed = raw < SIDEBAR_COLLAPSE_AT_PX;
    if (collapsed !== d.collapsed) {
      // Preview the icon rail / re-expand only on threshold crossings.
      d.collapsed = collapsed;
      setOpen(!collapsed);
    }
    if (collapsed) return;
    const next = clampSidebarWidth(raw);
    // Skip identical writes while held at the min/max plateau.
    if (next !== d.width) {
      d.width = next;
      wrapperRef.current?.style.setProperty("--sidebar-width", `${next}px`);
    }
  };

  const endDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.pointerId !== event.pointerId) return;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    wrapperRef.current?.removeAttribute("data-dragging");
    drag.current = null;
    if (!d.moved) {
      // A click, not a drag — toggle.
      toggleSidebar();
    } else if (!d.collapsed) {
      // Open/collapse state was already applied live during the drag; only the
      // width needs committing to state + cookie here.
      setWidth(d.width);
    }
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      toggleSidebar();
    } else if (open && event.key === "ArrowLeft") {
      event.preventDefault();
      setWidth(width - SIDEBAR_WIDTH_STEP_PX);
    } else if (open && event.key === "ArrowRight") {
      event.preventDefault();
      setWidth(width + SIDEBAR_WIDTH_STEP_PX);
    }
  };

  // Only where the sidebar sits beside the page (from 1280px): on a tablet or
  // a `railOnly` page it opens over the page and has no width of its own to
  // drag.
  return (
    <div
      data-sidebar="rail"
      data-slot="sidebar-rail"
      role="separator"
      aria-orientation="vertical"
      aria-label={t("common.toggleSidebar")}
      // While collapsed the pane really is the icon rail, so that is the
      // splitter's position; `width` stays the remembered width to restore to.
      // The minimum moves with it, since a range that excludes its own value
      // is incoherent.
      aria-valuemin={open ? SIDEBAR_MIN_WIDTH_PX : SIDEBAR_WIDTH_ICON_PX}
      aria-valuemax={SIDEBAR_MAX_WIDTH_PX}
      aria-valuenow={open ? width : SIDEBAR_WIDTH_ICON_PX}
      tabIndex={0}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onKeyDown={handleKeyDown}
      title={t("common.toggleSidebar")}
      className={cn(
        "hover:after:bg-sidebar-border focus-visible:ring-ring focus-visible:after:bg-ring absolute inset-y-0 z-20 hidden w-4 -translate-x-1/2 transition-all ease-linear focus-visible:ring-2 group-data-[side=left]:-right-4 group-data-[side=right]:left-0 after:absolute after:inset-y-0 after:left-1/2 after:w-[2px] xl:flex xl:group-data-[rail-only=true]:hidden",
        "cursor-col-resize touch-none select-none",
        "[[data-side=left][data-state=collapsed]_&]:cursor-e-resize [[data-side=right][data-state=collapsed]_&]:cursor-w-resize",
        "hover:group-data-[collapsible=offcanvas]:bg-sidebar group-data-[collapsible=offcanvas]:translate-x-0 group-data-[collapsible=offcanvas]:after:left-full",
        "[[data-side=left][data-collapsible=offcanvas]_&]:-right-2",
        "[[data-side=right][data-collapsible=offcanvas]_&]:-left-2",
        className,
      )}
      {...props}
    />
  );
}

function SidebarInset({ className, ...props }: React.ComponentProps<"main">) {
  return (
    <main
      data-slot="sidebar-inset"
      className={cn(
        "bg-background relative flex w-full flex-1 flex-col",
        "lg:peer-data-[variant=inset]:m-2 lg:peer-data-[variant=inset]:ml-0 lg:peer-data-[variant=inset]:rounded-xl lg:peer-data-[variant=inset]:shadow-sm lg:peer-data-[variant=inset]:peer-data-[state=collapsed]:ml-2",
        className,
      )}
      {...props}
    />
  );
}

function SidebarInput({
  className,
  ...props
}: React.ComponentProps<typeof Input>) {
  return (
    <Input
      data-slot="sidebar-input"
      data-sidebar="input"
      className={cn("bg-background h-8 w-full shadow-none", className)}
      {...props}
    />
  );
}

// The fine-pointer rail is 48px. Its gutter and control sizes use the same
// units, while the coarse-pointer rail and its touch targets scale together.
const sidebarRailPadding = "rail:px-[8px] pointer-coarse:rail:px-1.5";

function SidebarHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sidebar-header"
      data-sidebar="header"
      className={cn("flex flex-col gap-2 p-2", sidebarRailPadding, className)}
      {...props}
    />
  );
}

function SidebarFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sidebar-footer"
      data-sidebar="footer"
      className={cn("flex flex-col gap-2 p-2", sidebarRailPadding, className)}
      {...props}
    />
  );
}

function SidebarSeparator({
  className,
  ...props
}: React.ComponentProps<typeof Separator>) {
  return (
    <Separator
      data-slot="sidebar-separator"
      data-sidebar="separator"
      className={cn("bg-sidebar-border mx-2 w-auto", className)}
      {...props}
    />
  );
}

function SidebarContent({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sidebar-content"
      data-sidebar="content"
      className={cn(
        "flex min-h-0 flex-1 flex-col gap-2 overflow-auto rail:overflow-x-hidden rail:[scrollbar-width:none]! rail:[&::-webkit-scrollbar]:hidden!",
        className,
      )}
      {...props}
    />
  );
}

function SidebarGroup({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sidebar-group"
      data-sidebar="group"
      className={cn(
        "relative flex w-full min-w-0 flex-col p-2",
        sidebarRailPadding,
        className,
      )}
      {...props}
    />
  );
}

function SidebarGroupLabel({
  className,
  asChild = false,
  ...props
}: React.ComponentProps<"div"> & { asChild?: boolean }) {
  const Comp = asChild ? Slot : "div";

  return (
    <Comp
      data-slot="sidebar-group-label"
      data-sidebar="group-label"
      className={cn(
        sidebarFocusOutline,
        "text-sidebar-foreground/70 ring-sidebar-ring flex h-8 shrink-0 items-center rounded-md px-2 text-xs font-medium transition-[margin,opacity] duration-200 ease-linear focus-visible:ring-2 [&>svg]:size-4 [&>svg]:shrink-0",
        "rail:-mt-8 rail:opacity-0",
        className,
      )}
      {...props}
    />
  );
}

function SidebarGroupAction({
  className,
  asChild = false,
  ...props
}: React.ComponentProps<"button"> & { asChild?: boolean }) {
  const Comp = asChild ? Slot : "button";

  return (
    <Comp
      data-slot="sidebar-group-action"
      data-sidebar="group-action"
      className={cn(
        sidebarFocusOutline,
        "text-sidebar-foreground ring-sidebar-ring hover:bg-sidebar-accent hover:text-sidebar-accent-foreground cursor-pointer absolute top-3.5 end-3 flex aspect-square w-5 items-center justify-center rounded-md p-0 transition-transform focus-visible:ring-2 [&>svg]:size-4 [&>svg]:shrink-0",
        // Increases the hit area of the button on mobile.
        "after:absolute after:-inset-2 lg:after:hidden",
        "rail:hidden",
        className,
      )}
      {...props}
    />
  );
}

function SidebarGroupContent({
  className,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sidebar-group-content"
      data-sidebar="group-content"
      className={cn("w-full text-sm", className)}
      {...props}
    />
  );
}

function SidebarMenu({ className, ...props }: React.ComponentProps<"ul">) {
  return (
    <ul
      data-slot="sidebar-menu"
      data-sidebar="menu"
      className={cn("flex w-full min-w-0 flex-col gap-1", className)}
      {...props}
    />
  );
}

function SidebarMenuItem({ className, ...props }: React.ComponentProps<"li">) {
  return (
    <li
      data-slot="sidebar-menu-item"
      data-sidebar="menu-item"
      className={cn("group/menu-item relative", className)}
      {...props}
    />
  );
}

const sidebarMenuButtonVariants = cva(
  [
    sidebarFocusOutline,
    "data-[active=true]:forced-selected",
    "peer/menu-button flex w-full items-center gap-2 overflow-hidden rounded-md p-2 text-start text-sm ring-sidebar-ring transition-[width,height,padding] cursor-pointer hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-2 active:bg-sidebar-accent active:text-sidebar-accent-foreground disabled:pointer-events-none disabled:opacity-50 group-has-data-[sidebar=menu-action]/menu-item:pe-8 group-has-data-[sidebar=menu-badge]/menu-item:pe-8 aria-disabled:pointer-events-none aria-disabled:opacity-50 data-[active=true]:bg-sidebar-accent data-[active=true]:font-medium data-[active=true]:text-sidebar-accent-foreground data-[state=open]:hover:bg-sidebar-accent data-[state=open]:hover:text-sidebar-accent-foreground rail:size-[32px]! rail:p-[8px]! pointer-coarse:rail:size-11! pointer-coarse:rail:p-3.5! [&>span:last-child]:truncate [&>svg]:size-4 [&>svg]:shrink-0 rail:[&>svg]:size-[16px] pointer-coarse:rail:[&>svg]:size-4 rail:[&>span]:sr-only rail:[&>svg:not(:first-child)]:hidden",
  ],
  {
    variants: {
      variant: {
        default: "hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
        outline:
          "bg-background shadow-[0_0_0_1px_hsl(var(--sidebar-border))] hover:bg-sidebar-accent hover:text-sidebar-accent-foreground hover:shadow-[0_0_0_1px_hsl(var(--sidebar-accent))]",
      },
      size: {
        default: "h-8 text-sm",
        sm: "h-7 text-xs",
        lg: "h-12 text-sm rail:p-0!",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

function SidebarMenuButton({
  asChild = false,
  isActive = false,
  variant = "default",
  size = "default",
  tooltip,
  className,
  ...props
}: React.ComponentProps<"button"> & {
  asChild?: boolean;
  isActive?: boolean;
  tooltip?: string | React.ComponentProps<typeof TooltipContent>;
} & VariantProps<typeof sidebarMenuButtonVariants>) {
  const Comp = asChild ? Slot : "button";
  const { isMobile, state } = useSidebar();
  const canShowTooltip = Boolean(tooltip) && state === "collapsed" && !isMobile;
  const [tooltipOpen, setTooltipOpen] = React.useState(false);
  if (!canShowTooltip && tooltipOpen) setTooltipOpen(false);

  const button = (
    <Comp
      data-slot="sidebar-menu-button"
      data-sidebar="menu-button"
      data-size={size}
      data-active={isActive}
      className={cn(sidebarMenuButtonVariants({ variant, size }), className)}
      {...props}
    />
  );

  if (!tooltip) return button;

  if (typeof tooltip === "string") {
    tooltip = {
      children: tooltip,
    };
  }

  return (
    // Keep the trigger mounted when resizing the sidebar. Render no tooltip
    // content in the mobile sheet, where it can intercept Escape.
    <Tooltip
      open={canShowTooltip && tooltipOpen}
      onOpenChange={canShowTooltip ? setTooltipOpen : undefined}
    >
      <TooltipTrigger asChild>{button}</TooltipTrigger>
      {canShowTooltip && (
        <TooltipContent side="right" align="center" {...tooltip} />
      )}
    </Tooltip>
  );
}

function SidebarMenuAction({
  className,
  asChild = false,
  showOnHover = false,
  ...props
}: React.ComponentProps<"button"> & {
  asChild?: boolean;
  showOnHover?: boolean;
}) {
  const Comp = asChild ? Slot : "button";

  return (
    <Comp
      data-slot="sidebar-menu-action"
      data-sidebar="menu-action"
      className={cn(
        // 24px (size-6) meets WCAG 2.2 target size inside the 32px row
        // (w0/015); the row's end padding still clears it.
        sidebarFocusOutline,
        "text-sidebar-foreground ring-sidebar-ring hover:bg-sidebar-accent hover:text-sidebar-accent-foreground peer-hover/menu-button:text-sidebar-accent-foreground cursor-pointer absolute top-1 end-1 flex aspect-square size-6 items-center justify-center rounded-md p-0 transition-transform focus-visible:ring-2 [&>svg]:size-4 [&>svg]:shrink-0",
        // Increases the hit area of the button on mobile.
        "after:absolute after:-inset-2 lg:after:hidden",
        "peer-data-[size=sm]/menu-button:top-0.5",
        "peer-data-[size=default]/menu-button:top-1",
        "peer-data-[size=lg]/menu-button:top-3",
        "rail:hidden",
        showOnHover &&
          "peer-data-[active=true]/menu-button:text-sidebar-accent-foreground group-focus-within/menu-item:opacity-100 group-hover/menu-item:opacity-100 data-[state=open]:opacity-100 lg:opacity-0",
        className,
      )}
      {...props}
    />
  );
}

function SidebarMenuBadge({
  className,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sidebar-menu-badge"
      data-sidebar="menu-badge"
      className={cn(
        "text-sidebar-foreground pointer-events-none absolute end-1 flex h-5 min-w-5 items-center justify-center rounded-md px-1 text-xs font-medium tabular-nums select-none",
        "peer-hover/menu-button:text-sidebar-accent-foreground peer-data-[active=true]/menu-button:text-sidebar-accent-foreground",
        "peer-data-[size=sm]/menu-button:top-1",
        "peer-data-[size=default]/menu-button:top-1.5",
        "peer-data-[size=lg]/menu-button:top-2.5",
        "rail:hidden",
        className,
      )}
      {...props}
    />
  );
}

/** Varied but fixed skeleton widths: a random one differed between the
 * server render and hydration, so React reported a mismatch on every load. */
const SKELETON_WIDTHS = ["60%", "72%", "54%", "84%", "66%"];

function SidebarMenuSkeleton({
  className,
  showIcon = false,
  index = 0,
  ...props
}: React.ComponentProps<"div"> & {
  showIcon?: boolean;
  /** Position in a list of skeletons; picks the row's width. */
  index?: number;
}) {
  const width = SKELETON_WIDTHS[index % SKELETON_WIDTHS.length];

  return (
    <div
      data-slot="sidebar-menu-skeleton"
      data-sidebar="menu-skeleton"
      className={cn("flex h-8 items-center gap-2 rounded-md px-2", className)}
      {...props}
    >
      {showIcon && (
        <Skeleton
          className="size-4 rounded-md"
          data-sidebar="menu-skeleton-icon"
        />
      )}
      <Skeleton
        className="h-4 max-w-(--skeleton-width) flex-1"
        data-sidebar="menu-skeleton-text"
        style={
          {
            "--skeleton-width": width,
          } as React.CSSProperties
        }
      />
    </div>
  );
}

function SidebarMenuSub({ className, ...props }: React.ComponentProps<"ul">) {
  return (
    <ul
      data-slot="sidebar-menu-sub"
      data-sidebar="menu-sub"
      className={cn(
        "border-sidebar-border mx-3.5 flex min-w-0 translate-x-px rtl:-translate-x-px flex-col gap-1 border-s px-2.5 py-0.5",
        "rail:hidden",
        className,
      )}
      {...props}
    />
  );
}

function SidebarMenuSubItem({
  className,
  ...props
}: React.ComponentProps<"li">) {
  return (
    <li
      data-slot="sidebar-menu-sub-item"
      data-sidebar="menu-sub-item"
      className={cn("group/menu-sub-item relative", className)}
      {...props}
    />
  );
}

function SidebarMenuSubButton({
  asChild = false,
  size = "md",
  isActive = false,
  className,
  ...props
}: React.ComponentProps<"a"> & {
  asChild?: boolean;
  size?: "sm" | "md";
  isActive?: boolean;
}) {
  const Comp = asChild ? Slot : "a";

  return (
    <Comp
      data-slot="sidebar-menu-sub-button"
      data-sidebar="menu-sub-button"
      data-size={size}
      data-active={isActive}
      className={cn(
        sidebarFocusOutline,
        "text-sidebar-foreground ring-sidebar-ring hover:bg-sidebar-accent hover:text-sidebar-accent-foreground active:bg-sidebar-accent active:text-sidebar-accent-foreground [&>svg]:text-sidebar-accent-foreground cursor-pointer flex h-7 w-full min-w-0 -translate-x-px items-center gap-2 overflow-hidden rounded-md px-2 focus-visible:ring-2 disabled:pointer-events-none disabled:opacity-50 aria-disabled:pointer-events-none aria-disabled:opacity-50 [&>span:last-child]:truncate [&>svg]:size-4 [&>svg]:shrink-0",
        "data-[active=true]:bg-sidebar-accent data-[active=true]:text-sidebar-accent-foreground data-[active=true]:forced-selected",
        size === "sm" && "text-xs",
        size === "md" && "text-sm",
        "rail:hidden",
        className,
      )}
      {...props}
    />
  );
}

export {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupAction,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInput,
  SidebarInset,
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSkeleton,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  SidebarProvider,
  SidebarRail,
  SidebarSeparator,
  SidebarTrigger,
  // eslint-disable-next-line react-refresh/only-export-components
  useSidebar,
};
