import {
  CircleCheckIcon,
  InfoIcon,
  Loader2Icon,
  OctagonXIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { useEffect, useRef, useState, type RefObject } from "react";
import { useTheme } from "@/common/providers/theme-provider";
import { useTranslations } from "@/common/hooks/use-translations";
import { Toaster as Sonner, useSonner, type ToasterProps } from "sonner";

/** Between two toasts, as sonner has it, and above the topmost, where its close
 * button reaches out. */
const GAP = 14;
const SHOWN = "[data-sonner-toast][data-visible=true][data-removed=false]";
const CLOSE = "[data-close-button]";

/**
 * While a toast stays, says how high a strip at the bottom of the screen the
 * toasts take: `--toast-space`, for `in-data-toast-stays:` classes. The end of
 * a page, dialogs and sheets keep above it, so that it covers no control that
 * cannot be scrolled clear of it (w31-routine/706).
 */
function useToastSpace(region: RefObject<HTMLElement | null>, stays: boolean) {
  useEffect(() => {
    const toasts = region.current;
    if (!stays || !toasts) return;
    const { dataset, style } = document.documentElement;
    const measure = () => {
      const list = toasts.querySelector("[data-sonner-toaster]");
      if (!list) return;
      // Their heights, not their places: they may still be on the way there.
      let space = parseFloat(getComputedStyle(list).bottom) || 0;
      for (const { offsetHeight } of list.querySelectorAll<HTMLElement>(SHOWN))
        space += offsetHeight + GAP;
      style.setProperty("--toast-space", `${space}px`);
      dataset.toastStays = "";
    };
    measure();
    const changes = new MutationObserver(measure);
    changes.observe(toasts, {
      attributes: true,
      childList: true,
      subtree: true,
    });
    window.addEventListener("resize", measure);
    return () => {
      changes.disconnect();
      window.removeEventListener("resize", measure);
      delete dataset.toastStays;
      style.removeProperty("--toast-space");
    };
  }, [region, stays]);
}

/**
 * Lets the toasts be used while a dialog is open. They lie outside it, so
 * Radix would close it on a press there or on Escape, bring focus back into
 * it, and lead Tab round without them.
 *
 * Radix listens on the document from when a dialog opens. These listeners were
 * there before, and React's before them.
 */
function useToastsOverDialogs(region: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const listening = new AbortController();
    const { signal } = listening;

    const keepFromDialog = (event: PointerEvent | FocusEvent) => {
      const { type, target, relatedTarget } = event;
      const at = type === "focusout" ? relatedTarget : target;
      if (at instanceof Node && region.current?.contains(at))
        event.stopImmediatePropagation();
    };
    for (const type of ["pointerdown", "focusin", "focusout"] as const)
      document.addEventListener(type, keepFromDialog, { signal });

    let focused: Element | null = null;
    const beforeKey = (event: KeyboardEvent) => {
      focused = document.activeElement;
      if (event.key !== "Escape" || !region.current?.contains(focused)) return;
      const toast = focused?.closest("[data-sonner-toast]") ?? region.current;
      const close = toast.querySelector<HTMLElement>(CLOSE);
      if (!close) return;
      event.stopImmediatePropagation();
      close.click();
    };
    document.addEventListener("keydown", beforeKey, { capture: true, signal });

    const afterKey = ({ key, shiftKey, defaultPrevented }: KeyboardEvent) => {
      if (key !== "Tab" || !defaultPrevented || !focused) return;
      if (!region.current?.querySelector(CLOSE)) return;
      // From the last control of a dialog to its first, or the other way.
      const wentRound = shiftKey
        ? Node.DOCUMENT_POSITION_FOLLOWING
        : Node.DOCUMENT_POSITION_PRECEDING;
      const now = document.activeElement ?? focused;
      if (!(focused.compareDocumentPosition(now) & wentRound)) return;
      const buttons = [
        ...region.current.querySelectorAll<HTMLElement>(`${SHOWN} button`),
      ];
      buttons.at(shiftKey ? -1 : 0)?.focus();
    };
    document.addEventListener("keydown", afterKey, { signal });

    return () => listening.abort();
  }, [region]);
}

const Toaster = ({ ...props }: ToasterProps) => {
  // SSR-safe theme detection - prevents theme context access during SSR
  const [mounted, setMounted] = useState(false);
  const { theme = "system" } = useTheme();
  const { t } = useTranslations();
  const region = useRef<HTMLElement>(null);
  const { toasts } = useSonner();
  const stays = toasts.some(({ duration }) => duration === Infinity);
  useToastSpace(region, stays);
  useToastsOverDialogs(region);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setMounted(true);
  }, []);

  // During SSR or before hydration, use "system" theme as default
  // After client-side mount, use the actual theme from ThemeProvider
  const toasterTheme = mounted ? theme : "system";

  return (
    <Sonner
      ref={region}
      theme={toasterTheme as ToasterProps["theme"]}
      // An open dialog turns the pointer off for all that lies outside it.
      // On paper a toast would lie over the figures.
      className="toaster group pointer-events-auto print:hidden"
      // One that stays is shown whole beside the next, and both can be closed.
      // A third waits behind them, so that a phone keeps its page.
      expand={stays}
      visibleToasts={stays ? 2 : undefined}
      closeButton={stays}
      toastOptions={{
        closeButtonAriaLabel: t("common.closeMessage"),
        classNames: {
          // Around the circle too, it takes a finger: 44px.
          closeButton: "size-6! before:absolute before:-inset-2.5",
        },
      }}
      // sonner's default region name is English "Notifications" (w5/1224);
      // it appends the hotkey itself.
      containerAriaLabel={t("common.notifications")}
      icons={{
        success: <CircleCheckIcon className="size-4" />,
        info: <InfoIcon className="size-4" />,
        warning: <TriangleAlertIcon className="size-4" />,
        error: <OctagonXIcon className="size-4" />,
        loading: <Loader2Icon className="size-4 animate-spin" />,
      }}
      style={
        {
          "--normal-bg": "var(--popover)",
          "--normal-text": "var(--popover-foreground)",
          "--normal-border": "var(--border)",
          "--border-radius": "var(--radius)",
        } as React.CSSProperties
      }
      {...props}
    />
  );
};

export { Toaster };
