import { ApolloClient, HttpLink, InMemoryCache } from "@apollo/client";
import { ApolloProvider } from "@apollo/client/react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import type { EditorProps } from "@monaco-editor/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createLocalization } from "@/i18n/init";
import { LocalizationProvider } from "@/i18n/provider";
import {
  DROPPED,
  htmlPage,
  type Instead,
  json,
  ledgerService,
  LOST,
  MAIN,
  refusal,
} from "../../shared/__tests__/lost-answer-service";
import CreateFilePage from "../index";

vi.mock("sonner", () => ({
  toast: {
    error: vi.fn(),
    success: vi.fn(),
    warning: vi.fn(),
    dismiss: vi.fn(),
  },
}));
vi.unmock("@/common/hooks/use-translations");
vi.unmock("react-i18next");
vi.mock("@/common/hooks/use-is-authenticated", () => ({
  useIsAuthenticated: () => true,
}));
vi.mock("@/common/hooks/use-auth-status", () => ({
  useAuthStatus: () => "signed-in",
}));
vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({
    ledgerName: "Books",
    ledgerData: { permissions: { pull: true, push: true } },
  }),
}));
vi.mock("@/common/components/monaco-editor", () => ({
  MonacoEditor: (props: EditorProps) => (
    <textarea
      aria-label="File contents"
      value={props.value ?? ""}
      onChange={(event) => props.onChange?.(event.target.value, {} as never)}
    />
  ),
}));

/**
 * The answer to Create File can be lost after the file was made: a dropped
 * connection, a proxy's 504, or the API's own SERVICE_UNAVAILABLE once the
 * ledger service has not answered it for 90 seconds. Only the first was looked
 * into, so the page said "wasn't created" about a file that was, refused the
 * next try, and never added the include (w23-routine/554).
 *
 * The real page and the real HTTP link, over a made-up ledger service.
 */
const ENTRY = '2026-12-26 * "Hotel"\n  Expenses:Food  90 USD\n  Assets:Cash\n';

const clients: ApolloClient[] = [];
beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.stop());
  vi.restoreAllMocks();
});

const contents = () => screen.getByRole("textbox", { name: "File contents" });
const write = (text: string) =>
  fireEvent.change(contents(), { target: { value: text } });
const createButton = () => screen.getByRole("button", { name: "Create File" });
const create = () => userEvent.setup().click(createButton());
const opened = () => screen.findByRole("heading", { name: "File destination" });
const said = async () => (await screen.findByRole("alert")).textContent;

const UNCONFIRMED =
  "trip.bean may not have been saved. Check the file before saving again.";
const INCLUDED = `${MAIN}include "trip.bean"\n`;
const NOT_INCLUDED =
  "trip.bean isn't included by any loaded file. Its entries don't count and were not checked.";

/** Create File with `trip.bean` drafted, over the made-up ledger. */
async function draftTrip(text = ENTRY) {
  const service = ledgerService();
  const client = new ApolloClient({
    cache: new InMemoryCache(),
    link: new HttpLink({
      uri: "http://ledger.test/",
      fetch: service.fetch as typeof fetch,
    }),
  });
  clients.push(client);
  const localization = createLocalization();
  await localization.changeLanguage("en");
  const root = createRootRoute({ component: () => <Outlet /> });
  const router = createRouter({
    routeTree: root.addChildren([
      createRoute({
        getParentRoute: () => root,
        path: "/ledger/$ledgerOwner/$ledgerName/files/new/$branch/$",
        component: CreateFilePage,
      }),
      createRoute({
        getParentRoute: () => root,
        path: "/ledger/$ledgerOwner/$ledgerName/files/blob/$branch/$",
        component: () => <h1>File destination</h1>,
      }),
    ]),
    history: createMemoryHistory({
      initialEntries: ["/ledger/alice/books/files/new/main"],
    }),
  });
  await router.load();
  render(
    <LocalizationProvider localization={localization}>
      <ApolloProvider client={client}>
        <RouterProvider router={router} />
      </ApolloProvider>
    </LocalizationProvider>,
  );
  fireEvent.change(await screen.findByPlaceholderText("Name your file..."), {
    target: { value: "trip.bean" },
  });
  await waitFor(() => {
    const field = screen.queryByPlaceholderText("Name your file...");
    if (field) fireEvent.keyDown(field, { key: "Enter" });
    expect(contents()).toBeInTheDocument();
  });
  write(text);
  return {
    ...service,
    main: () => service.files.get("main.bean"),
    /** Reads the folder again, as Refresh and any other write do. */
    readFolderAgain: () =>
      act(async () => {
        await client.refetchQueries({ include: ["GetLedgerDirContent"] });
      }),
  };
}

