/**
 * Sending a message with files: each file is uploaded, then asked for by its
 * own download link, and the message goes out once with every link in the
 * files' order. Driven through the real page, chat client, transport, hooks
 * and Apollo client; only the network answers from here.
 */
import { ApolloClient, ApolloLink, InMemoryCache } from "@apollo/client";
import { ApolloProvider } from "@apollo/client/react";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { GraphQLError } from "graphql";
import { Observable } from "rxjs";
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

type Answer = { data: Record<string, unknown> } | { errors: GraphQLError[] };

/** The download links asked for and not answered yet, by the file's key. */
const asked = new Map<string, (answer: Answer | Error) => void>();
const keyOf = (name: string) => `tmp/usr_alice/${name}`;
const linkOf = (name: string) => `https://files.test/${keyOf(name)}?signed`;

/** The GraphQL API: uploads are allowed at once, links wait for the test. */
const api = new ApolloLink(
  ({ operationName, variables }) =>
    new Observable<Answer>((observer) => {
      const answer = (result: Answer | Error) => {
        if (result instanceof Error) return observer.error(result);
        observer.next(result);
        observer.complete();
      };
      if (operationName === "GenerateTempAssetUploadUrl") {
        answer({
          data: {
            generateTempAssetUploadUrl: {
              __typename: "TempAssetUploadUrl",
              objectKey: keyOf(variables.filename),
              uploadUrl: `https://files.test/put/${variables.filename}`,
              expiresIn: 300,
            },
          },
        });
      } else if (operationName === "GenerateTempAssetDownloadUrl") {
        asked.set(variables.objectKey, answer);
      }
    }),
);

const link = (name: string): Answer => ({
  data: {
    generateTempAssetDownloadUrl: {
      __typename: "TempAssetDownloadUrl",
      downloadUrl: linkOf(name),
      expiresIn: 300,
    },
  },
});

/** Answers the link of `name`, once the page has asked for it. */
async function answerLink(name: string, answer: Answer | Error = link(name)) {
  await waitFor(() => expect(asked.has(keyOf(name))).toBe(true));
  await act(async () => {
    asked.get(keyOf(name))!(answer);
    asked.delete(keyOf(name));
  });
}

const agent = vi.fn<(body: string) => void>();
beforeEach(() => {
  vi.stubGlobal("fetch", async (url: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === "PUT") return new Response();
    expect(String(url)).toMatch(/agent$/);
    agent(String(init?.body));
    return new Response(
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
    );
  });
});
afterEach(() => {
  asked.clear();
  agent.mockReset();
  vi.unstubAllGlobals();
});

/** The parts of the last message of the `n`th request (from 0). */
const sentParts = (n = 0) =>
  JSON.parse(agent.mock.calls[n][0]).messages.at(-1).parts;
const expectedParts = (question: string, names: string[]) => [
  { type: "text", text: question },
  ...names.map((name) => ({
    type: "file",
    mediaType: "text/csv",
    filename: name,
    url: linkOf(name),
  })),
  ...names.map((name) => ({
    type: "data-file-upload",
    data: { objectKey: keyOf(name), filename: name },
  })),
];

const QUESTION = "Import these";
const composer = () =>
  screen.getByPlaceholderText<HTMLTextAreaElement>(
    "Ask about your ledger, or attach a receipt or statement…",
  );
const ask = () => screen.getByRole("button", { name: "Ask" });
const chip = (name: string) =>
  screen.queryByRole("button", { name: `Remove ${name}` });

type User = ReturnType<typeof userEvent.setup>;

/** Attaches `names` in one go, and waits for their uploads. */
async function attach(user: User, names: string[]) {
  await user.upload(
    document.querySelector<HTMLInputElement>('input[type="file"]')!,
    names.map(
      (name) => new File(["date,amount\n"], name, { type: "text/csv" }),
    ),
  );
  await waitFor(() => expect(ask()).toBeEnabled());
}

/** Opens the page, attaches `names` and types the question. */
async function compose(names: string[]) {
  const user = userEvent.setup();
  const client = new ApolloClient({ link: api, cache: new InMemoryCache() });
  const view = render(<AgentPageImpl />, {
    wrapper: ({ children }) => (
      <ApolloProvider client={client}>{children}</ApolloProvider>
    ),
  });
  await attach(user, names);
  await user.type(composer(), QUESTION);
  return { user, view };
}

