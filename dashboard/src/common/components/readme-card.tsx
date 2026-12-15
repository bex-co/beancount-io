import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type MouseEvent,
} from "react";
import { flushSync } from "react-dom";
import { Link } from "@tanstack/react-router";
import { useLedgerReadme } from "@/common/hooks/use-ledger-readme";
import type { InitialLedgerReadme } from "@/common/lib/ledger-readme";
import { ErrorBoundary } from "@/common/components/error-boundary";
import { KeepServerMarkup } from "@/common/components/keep-server-markup";
import { RouteChunkError } from "@/common/root-route/route-chunk-error";
import { lazyComponent } from "@/common/lib/lazy-component";
import { Button } from "@/common/components/ui/button";
import { Card, CardContent } from "@/common/components/ui/card";
import { Skeleton } from "@/common/components/ui/skeleton";
import { LedgerWritePermission } from "@/common/components/ledger-permission/write";
import { useTranslations } from "@/common/hooks/use-translations";
import { BookOpen, ChevronDown, ChevronUp, Pencil } from "lucide-react";
import { decodeLedgerId } from "@/common/lib/utils/encode";
import { cn } from "@/common/lib/utils/utils";

// The Markdown parser is a sixth of a ledger page's JavaScript, and nothing
// but the notes uses it: the page hydrates without it, the server's notes stay
// on screen, and they hydrate once it arrives (w1/m51). The download starts
// when this module evaluates, alongside hydration rather than after it.
const markdown = lazyComponent(
  () => import("@/common/components/markdown-renderer"),
  (module) => module.MarkdownRenderer,
);
const MarkdownRenderer = markdown.Component;
void markdown.load().catch(() => {});

function ReadmeSkeleton() {
  return (
    <div className="space-y-3">
      <Skeleton className="h-6 w-3/4" />
      <Skeleton className="h-4 w-full" />
      <Skeleton className="h-4 w-5/6" />
      <Skeleton className="h-4 w-2/3" />
    </div>
  );
}

interface ReadmeCardProps {
  ledgerId: string;
  path?: string;
  initialReadme?: InitialLedgerReadme;
  headingOffset?: number;
  /**
   * Opens on the notes' first lines, with a button to read on. For a page
   * where the notes follow other content; never for one a reader may open
   * without JavaScript, who could not expand them.
   */
  collapse?: { more: string; less: string };
}

function findReadmeFragment(readme: HTMLElement, hash: string) {
  if (!hash.startsWith("#") || hash.length === 1) return undefined;
  let fragment: string;
  try {
    fragment = decodeURIComponent(hash.slice(1));
  } catch {
    return undefined;
  }
  const elements = Array.from(readme.querySelectorAll("[id], a[name]"));
  const find = (name: string) =>
    elements.find((element) => element.id === name) ??
    elements.find(
      (element) =>
        element instanceof HTMLAnchorElement && element.name === name,
    );
  return find(fragment) ?? find(`user-content-${fragment}`);
}