describe.each(LOST)("Create File answered by %s", (_, instead) => {
  it("opens the file that was made, included once", async () => {
    const { files, main, sent, lose } = await draftTrip();
    lose("CreateLedgerFile", instead);
    await create();

    await opened();
    expect(files.get("trip.bean")).toBe(ENTRY);
    expect(main()).toBe(INCLUDED);
    expect(sent("CreateLedgerFile")).toBe(1);
  });

  it("does not say a file that can still land wasn't created, and settles it on the next try", async () => {
    const { files, main, lose, land, readFolderAgain, sent } =
      await draftTrip();
    lose("CreateLedgerFile", instead, "later");
    await create();

    expect(await said()).toBe(UNCONFIRMED);
    expect(main()).toBe(MAIN);

    // It lands after the look, and the folder lists it by the next try.
    land();
    await readFolderAgain();
    expect(await said()).toBe(UNCONFIRMED);
    expect(createButton()).toBeEnabled();
    await create();

    await opened();
    expect(files.get("trip.bean")).toBe(ENTRY);
    expect(main()).toBe(INCLUDED);
    expect(sent("UpdateLedgerFile")).toBe(1);
  });
});

describe("the next try after a create nobody confirmed", () => {
  /** A create that ends unconfirmed; it lands when the test says so. */
  async function unconfirmedTrip(text = ENTRY) {
    const page = await draftTrip(text);
    page.lose("CreateLedgerFile", DROPPED, "later");
    await create();
    expect(await said()).toBe(UNCONFIRMED);
    return page;
  }

  it("creates the file when the first never arrived", async () => {
    const { files, main } = await unconfirmedTrip();
    await create();

    await opened();
    expect(files.get("trip.bean")).toBe(ENTRY);
    expect(main()).toBe(INCLUDED);
  });

  it("puts the text as it is now in the file the first one made", async () => {
    const { files, main, land, sent } = await unconfirmedTrip();
    land();
    write(`${ENTRY}; and the train\n`);
    await create();

    await opened();
    expect(files.get("trip.bean")).toBe(`${ENTRY}; and the train\n`);
    expect(main()).toBe(INCLUDED);
    expect(sent("UpdateLedgerFile", "trip.bean")).toBe(1);
  });

  it("stays unconfirmed while the changed text may not be in it", async () => {
    const { files, main, land, lose } = await unconfirmedTrip();
    land();
    write(`${ENTRY}; and the train\n`);
    lose("UpdateLedgerFile", DROPPED);
    await create();
    expect(await said()).toBe(UNCONFIRMED);

    await create();
    await opened();
    expect(files.get("trip.bean")).toBe(`${ENTRY}; and the train\n`);
    expect(main()).toBe(INCLUDED);
  });

  it("leaves a file somebody else made in the meantime alone", async () => {
    const { files, main, readFolderAgain } = await unconfirmedTrip();
    files.set("trip.bean", "; not from this page\n");
    await readFolderAgain();
    await create();

    // The name is known to be taken now, as any other in the folder.
    await waitFor(() => expect(createButton()).toBeDisabled());
    expect(await said()).toBe("Already exists in this folder");
    expect(files.get("trip.bean")).toBe("; not from this page\n");
    expect(main()).toBe(MAIN);
  });

  it("keeps a refusal's words, and the try after it still settles", async () => {
    const { main, lose, land } = await unconfirmedTrip();
    lose("CreateLedgerFile", () => json(refusal("RATE_LIMITED")), "never");
    await create();
    await waitFor(async () =>
      expect(await said()).toBe(
        "trip.bean wasn't created: Too many requests. Please wait a moment and try again.",
      ),
    );

    land();
    await create();
    await opened();
    expect(main()).toBe(INCLUDED);
  });

  it("is not told the name is taken when the look fails", async () => {
    const { main, lose, land } = await unconfirmedTrip();
    land();
    lose("GetLedgerFile", DROPPED);
    await create();
    await waitFor(() => expect(createButton()).toBeEnabled());
    expect(await said()).toBe(UNCONFIRMED);

    await create();
    await opened();
    expect(main()).toBe(INCLUDED);
  });

  it("includes an empty file as well", async () => {
    const { files, main, land } = await unconfirmedTrip("");
    land();
    await create();

    await opened();
    expect(files.get("trip.bean")).toBe("");
    expect(main()).toBe(INCLUDED);
  });
});

