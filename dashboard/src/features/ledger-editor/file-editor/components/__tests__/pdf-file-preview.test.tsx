import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GetLedgerFileQuery } from "@/graphql/definitions";
import { PDFFileView } from "../non-text-file-views";

vi.mock("../../../shared/components/ledger-file-breadcrumb", () => ({
  default: ({ path }: { path: string }) => <span>{path}</span>,
}));
vi.mock("@/common/hooks/use-is-authenticated", () => ({
  useIsAuthenticated: () => true,
}));
vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({
    ledgerData: { permissions: { pull: true, push: true } },
  }),
}));

const file = (
  name: string,
  content: string,
): NonNullable<GetLedgerFileQuery["getLedgerFile"]> => ({
  __typename: "LedgerFileContent",
  name,
  path: name,
  sha: "synthetic",
  size: content.length,
  type: "file",
  encoding: "base64",
  content,
  lastCommitSha: null,
  lastAuthorDate: null,
  lastCommitterDate: null,
});

const view = (content: string, name = "receipt.pdf") => (
  <PDFFileView
    filePath={name}
    fileContent={file(name, content)}
    onDelete={vi.fn()}
  />
);

const PDF = "%PDF-1.4\n%synthetic receipt\n%%EOF\n";
const OTHER_PDF = "%PDF-1.7\n%another synthetic receipt\n%%EOF\n";

// jsdom's Blob has no text(); read it the way the browser could.
const readText = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob);
  });

const originalUrlMethods = new Map(
  ["createObjectURL", "revokeObjectURL"].map(
    (name) => [name, Object.getOwnPropertyDescriptor(URL, name)] as const,
  ),
);
let blobs: Blob[];
let created: string[];
let createObjectURL: ReturnType<typeof vi.fn>;
let revokeObjectURL: ReturnType<typeof vi.fn>;

beforeEach(() => {
  blobs = [];
  created = [];
  createObjectURL = vi.fn((blob: Blob) => {
    blobs.push(blob);
    const url = `blob:http://localhost/pdf-${blobs.length}`;
    created.push(url);
    return url;
  });
  revokeObjectURL = vi.fn();
  for (const [name, value] of [
    ["createObjectURL", createObjectURL],
    ["revokeObjectURL", revokeObjectURL],
  ] as const) {
    Object.defineProperty(URL, name, {
      configurable: true,
      writable: true,
      value,
    });
  }
});

afterEach(() => {
  originalUrlMethods.forEach((descriptor, name) => {
    if (descriptor) Object.defineProperty(URL, name, descriptor);
    else Reflect.deleteProperty(URL, name);
  });
});

/**
 * Chromium does not load a frame from a URL over 2 MiB, so the PDF is shown
 * from an object URL rather than a data: URL (w5/1281).
 */
describe("PDFFileView", () => {
  it("frames the PDF from an object URL of its decoded bytes", async () => {
    render(view(btoa(PDF)));

    const frame = await screen.findByTitle("receipt.pdf");
    expect(frame.tagName).toBe("IFRAME");
    expect(frame.getAttribute("src")).not.toMatch(/^data:/);
    expect(frame.getAttribute("src")).toBe("blob:http://localhost/pdf-1");
    expect(blobs).toHaveLength(1);
    expect(blobs[0].type).toBe("application/pdf");
    expect(await readText(blobs[0])).toBe(PDF);
  });

  it("types the bytes as a PDF even when they are HTML", async () => {
    const html = "<html><script>parent.document.title='x'</script></html>";
    render(view(btoa(html)));

    await screen.findByTitle("receipt.pdf");
    expect(blobs[0].type).toBe("application/pdf");
    expect(await readText(blobs[0])).toBe(html);
  });

  it("keeps the URL for the same content, and revokes it for new content and on unmount", async () => {
    const { rerender, unmount } = render(view(btoa(PDF)));
    await screen.findByTitle("receipt.pdf");

    // A refetch returns a new file object with the same content.
    rerender(view(btoa(PDF)));
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(revokeObjectURL).not.toHaveBeenCalled();
    expect(screen.getByTitle("receipt.pdf")).toHaveAttribute("src", created[0]);

    rerender(view(btoa(OTHER_PDF)));
    expect(createObjectURL).toHaveBeenCalledTimes(2);
    expect(revokeObjectURL).toHaveBeenCalledWith(created[0]);
    expect(screen.getByTitle("receipt.pdf")).toHaveAttribute("src", created[1]);
    expect(await readText(blobs[1])).toBe(OTHER_PDF);

    unmount();
    expect(revokeObjectURL).toHaveBeenCalledTimes(2);
    expect(revokeObjectURL).toHaveBeenLastCalledWith(created[1]);
  });

  it("says the preview is unavailable when the content is not base64, and keeps the actions", async () => {
    render(view("not base64!"));

    expect(
      await screen.findByText("This file type is not supported for preview"),
    ).toBeInTheDocument();
    expect(screen.queryByTitle("receipt.pdf")).toBeNull();
    expect(createObjectURL).not.toHaveBeenCalled();
    expect(
      screen.getByRole("button", { name: "More actions" }),
    ).toBeInTheDocument();
  });

  it("keeps the empty-file message", () => {
    render(view(""));
    expect(screen.getByText("File content is empty")).toBeInTheDocument();
    expect(createObjectURL).not.toHaveBeenCalled();
  });
});