export function ReadmeCard({
  ledgerId,
  path = "README.md",
  initialReadme,
  headingOffset = 0,
  collapse,
}: ReadmeCardProps) {
  const { t } = useTranslations();
  const { content, loading } = useLedgerReadme(ledgerId, initialReadme, path);
  const [expanded, setExpanded] = useState(false);
  // Only notes taller than the preview get the button.
  const [overflows, setOverflows] = useState(false);
  const body = useRef<HTMLDivElement>(null);
  const handledFragment = useRef<{
    ledgerId: string;
    path: string;
    hash: string;
  } | null>(null);
  const positionBeforeJump = useRef<{
    href: string;
    pane: HTMLElement;
    top: number;
    left: number;
  } | null>(null);
  const bodyId = useId();
  const collapsible = Boolean(collapse);
  const collapsed = collapsible && !expanded;

  const subscribeToHash = useCallback((notify: () => void) => {
    let restoreFrame = 0;
    const onHashChange = () => {
      cancelAnimationFrame(restoreFrame);
      notify();
      const { href } = window.location;
      const previous = positionBeforeJump.current;
      if (previous?.href !== href) return;
      // Native history restores the window. The Files and Overview panes
      // scroll independently, so restore the pane on the original entry.
      restoreFrame = requestAnimationFrame(() => {
        if (!body.current || !previous.pane.contains(body.current)) return;
        previous.pane.scrollTop = previous.top;
        previous.pane.scrollLeft = previous.left;
      });
    };
    window.addEventListener("hashchange", onHashChange);
    return () => {
      window.removeEventListener("hashchange", onHashChange);
      cancelAnimationFrame(restoreFrame);
    };
  }, []);
  const hash = useSyncExternalStore(
    subscribeToHash,
    () => window.location.hash,
    () => "",
  );

  useLayoutEffect(() => {
    const previous = handledFragment.current;
    if (
      previous?.ledgerId === ledgerId &&
      previous.path === path &&
      previous.hash === hash &&
      body.current
    ) {
      return;
    }
    const target = body.current && findReadmeFragment(body.current, hash);
    if (!target) {
      handledFragment.current = null;
      return;
    }
    if (collapsed) {
      const frame = requestAnimationFrame(() => setExpanded(true));
      return () => cancelAnimationFrame(frame);
    }
    handledFragment.current = { ledgerId, path, hash };
    target.scrollIntoView({ behavior: "instant", block: "start" });
  }, [collapsed, content, hash, ledgerId, loading, path]);

  useEffect(() => {
    const element = body.current;
    if (!collapsible || !element) return;
    const measure = () =>
      setOverflows(element.scrollHeight > element.clientHeight + 1);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [collapsible, content, expanded]);

  const displayName = path.split("/").pop() ?? path;
  const editLabel = t("common.edit");
  const header = (
    <div className="flex items-center justify-between px-4 py-2 border-b text-sm font-medium text-muted-foreground">
      <div className="flex items-center gap-2">
        <BookOpen className="h-4 w-4" />
        {displayName}
      </div>
      <LedgerWritePermission>
        <Button
          asChild
          variant="ghost"
          size="icon-sm"
          className="pointer-coarse:size-11"
        >
          <Link
            to="/ledger/$ledgerOwner/$ledgerName/files/blob/$branch/$"
            params={{
              ...decodeLedgerId(ledgerId),
              branch: "main",
              _splat: path,
            }}
            search={{ editMode: true }}
            title={editLabel}
            aria-label={editLabel}
          >
            <Pencil aria-hidden="true" className="h-3.5 w-3.5" />
          </Link>
        </Button>
      </LedgerWritePermission>
    </div>
  );

  const followFragment = (event: MouseEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || event.button !== 0) return;
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)
      return;
    if (!(event.target instanceof Element)) return;
    const link = event.target.closest("a");
    if (!link || link.hasAttribute("download")) return;
    if (link.target && link.target !== "_self") return;
    const href = link.getAttribute("href");
    if (!href || !findReadmeFragment(event.currentTarget, href)) return;
    if (!window.location.hash) {
      const pane = event.currentTarget.closest<HTMLElement>(
        '[data-main-scroll], [data-scroll-restoration-id="ledger-content"]',
      );
      if (pane) {
        positionBeforeJump.current = {
          href: window.location.href,
          pane,
          top: pane.scrollTop,
          left: pane.scrollLeft,
        };
      }
    }
    if (collapsed) {
      // Make the section visible before the browser scrolls to the fragment.
      flushSync(() => setExpanded(true));
    }
  };

  if (loading) {
    return (
      <Card className="gap-0 py-0">
        {header}
        <CardContent className="px-4 py-4">
          <ReadmeSkeleton />
        </CardContent>
      </Card>
    );
  }

  if (!content) return null;

  return (
    <Card className="gap-0 py-0">
      {header}
      <CardContent className="px-4 py-4">
        <div
          ref={body}
          id={bodyId}
          className={cn("relative", collapsed && "max-h-52 overflow-hidden")}
          onClick={followFragment}
        >
          <KeepServerMarkup pending={<ReadmeSkeleton />}>
            <ErrorBoundary fallback={<RouteChunkError />}>
              <MarkdownRenderer
                content={content}
                headingOffset={headingOffset}
                source={{ ledgerId, path }}
              />
            </ErrorBoundary>
          </KeepServerMarkup>
          {collapsed && overflows && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-card to-transparent"
            />
          )}
        </div>
        {collapse && (overflows || expanded) && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="mt-2 -ml-2"
            aria-expanded={expanded}
            aria-controls={bodyId}
            onClick={() => setExpanded((open) => !open)}
          >
            {expanded ? collapse.less : collapse.more}
            {expanded ? <ChevronUp /> : <ChevronDown />}
          </Button>
        )}
      </CardContent>
    </Card>
  );
}
