/**
 * The agent refuses a turn for a file it sends and says which and why. Driven
 * through the real page, chat client, transport and English copy; the network
 * is a stub that answers as backend-v2's agent route does.
 */
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { formatDateTime } from "@/common/lib/format";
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
const refuseFile = (
  reasonCode: string,
  filename?: string,
  metadata: Record<string, unknown> = {},
) =>
  refuse(400, "BAD_USER_INPUT", {
    field: "messages",
    reasonCode,
    filename,
    hint: "The server's own hint",
    ...metadata,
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

type User = ReturnType<typeof userEvent.setup>;

const attach = (user: User, name: string, type = "text/csv") =>
  user.upload(
    document.querySelector<HTMLInputElement>('input[type="file"]')!,
    new File(["date,amount\n"], name, { type }),
  );

/** Opens the page and sends `question`, with no file. */
async function sendFirst(question: string) {
  const user = userEvent.setup();
  render(<AgentPageImpl />);
  await user.type(composer(), `${question}{Enter}`);
  return { user };
}

/** Attaches `name`, types `question` if any, and sends them. */
async function send(name: string, question?: string) {
  const user = userEvent.setup();
  render(<AgentPageImpl />);
  await attach(user, name);
  if (question) await user.type(composer(), question);
  return { user, alert: await submitRefused(user) };
}

const ask = () => screen.getByRole("button", { name: "Ask" });

/** Sends what the composer holds, and answers the refusal it is met with. */
async function submitRefused(user: User) {
  await waitFor(() => expect(ask()).toBeEnabled());
  await user.click(ask());
  return screen.findByRole("alert");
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

describe("a text file that needs more AI tokens than are left this month", () => {
  const RENEWS = "2027-01-01T00:00:00.000Z";
  const refuseOverAllowance = (limitBytes: number) =>
    refuseFile("ATTACHMENT_OVER_ALLOWANCE", "bank.csv", {
      limitBytes,
      blockedUntil: RENEWS,
    });
  const chip = (name = "bank.csv") =>
    screen.queryByRole("button", { name: `Remove ${name}` });
  /** The messages of the `n`th request (from 0), as JSON. */
  const sent = (n: number) =>
    JSON.stringify(
      JSON.parse(String(fetchMock.mock.calls[n][1]?.body)).messages,
    );

  it("is named with the size that fits and when the tokens renew", async () => {
    refuseOverAllowance(57 * 1024);

    const { alert } = await send("bank.csv", "Import this");

    expect(alert.textContent).toContain(
      `\u2068bank.csv\u2069 could not be attached. The file needs more AI tokens than you have left this month. Attach at most 57 KB of text files, or wait until your tokens renew on ${formatDateTime(RENEWS)}.`,
    );
    expect(tryAgain()).toBeNull();
  });

  it("is told to go without it when no text file fits", async () => {
    refuseOverAllowance(0);

    const { alert } = await send("bank.csv", "Import this");

    expect(alert).toHaveTextContent(
      `Send your question without it, or wait until your tokens renew on ${formatDateTime(RENEWS)}.`,
    );
    expect(alert).not.toHaveTextContent("0 B");
  });

  it("goes back to the composer with the question, and out of the conversation", async () => {
    refuseOverAllowance(57 * 1024);
    const { user } = await send("bank.csv", "Import this");

    expect(composer()).toHaveValue("Import this");
    expect(chip()).toBeVisible();
    expect(ask()).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Restore prompt" })).toBeNull();

    await user.click(chip()!);
    answer();
    await user.click(ask());

    expect(await screen.findByText("Hello.")).toBeVisible();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(sent(1)).toContain("Import this");
    expect(sent(1).match(/Import this/g)).toHaveLength(1);
    expect(sent(1)).not.toContain("bank.csv");
  });

  it("is sent again as it is when the user asks to", async () => {
    refuseOverAllowance(57 * 1024);
    const { user } = await send("bank.csv", "Import this");
    answer();

    await user.click(ask());

    expect(await screen.findByText("Hello.")).toBeVisible();
    expect(sent(1).match(/"type":"file"/g)).toHaveLength(1);
    expect(sent(1)).toContain("https://files.test/tmp/usr_alice/bank.csv");
  });

  it("leaves the conversation before it as it was", async () => {
    answer();
    const { user } = await sendFirst("Hi");
    expect(await screen.findByText("Hello.")).toBeVisible();
    refuseOverAllowance(0);

    await attach(user, "bank.csv");
    await user.type(composer(), "Import this");
    await submitRefused(user);

    expect(screen.getByText("Hi")).toBeVisible();
    expect(screen.getByText("Hello.")).toBeVisible();
    expect(composer()).toHaveValue("Import this");
    expect(chip()).toBeVisible();
    expect(screen.queryByRole("button", { name: "Restore prompt" })).toBeNull();
  });

  it("leaves the box empty when only files were sent, and keeps every one of them", async () => {
    vi.spyOn(URL, "createObjectURL").mockImplementation(
      (file) => `blob:${(file as File).name}`,
    );
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    refuseOverAllowance(57 * 1024);
    const user = userEvent.setup();
    render(<AgentPageImpl />);
    await attach(user, "bank.csv");
    await attach(user, "receipt.png", "image/png");
    await submitRefused(user);

    expect(composer()).toHaveValue("");
    expect(chip()).toBeVisible();
    const image = chip("receipt.png")!.parentElement!;
    expect(within(image).getByRole("presentation")).toHaveAttribute(
      "src",
      "blob:receipt.png",
    );
    expect(ask()).toBeEnabled();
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
