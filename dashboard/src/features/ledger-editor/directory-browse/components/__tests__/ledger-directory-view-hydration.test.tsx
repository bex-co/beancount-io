import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  RouterContextProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GetLedgerDirContentDocument } from "@/graphql/definitions";
import { createLocalization } from "@/i18n/init";
import { LocalizationProvider } from "@/i18n/provider";
import LedgerDirectoryView from "../ledger-directory-view";

vi.unmock("@/common/hooks/use-translations");
vi.unmock("react-i18next");

const entries = [
  {
    __typename: "LedgerFileContent" as const,
    name: "main.bean",
    path: "main.bean",
    type: "file",
    sha: "synthetic-main",
    size: 42,
    encoding: "base64",
    content: null,
    lastCommitSha: null,
    lastAuthorDate: null,
    lastCommitterDate: "2026-08-19T05:59:00Z",
  },
  {
    __typename: "LedgerFileContent" as const,
    name: "prices.bean",
    path: "prices.bean",
    type: "file",
    sha: "synthetic-prices",
    size: 7,
    encoding: "base64",
    content: null,
    lastCommitSha: null,
    lastAuthorDate: null,
    lastCommitterDate: "2026-07-14T01:18:00Z",
  },
];

// The folder as the route loader leaves it in the cache for both passes; the
// errors read has nothing to count.
vi.mock("@apollo/client/react", () => ({
  useQuery: (document: unknown) =>
    document === GetLedgerDirContentDocument
      ? { data: { getLedgerDirContent: entries }, loading: false }
      : { data: undefined, loading: false },
}));
vi.mock("@/common/components/ledger-permission/write", () => ({
  LedgerWritePermission: ({ children }: { children: React.ReactNode }) =>
    children,
}));
vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({
    ledgerData: {
      httpUrl: "https://example.test/alice/books.git",
      sshUrl: null,
    },
  }),
}));
vi.mock("@/common/components/authenticated", () => ({
  Authenticated: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("../../../shared/components/ledger-file-breadcrumb", () => ({
  default: () => <span>Files</span>,
}));

/**
 * Real server render in UTC, then real hydration in the reader's zone
 * (w5/1218). 05:59 UTC on 19 August is 23:59 on 18 August in Mexico City.
 */
const originalTz = process.env.TZ;
afterEach(() => {
  process.env.TZ = originalTz;
});

const prefix = "/ledger/alice/books";

async function directoryView(
  currentPath = "",
  variant: "page" | "pane" = "page",
) {
  const root = createRootRoute();
  const ledger = createRoute({
    getParentRoute: () => root,
    path: "/ledger/$ledgerOwner/$ledgerName",
  });
  const pages = [
    "/files/tree/$branch/$",
    "/files/blob/$branch/$",
    "/files/new/$branch/$",
    "/files/upload/$branch/$",
    "/commits",
  ].map((path) => createRoute({ getParentRoute: () => ledger, path }));
  const router = createRouter({
    routeTree: root.addChildren([ledger.addChildren(pages)]),
    history: createMemoryHistory({
      initialEntries: [prefix + "/files/tree/main"],
    }),
    isServer: false,
  });
  await router.load();
  return (
    <RouterContextProvider router={router}>
      <LocalizationProvider localization={createLocalization()}>
        <LedgerDirectoryView
          ledgerId="alice/books"
          currentPath={currentPath}
          variant={variant}
        />
      </LocalizationProvider>
    </RouterContextProvider>
  );
}

async function serverThenHydrate(zone: string) {
  process.env.TZ = "UTC";
  const view = await directoryView();
  const container = document.createElement("div");
  document.body.appendChild(container);
  container.innerHTML = renderToString(view);
  const times = [...container.querySelectorAll("time")];
  const rows = [...container.querySelectorAll("li")];
  const serverTexts = times.map((time) => time.textContent);

  process.env.TZ = zone;
  const recoverable = vi.fn();
  render(view, { container, hydrate: true, onRecoverableError: recoverable });
  return { container, times, rows, serverTexts, recoverable };
}

const inZone = (iso: string, timeZone?: string) =>
  new Date(iso).toLocaleDateString("en", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone,
  });

describe("LedgerDirectoryView hydration", () => {
  it.each(["page", "pane"] as const)(
    "serves native navigation and opens Git Clone on the first activation in the %s",
    async (variant) => {
      const user = userEvent.setup();
      const ui = await directoryView("imports/2026 Q4", variant);
      const container = document.createElement("div");
      container.innerHTML = renderToString(ui);
      const view = within(container);
      const destinations = [
        ["Create File", "/files/new/main/imports/2026%20Q4"],
        ["Upload Files", "/files/upload/main/imports/2026%20Q4"],
        ["Version History", "/commits"],
        ...(variant === "page" ? [["Back", "/files/tree/main/imports"]] : []),
      ];
      const expectLinks = () => {
        for (const [name, path] of destinations) {
          expect
            .soft(view.queryByRole("link", { name }))
            .toHaveAttribute("href", prefix + path);
        }
      };
      expectLinks();
      const clone = view.getByRole("button", { name: "Git Clone" });
      expect.soft(clone).toBeDisabled();
      expect(clone).toHaveAttribute("aria-expanded", "false");

      const onRecoverableError = vi.fn();
      document.body.appendChild(container);
      render(ui, { container, hydrate: true, onRecoverableError });
      expectLinks();
      expect(clone).toBeEnabled();
      await user.click(clone);
      expect(
        screen.getByRole("dialog", { name: "Clone Repository" }),
      ).toBeVisible();
      expect(onRecoverableError).not.toHaveBeenCalled();
    },
  );

  it("keeps the server's rows and then names each time in the reader's zone", async () => {
    const h = await serverThenHydrate("America/Mexico_City");

    expect(h.serverTexts).toEqual([
      "Aug 19, 2026, 05:59 AM",
      "Jul 14, 2026, 01:18 AM",
    ]);
    expect(h.recoverable).not.toHaveBeenCalled();
    h.rows.forEach((row) => expect(row.isConnected).toBe(true));
    await waitFor(() =>
      expect(h.times[0]!.textContent).toBe("Aug 18, 2026, 11:59 PM"),
    );
    expect(h.times[1]!.textContent).toBe("Jul 13, 2026, 07:18 PM");
    expect([...h.container.querySelectorAll("time")]).toEqual(h.times);
    h.times.forEach((time, i) =>
      expect(time.getAttribute("datetime")).toBe(entries[i]!.lastCommitterDate),
    );
  });

  it.each(["Asia/Tokyo", "Europe/Berlin"])(
    "hydrates without a mismatch in %s",
    async (zone) => {
      const h = await serverThenHydrate(zone);

      expect(h.recoverable).not.toHaveBeenCalled();
      h.rows.forEach((row) => expect(row.isConnected).toBe(true));
      await waitFor(() =>
        expect(h.times[0]!.textContent).toBe(
          inZone(entries[0]!.lastCommitterDate, zone),
        ),
      );
    },
  );

  it("leaves a UTC reader's times as the server rendered them", async () => {
    const h = await serverThenHydrate("UTC");

    await act(async () => {});
    expect(h.times.map((time) => time.textContent)).toEqual(h.serverTexts);
    expect(h.serverTexts[0]).toBe(inZone(entries[0]!.lastCommitterDate, "UTC"));
    expect(h.recoverable).not.toHaveBeenCalled();
    h.rows.forEach((row) => expect(row.isConnected).toBe(true));
  });
});
