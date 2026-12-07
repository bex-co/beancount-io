import { act, waitFor } from "@testing-library/react";
import { hydrateRoot } from "react-dom/client";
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
vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => vi.fn(),
  Link: ({
    children,
    className,
  }: {
    children: React.ReactNode;
    className?: string;
  }) => (
    <a href="#entry" className={className}>
      {children}
    </a>
  ),
}));
vi.mock("@/common/hooks/use-file-navigate", () => ({
  useFileNavigate: () => vi.fn(),
}));
vi.mock("@/common/components/ledger-permission/write", () => ({
  LedgerWritePermission: () => null,
}));
vi.mock("../ledger-clone-url-menu", () => ({ default: () => null }));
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
  document.body.innerHTML = "";
});

const view = () => (
  <LocalizationProvider localization={createLocalization()}>
    <LedgerDirectoryView ledgerId="synthetic-ledger" currentPath="" />
  </LocalizationProvider>
);

async function serverThenHydrate(zone: string) {
  process.env.TZ = "UTC";
  const container = document.createElement("div");
  document.body.appendChild(container);
  container.innerHTML = renderToString(view());
  const times = [...container.querySelectorAll("time")];
  const rows = [...container.querySelectorAll("li")];
  const serverTexts = times.map((time) => time.textContent);

  process.env.TZ = zone;
  const recoverable = vi.fn();
  await act(async () => {
    hydrateRoot(container, view(), { onRecoverableError: recoverable });
  });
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