describe("a message with files", () => {
  it.each([
    [["one.csv"]],
    [["one.csv", "two.csv"]],
    [["one.csv", "two.csv", "three.csv"]],
  ])(
    "goes out once with every file's own link, in order: %j",
    async (names) => {
      const { user } = await compose(names);

      await user.click(ask());
      for (const name of names.toReversed()) await answerLink(name);

      expect(await screen.findByText("Hello.")).toBeVisible();
      expect(agent).toHaveBeenCalledOnce();
      expect(sentParts()).toEqual(expectedParts(QUESTION, names));
      expect(composer()).toHaveValue("");
      for (const name of names) expect(chip(name)).toBeNull();
    },
  );

  it("goes out once however often it is sent", async () => {
    const { user } = await compose(["one.csv", "two.csv"]);

    await user.type(composer(), "{Enter}{Enter}");
    expect(composer()).toBeDisabled();
    expect(chip("one.csv")).toBeDisabled();
    await answerLink("one.csv");
    await answerLink("two.csv");

    expect(await screen.findByText("Hello.")).toBeVisible();
    expect(agent).toHaveBeenCalledOnce();
  });

  it("stays in the box when a file gets no link, and goes out once that file is tried again", async () => {
    const names = ["one.csv", "two.csv", "three.csv"];
    const { user } = await compose(names);

    await user.type(composer(), "{Enter}");
    await answerLink("two.csv", new TypeError("Failed to fetch"));
    await answerLink("one.csv");
    await answerLink("three.csv");

    expect(
      await screen.findByText(
        "\u2068two.csv\u2069 could not be attached. Connection problem. Please check your internet connection and try again.",
        { selector: "p" },
      ),
    ).toBeVisible();
    expect(agent).not.toHaveBeenCalled();
    expect(composer()).toHaveValue(QUESTION);
    expect(composer()).toHaveFocus();
    for (const name of names) expect(chip(name)).toBeEnabled();
    expect(ask()).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "Try Again" }));
    await waitFor(() => expect(ask()).toBeEnabled());
    await user.click(ask());
    for (const name of names) await answerLink(name);

    expect(await screen.findByText("Hello.")).toBeVisible();
    expect(agent).toHaveBeenCalledOnce();
    expect(sentParts()).toEqual(expectedParts(QUESTION, names));
  });

  it("says so for every file the API gives no link to", async () => {
    const { user } = await compose(["one.csv", "two.csv"]);

    await user.click(ask());
    await answerLink("one.csv", { data: {} });
    await answerLink("two.csv", {
      errors: [
        new GraphQLError("The server's own words", {
          extensions: { code: "SERVICE_UNAVAILABLE" },
        }),
      ],
    });

    for (const name of ["one.csv", "two.csv"]) {
      expect(
        await screen.findByText(new RegExp(`${name}.* could not be attached`), {
          selector: "p",
        }),
      ).toBeVisible();
    }
    expect(screen.queryByText(/The server's own words/)).toBeNull();
    expect(agent).not.toHaveBeenCalled();
    expect(composer()).toHaveValue(QUESTION);
  });

  it("goes out without the file that got no link, once it is removed", async () => {
    const { user } = await compose(["one.csv", "two.csv"]);
    await user.click(ask());
    await answerLink("one.csv", new TypeError("Failed to fetch"));
    await answerLink("two.csv");
    await screen.findByText(/could not be attached/, { selector: "p" });

    await user.click(chip("one.csv")!);
    await user.click(ask());
    await answerLink("two.csv");

    expect(await screen.findByText("Hello.")).toBeVisible();
    expect(sentParts()).toEqual(expectedParts(QUESTION, ["two.csv"]));
  });
});

describe("a message still waiting for its files' links", () => {
  it("is kept and not sent when it is stopped", async () => {
    const names = ["one.csv", "two.csv"];
    const { user } = await compose(names);
    await user.click(ask());
    await answerLink("one.csv");

    await user.click(screen.getByRole("button", { name: "Stop" }));

    await waitFor(() => expect(ask()).toBeEnabled());
    expect(composer()).toHaveValue(QUESTION);
    await answerLink("two.csv", new TypeError("Failed to fetch"));
    for (const name of names) expect(chip(name)).toBeEnabled();
    expect(screen.queryByText(/could not be attached/)).toBeNull();
    expect(agent).not.toHaveBeenCalled();

    await user.click(ask());
    for (const name of names) await answerLink(name);

    expect(await screen.findByText("Hello.")).toBeVisible();
    expect(agent).toHaveBeenCalledOnce();
    expect(sentParts()).toEqual(expectedParts(QUESTION, names));
  });

  it("is not sent once the page is left", async () => {
    const { user, view } = await compose(["one.csv"]);
    await user.click(ask());
    await waitFor(() => expect(asked.size).toBe(1));

    view.unmount();
    await answerLink("one.csv");

    expect(agent).not.toHaveBeenCalled();
  });

  it("is not sent to the chat that New Chat opens", async () => {
    const { user } = await compose(["one.csv"]);
    await user.click(ask());
    await answerLink("one.csv");
    expect(await screen.findByText("Hello.")).toBeVisible();
    await attach(user, ["two.csv"]);
    await user.click(ask());
    await waitFor(() => expect(asked.size).toBe(1));

    await user.click(screen.getByRole("button", { name: "New chat" }));
    await answerLink("two.csv");

    expect(agent).toHaveBeenCalledOnce();
    expect(chip("two.csv")).toBeNull();
    expect(composer()).toBeEnabled();
    expect(screen.queryByText("Hello.")).toBeNull();
  });
});
