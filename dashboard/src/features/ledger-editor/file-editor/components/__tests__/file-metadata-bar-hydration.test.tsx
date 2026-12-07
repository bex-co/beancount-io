import { act, waitFor } from "@testing-library/react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { GetLedgerFileQuery } from "@/graphql/definitions";
import { createLocalization } from "@/i18n/init";
import { LocalizationProvider } from "@/i18n/provider";
import { FileMetadataBar } from "../non-text-file-views";

vi.unmock("@/common/hooks/use-translations");
vi.unmock("react-i18next");
vi.mock("@tanstack/react-router", () => ({
  useParams: () => ({ ledgerOwner: "alice", ledgerName: "books" }),
  Link: ({ children }: { children: React.ReactNode }) => (
    <a href="#commit">{children}</a>
  ),
}));

const file: NonNullable<GetLedgerFileQuery["getLedgerFile"]> = {
  __typename: "LedgerFileContent",
  name: "receipt.pdf",
  path: "documents/receipt.pdf",
  sha: "synthetic-blob",
  size: 2048,
  type: "file",
  encoding: "base64",
  content: "",
  lastCommitSha: "0640cc12d4e5f6a7b8c90123456789abcdef0123",
  lastAuthorDate: null,
  lastCommitterDate: "2026-08-19T05:59:00Z",
};

/**
 * Real server render in UTC, then real hydration in the reader's zone
 * (w5/1218): the footer under a binary or text file names the last commit's
 * time. 05:59 UTC on 19 August is 23:59 on 18 August in Mexico City.
 */
const originalTz = process.env.TZ;
afterEach(() => {
  process.env.TZ = originalTz;
  document.body.innerHTML = "";
});

const view = () => (
  <LocalizationProvider localization={createLocalization()}>
    <FileMetadataBar fileContent={file} />
  </LocalizationProvider>
);

async function serverThenHydrate(zone: string) {
  process.env.TZ = "UTC";
  const container = document.createElement("div");
  document.body.appendChild(container);
  container.innerHTML = renderToString(view());
  const date = [...container.querySelectorAll("span")].find((span) =>
    span.textContent?.includes("2026"),
  )!;
  const serverText = date.textContent;

  process.env.TZ = zone;
  const recoverable = vi.fn();
  await act(async () => {
    hydrateRoot(container, view(), { onRecoverableError: recoverable });
  });
  return { date, serverText, recoverable };
}

describe("FileMetadataBar hydration", () => {
  it("keeps the server's time and then names it in the reader's zone", async () => {
    const h = await serverThenHydrate("America/Mexico_City");

    expect(h.serverText).toBe("Aug 19, 2026, 05:59 AM");
    expect(h.recoverable).not.toHaveBeenCalled();
    expect(h.date.isConnected).toBe(true);
    await waitFor(() =>
      expect(h.date.textContent).toBe("Aug 18, 2026, 11:59 PM"),
    );
  });

  it("leaves a UTC reader's time as the server rendered it", async () => {
    const h = await serverThenHydrate("UTC");

    await act(async () => {});
    expect(h.date.textContent).toBe("Aug 19, 2026, 05:59 AM");
    expect(h.recoverable).not.toHaveBeenCalled();
    expect(h.date.isConnected).toBe(true);
  });
});
