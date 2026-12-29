/**
 * The agent refuses a turn for a file it sends and says which and why. Driven
 * through the real page, chat client, transport and English copy; the network
 * is a stub that answers as backend-v2's agent route does.
 */
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AgentPageImpl } from "../page";

vi.mock("@tanstack/react-router", () => ({
  Link: () => null,
  useBlocker: () => ({ status: "idle" }),
  useLocation: () => "/ledger/alice/books/ask",
  useNavigate: () => vi.fn(),
  useParams: () => ({ ledgerOwner: "alice", ledgerName: "books" }),
  useSearch: () => ({}),
}));
vi.mock("@apollo/client/react", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useApolloClient: () => ({}),
}));
vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({ ledgerDisplayName: "books" }),
}));
vi.mock("@/common/hooks/use-ledger-permission", () => ({
  useLedgerPermission: () => ({ canWrite: true }),
}));
vi.mock("@/common/hooks/use-auth-status", () => ({
  useAuthStatus: () => "signed-in",
}));
vi.mock("@/common/analytics", () => ({ track: vi.fn() }));
vi.mock("@/common/components/ai-cfo-upgrade-panel", () => ({
  AiCfoUpgradePanel: () => null,
}));
vi.mock("@/common/hooks/use-temp-asset-upload", () => ({
  useTempAssetUpload: () => ({
    uploadFile: async (file: File) => ({
      objectKey: `tmp/usr_alice/${file.name}`,
    }),
  }),
}));
vi.mock("../use-temp-asset-download-url", () => ({
  useTempAssetDownloadUrl: () => ({
    fetchDownloadUrl: async (key: string) => `https://files.test/${key}`,
  }),
}));

const fetchMock = vi.fn<typeof fetch>();
beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  fetchMock.mockReset();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const refuse = (
  status: number,
  code: string,
  metadata: Record<string, unknown>,
) =>
  fetchMock.mockResolvedValueOnce(
    new Response(
      JSON.stringify({
        ok: false,
        error: { code, message: "The server's own words", metadata },
      }),
      { status, headers: { "content-type": "application/json" } },
    ),
  );
const refuseFile = (reasonCode: string, filename?: string) =>
  refuse(400, "BAD_USER_INPUT", {
    field: "messages",
    reasonCode,
    filename,
    hint: "The server's own hint",
  });