describe("a write the browser sent twice", () => {
  it("opens the file the first one made, included once", async () => {
    const { files, main, resend } = await draftTrip();
    resend("CreateLedgerFile");
    await create();

    await opened();
    expect(files.get("trip.bean")).toBe(ENTRY);
    expect(main()).toBe(INCLUDED);
  });

  it("does not say the include couldn't be added when the first one was", async () => {
    const { main, resend } = await draftTrip();
    resend("UpdateLedgerFile");
    await create();

    await opened();
    expect(main()).toBe(INCLUDED);
  });
});

describe("a create that was refused", () => {
  it.each([
    ["with other text", "; from another tab\n"],
    ["with the same text", ENTRY],
  ])("says a file %s has the name, and includes nothing", async (_, text) => {
    const { files, main } = await draftTrip();
    // Made since the folder was read, so only the server knows.
    files.set("trip.bean", text);
    await create();

    expect(await said()).toBe(
      "trip.bean wasn't created: Already exists in this folder",
    );
    expect(files.get("trip.bean")).toBe(text);
    expect(main()).toBe(MAIN);
  });

  it.each<[string, Instead, RegExp]>([
    [
      "a plan's limit",
      () =>
        json(
          refusal("RESOURCE_LIMIT_REACHED", "limit", {
            limitOwner: "LEDGER_OWNER",
          }),
        ),
      /^trip\.bean wasn't created: .*limit/i,
    ],
    [
      "a name the server refuses",
      () =>
        json(
          refusal(
            "BAD_USER_INPUT",
            'File path "trip.bean" uses the Windows device name "trip"',
          ),
        ),
      /^trip\.bean wasn't created: Avoid .* names like con or nul/,
    ],
    [
      "a rate limit",
      () => json(refusal("RATE_LIMITED")),
      /^trip\.bean wasn't created: Too many requests/,
    ],
    [
      "a feature that is not set up, which is a 503",
      () =>
        json(
          {
            ok: false,
            error: {
              code: "CONFIGURATION_ERROR",
              message: "Storage is not configured",
              metadata: { hint: "Set STORAGE_URL" },
            },
          },
          503,
        ),
      /^trip\.bean wasn't created: .*Set STORAGE_URL/,
    ],
    [
      "a text over the size limit",
      () => htmlPage(413),
      /^trip\.bean wasn't created: .*1 MiB/,
    ],
  ])("keeps the words of %s and does not look", async (_, instead, words) => {
    const { main, sent, lose } = await draftTrip();
    lose("CreateLedgerFile", instead, "never");
    await create();

    expect(await said()).toMatch(words);
    expect(sent("GetLedgerFile", "trip.bean")).toBe(0);
    expect(main()).toBe(MAIN);
  });
});

describe("the include after a create whose answer was lost", () => {
  it("is not written with the switch off, and the warning says so", async () => {
    const { main, lose } = await draftTrip();
    lose("CreateLedgerFile", () => htmlPage(504));
    await userEvent
      .setup()
      .click(screen.getByRole("switch", { name: /Add to main\.bean/ }));
    await create();

    expect(await said()).toBe(NOT_INCLUDED);
    expect(main()).toBe(MAIN);
  });

  it.each(LOST)(
    "counts as written when only its answer is lost: %s",
    async (_, instead) => {
      const { main, lose, sent } = await draftTrip();
      lose("CreateLedgerFile", instead);
      lose("UpdateLedgerFile", instead);
      await create();

      await opened();
      expect(main()).toBe(INCLUDED);
      expect(sent("UpdateLedgerFile")).toBe(1);
    },
  );

  it("may not be there yet, which is said instead of that it couldn't be added", async () => {
    const { main, lose, land } = await draftTrip();
    lose("UpdateLedgerFile", () => htmlPage(504), "later");
    await create();

    const alert = await said();
    expect(alert).toBe(
      `main.bean may not have been saved. Check the file before saving again.${NOT_INCLUDED}`,
    );
    land();
    expect(main()).toBe(INCLUDED);
  });

  it("claims nothing about the file when the look fails too", async () => {
    const { lose } = await draftTrip();
    lose("UpdateLedgerFile", DROPPED);
    lose("GetLedgerSourceFiles", DROPPED);
    await create();

    expect(await said()).toBe(
      "main.bean may not have been saved. Check the file before saving again.",
    );
  });

  it("couldn't be added when main.bean could not even be read", async () => {
    const { main, lose } = await draftTrip();
    lose("GetLedgerFile", DROPPED);
    await create();

    expect(await said()).toMatch(
      /^trip\.bean was created, but it couldn't be added to main\.bean\./,
    );
    expect(main()).toBe(MAIN);
  });
});
