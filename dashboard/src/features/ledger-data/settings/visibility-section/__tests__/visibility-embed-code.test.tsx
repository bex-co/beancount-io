import type { ReactNode } from "react";
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { VisibilitySection } from "../index";

vi.mock("@/common/hooks/use-translations", () => ({
  useTranslations: () => ({ t: (key: string) => key }),
}));

vi.mock("@/common/lib/errors/error-message", () => ({
  useErrorMessage: () => (err: unknown) => String(err),
}));

vi.mock("sonner", () => ({
  toast: { error: vi.fn(), success: vi.fn() },
}));

vi.mock("@apollo/client/react", () => ({
  useMutation: () => [vi.fn(), { loading: false }],
}));

vi.mock("@/common/components/ledger-permission/admin", () => ({
  LedgerAdminPermission: ({ children }: { children: ReactNode }) => (
    <>{children}</>
  ),
}));

vi.mock("@/common/hooks/use-ledger-permission", () => ({
  useLedgerPermission: () => ({ isAdmin: true, canWrite: true, canRead: true }),
}));

const publicLedger = {
  id: "ledger-1",
  name: "example",
  fullName: "open_ledger/example",
  private: false,
} as const;

const shareableUrl = "https://beancount.io/ledger/open_ledger/example";

// Parses the code the owner copies, the way a host page would receive it.
function renderEmbedSnippet() {
  render(
    <VisibilitySection ledger={publicLedger as never} ledgerId="ledger-1" />,
  );
  const code = (
    screen.getByLabelText("page.settings.embedCode") as HTMLTextAreaElement
  ).value;
  const host = document.createElement("div");
  host.innerHTML = code;
  const iframe = host.querySelector("iframe");
  const link = host.querySelector("a");
  if (!iframe || !link) throw new Error(`embed code lacks a frame or link`);
  return { host, iframe, link };
}

const isOutOfFlow = (el: HTMLElement) =>
  el.style.position === "absolute" || el.style.position === "fixed";

describe("VisibilitySection embed code (w5/1245)", () => {
  beforeEach(() => {
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { origin: "https://beancount.io" },
    });
  });

  it("puts the attribution link below the frame, never over it", () => {
    const { host, iframe, link } = renderEmbedSnippet();

    // The frame is absolutely positioned inside its 4:3 box; the link must
    // not share that box, or it is drawn over the embedded sidebar footer.
    const frameBox = iframe.parentElement!;
    expect(frameBox.style.position).toBe("relative");
    expect(frameBox.style.paddingBottom).toBe("75%");
    expect(frameBox.contains(link)).toBe(false);

    // The link and every wrapper around it stay in normal flow.
    for (
      let el: HTMLElement | null = link;
      el && el !== host;
      el = el.parentElement
    ) {
      expect(isOutOfFlow(el)).toBe(false);
    }

    // It follows the frame in document order, so it renders beneath it.
    expect(
      iframe.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("keeps the frame's scale, size, title and lazy loading and the link's target", () => {
    const { iframe, link } = renderEmbedSnippet();

    expect(iframe.getAttribute("src")).toBe(shareableUrl);
    expect(iframe.getAttribute("title")).toBe("example");
    expect(iframe.getAttribute("loading")).toBe("lazy");
    expect(iframe.getAttribute("style")).toContain("transform: scale(0.6)");
    expect(iframe.style.width).toBe("166.667%");
    expect(iframe.style.height).toBe("166.667%");

    expect(link.getAttribute("href")).toBe(shareableUrl);
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    expect(link.textContent?.trim()).toBe("page.settings.embedViewOnBeancount");
  });

  it("delegates clipboard writing to the embedded ledger", () => {
    const { iframe } = renderEmbedSnippet();

    expect(iframe.getAttribute("allow")).toBe("clipboard-write");
  });
});