const answer = () =>
  fetchMock.mockResolvedValueOnce(
    new Response(
      [
        { type: "start" },
        { type: "text-start", id: "t" },
        { type: "text-delta", id: "t", delta: "Hello." },
        { type: "text-end", id: "t" },
        { type: "finish", finishReason: "stop" },
      ]
        .map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`)
        .join(""),
      { headers: { "content-type": "text/event-stream" } },
    ),
  );

const composer = () =>
  screen.getByPlaceholderText(
    "Ask about your ledger, or attach a receipt or statement…",
  );

/** Attaches `name`, types `question` if any, and sends them. */
async function send(name: string, question?: string) {
  const user = userEvent.setup();
  render(<AgentPageImpl />);
  await user.upload(
    document.querySelector<HTMLInputElement>('input[type="file"]')!,
    new File(["date,amount\n"], name, { type: "text/csv" }),
  );
  if (question) await user.type(composer(), question);
  const ask = screen.getByRole("button", { name: "Ask" });
  await waitFor(() => expect(ask).toBeEnabled());
  await user.click(ask);
  return { user, alert: await screen.findByRole("alert") };
}

const tryAgain = () => screen.queryByRole("button", { name: "Try Again" });

describe("a file the agent refuses", () => {
  it.each([
    [
      "ATTACHMENT_GONE",
      "The upload is no longer available. Attach the file again.",
    ],
    [
      "ATTACHMENT_NOT_OWNED",
      "The upload is no longer available. Attach the file again.",
    ],
    [
      "ATTACHMENTS_TOO_LARGE",
      "CSV, OFX, and other text files in one message can be up to 20 MB together. Attach fewer files, or export a shorter date range.",
    ],
    [
      "ATTACHMENT_UNDECODABLE",
      "The file's text encoding can't be read. Save the file as UTF-8, then attach it again.",
    ],
    [
      "ATTACHMENT_UNREADABLE",
      "This file type can't be read. Attach a PDF, CSV, OFX, JPEG, PNG, GIF, or WebP file. Save a spreadsheet as CSV, or any other image as JPEG or PNG, first.",
    ],
  ])("is named with its reason: %s", async (reasonCode, reason) => {
    refuseFile(reasonCode, "bank.csv");

    const { alert } = await send("bank.csv", "Import this");

    expect(alert.textContent).toContain(
      `\u2068bank.csv\u2069 could not be attached. ${reason}`,
    );
    expect(alert).not.toHaveTextContent("The server's own");
    expect(tryAgain()).toBeNull();
  });

  it("is told the server's own limit, when the refusal has it", async () => {
    refuse(400, "BAD_USER_INPUT", {
      reasonCode: "ATTACHMENTS_TOO_LARGE",
      filename: "bank.csv",
      limitBytes: 1024 * 1024,
    });

    const { alert } = await send("bank.csv", "Import this");

    expect(alert).toHaveTextContent("can be up to 1 MB together.");
  });

  it("has its name shown as text, whatever it holds", async () => {
    const name = "<b>x</b> $t(common.cancel) \u05d0.csv";
    refuseFile("ATTACHMENT_GONE", name);

    const { alert } = await send("bank.csv");

    expect(alert.textContent).toContain(
      `\u2068${name}\u2069 could not be attached. The upload`,
    );
    expect(alert.querySelector("b")).toBeNull();
  });

  it("is called an attachment when the refusal does not name it", async () => {
    refuseFile("ATTACHMENT_GONE");

    const { alert } = await send("bank.csv");

    expect(alert.textContent).toContain(
      "\u2068attachment\u2069 could not be attached. The upload",
    );
  });

  it("leaves the conversation open for the next message", async () => {
    refuseFile("ATTACHMENT_UNDECODABLE", "bank.csv");
    const { user } = await send("bank.csv", "Import this");
    answer();

    await user.type(composer(), "Never mind. Hello?{Enter}");

    expect(await screen.findByText("Hello.")).toBeVisible();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("Restore prompt after a refused file", () => {
  it("brings back what was typed", async () => {
    refuseFile("ATTACHMENT_GONE", "bank.csv");
    const { user } = await send("bank.csv", "Import this");

    await user.click(screen.getByRole("button", { name: "Restore prompt" }));

    expect(composer()).toHaveValue("Import this");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("leaves the box empty when only the file was sent", async () => {
    refuseFile("ATTACHMENT_GONE", "bank.csv");
    const { user } = await send("bank.csv");

    await user.click(screen.getByRole("button", { name: "Restore prompt" }));

    expect(composer()).toHaveValue("");
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("any other failure of a turn with a file", () => {
  it.each([
    ["storage failing", 503, "SERVICE_UNAVAILABLE", {}],
    ["bad input with no reason", 400, "BAD_USER_INPUT", { field: "messages" }],
    [
      "a reason this page does not know",
      400,
      "BAD_USER_INPUT",
      { reasonCode: "ATTACHMENT_CURSED", filename: "bank.csv" },
    ],
  ])("keeps the general words: %s", async (_name, status, code, metadata) => {
    refuse(status, code, metadata);

    const { alert } = await send("bank.csv");

    expect(alert).toHaveTextContent("Something went wrong. Please try again.");
    expect(tryAgain()).toBeNull();
  });

  it("offers Try Again for a lost connection, which sends the file again", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const { user, alert } = await send("bank.csv");
    expect(alert).not.toHaveTextContent("could not be attached");
    answer();

    await act(() => user.click(tryAgain()!));

    expect(await screen.findByText("Hello.")).toBeVisible();
    expect(String(fetchMock.mock.calls[1][1]?.body)).toContain(
      "https://files.test/tmp/usr_alice/bank.csv",
    );
  });
});
