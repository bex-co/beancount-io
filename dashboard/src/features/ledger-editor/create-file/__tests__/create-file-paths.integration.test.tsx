import {
  ApolloClient,
  ApolloLink,
  InMemoryCache,
  Observable,
} from "@apollo/client";
import { ApolloProvider } from "@apollo/client/react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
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
import { createContext, useContext } from "react";
import type { EditorProps } from "@monaco-editor/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { base64Encode } from "@/common/lib/utils/encode";
import { createLocalization } from "@/i18n/init";
import { LocalizationProvider } from "@/i18n/provider";
import { toast } from "sonner";
import CreateFilePage from "../index";
import {
  REFRESHED,
  UNTOUCHED,
  refreshAfterSeed,
  seedReadsBeforeWrite,
} from "@/test/ledger-write-refresh";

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
const access = vi.hoisted(() => ({ canWrite: true }));
vi.mock("@/common/hooks/use-is-authenticated", () => ({
  useIsAuthenticated: () => true,
}));
vi.mock("@/common/hooks/use-auth-status", () => ({
  useAuthStatus: () => "signed-in",
}));
vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({
    ledgerName: "Books",
    ledgerData: {
      permissions: { pull: true, push: access.canWrite },
    },
  }),
}));
// Monaco's value/change surface is the only editor boundary replaced here.
vi.mock("@/common/components/monaco-editor", () => ({
  MonacoEditor: (props: EditorProps) => (
    <textarea
      aria-label="File contents"
      value={props.value ?? ""}
      onChange={(event) => props.onChange?.(event.target.value, {} as never)}
    />
  ),
}));

const Revision = createContext(0);
function PageFixture() {
  useContext(Revision);
  return <CreateFilePage />;
}
const clients: ApolloClient[] = [];
const balanceError = "Transaction does not balance: residual 0.45 USD";
beforeEach(() => {
  access.canWrite = true;
  vi.clearAllMocks();
});
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.stop());
  vi.restoreAllMocks();
});

async function setup({
  dir = "",
  language = "en" as "en" | "de",
  canWrite = true,
  failFirstSave = false,
  loseCreateResponse = false,
  twinOnSave = null as string | null,
  folderOnSave = null as string | null,
  unloaded = false,
  failInclude = false,
  holdPostIncludeErrors = false,
  mainText = 'include "opening.bean"\r\n\r\n; after includes\r\n',
} = {}) {
  access.canWrite = canWrite;
  const mutations: Array<Record<string, unknown>> = [];
  const requests: Array<{ name: string; variables: Record<string, unknown> }> =
    [];
  const errorReads: Array<(message: string | null) => void> = [];
  let included = false;
  const file = (path: string, content: string | null = null) => ({
    __typename: "LedgerFileContent" as const,
    name: path.split("/").at(-1)!,
    path,
    sha: "synthetic-sha",
    size: content ? atob(content).length : 0,
    type: "file",
    encoding: "base64",
    content,
    lastCommitSha: null,
    lastAuthorDate: null,
    lastCommitterDate: null,
  });
  let createdFile: ReturnType<typeof file> | undefined;
  const client = new ApolloClient({
    cache: new InMemoryCache(),
    link: new ApolloLink(
      (operation) =>
        new Observable((observer) => {
          requests.push({
            name: operation.operationName,
            variables: operation.variables,
          });
          if (operation.operationName === "GetLedgerErrors") {
            if (holdPostIncludeErrors && included) {
              errorReads.push((message) => {
                observer.next({
                  data: {
                    getLedgerErrors: message
                      ? [
                          {
                            __typename: "BeancountError",
                            message,
                            filename: "years/2026.beancount",
                            lineno: 1,
                          },
                        ]
                      : [],
                  },
                });
                observer.complete();
              });
              return;
            }
            observer.next({ data: { getLedgerErrors: [] } });
          } else if (operation.operationName === "GetLedgerDirContent") {
            observer.next({
              data: {
                getLedgerDirContent: [file(`${dir ? `${dir}/` : ""}main.bean`)],
              },
            });
          } else if (operation.operationName === "CreateLedgerFile") {
            mutations.push(operation.variables);
            if (loseCreateResponse && mutations.length === 1) {
              createdFile = file(
                String(operation.variables.path),
                String(operation.variables.content),
              );
              observer.error(new TypeError("Failed to fetch"));
              return;
            }
            if (failFirstSave && mutations.length === 1) {
              observer.error(new Error("Synthetic connection failure"));
              return;
            }
            if (folderOnSave) {
              observer.next({
                errors: [
                  {
                    message: `File conflict: ${String(operation.variables.path)} cannot be created: ${folderOnSave} is a file, not a folder`,
                    extensions: { code: "CONFLICT" },
                  },
                ],
              });
              observer.complete();
              return;
            }
            if (twinOnSave) {
              observer.next({
                errors: [
                  {
                    message: `File conflict: ${String(operation.variables.path)} already exists as ${twinOnSave}`,
                    extensions: { code: "CONFLICT" },
                  },
                ],
              });
              observer.complete();
              return;
            }
            observer.next({
              data: {
                createLedgerFile: {
                  ...file(
                    String(operation.variables.path),
                    String(operation.variables.content),
                  ),
                  notLoaded: unloaded ? [operation.variables.path] : null,
                },
              },
            });
          } else if (operation.operationName === "GetLedgerSourceFiles") {
            observer.next({
              data: {
                getLedgerSourceFiles: [
                  "main.bean",
                  ...(failInclude ? [] : [mutations.at(-1)?.path]),
                ],
              },
            });
          } else if (operation.operationName === "GetLedgerFile") {
            observer.next({
              data: {
                getLedgerFile:
                  operation.variables.path === createdFile?.path
                    ? createdFile
                    : file("main.bean", base64Encode(mainText)),
              },
            });
          } else if (operation.operationName === "UpdateLedgerFile") {
            if (failInclude) {
              observer.error(new Error("Root revision changed"));
              return;
            }
            included = true;
            observer.next({
              data: {
                updateLedgerFile: { ...file("main.bean"), notLoaded: null },
              },
            });
          } else {
            observer.error(
              new Error(`Unexpected operation: ${operation.operationName}`),
            );
            return;
          }
          observer.complete();
        }),
    ),
  });
  clients.push(client);
  const localization = createLocalization();
  await localization.changeLanguage(language);
  const root = createRootRoute({ component: () => <Outlet /> });
  const createRouteFixture = createRoute({
    getParentRoute: () => root,
    path: "/ledger/$ledgerOwner/$ledgerName/files/new/$branch/$",
    component: PageFixture,
  });
  const tree = createRoute({
    getParentRoute: () => root,
    path: "/ledger/$ledgerOwner/$ledgerName/files/tree/$branch/$",
    component: () => <h1>Files destination</h1>,
  });
  // A created file opens where it now lives.
  const blob = createRoute({
    getParentRoute: () => root,
    path: "/ledger/$ledgerOwner/$ledgerName/files/blob/$branch/$",
    component: () => <h1>File destination</h1>,
  });
  const router = createRouter({
    routeTree: root.addChildren([createRouteFixture, tree, blob]),
    history: createMemoryHistory({
      initialEntries: [
        `/ledger/alice/books/files/new/main${dir ? `/${dir}` : ""}`,
      ],
    }),
  });
  await router.load();
  const contents = (revision: number) => (
    <LocalizationProvider localization={localization}>
      <ApolloProvider client={client}>
        <Revision.Provider value={revision}>
          <RouterProvider router={router} />
        </Revision.Provider>
      </ApolloProvider>
    </LocalizationProvider>
  );
  const view = render(contents(0));
  await screen.findByRole("heading", {
    level: 1,
    name: localization.i18n.t("ledgerEditor.createFile"),
  });
  await waitFor(() =>
    expect(requests.some(({ name }) => name === "GetLedgerDirContent")).toBe(
      true,
    ),
  );
  return {
    client,
    router,
    mutations,
    requests,
    errorReads,
    localization,
    filename: () =>
      screen.getByPlaceholderText(
        localization.i18n.t("ledgerEditor.nameYourFile"),
      ),
    save: () =>
      screen.getByRole("button", {
        name: localization.i18n.t("ledgerEditor.createFile"),
      }),
    // The name is confirmed with Enter in the tree, which opens the draft
    // once the folder's names are known and the name is usable.
    confirm: () => fireEvent.keyDown(nameField(), { key: "Enter" }),
    confirmWhenReady: () =>
      waitFor(() => {
        const field = queryNameField();
        if (field) fireEvent.keyDown(field, { key: "Enter" });
        expect(
          screen.getByRole("textbox", { name: "File contents" }),
        ).toBeInTheDocument();
      }),
    /** Enter on an unusable name opens no draft, so nothing can be written. */
    refused: () => {
      expect(
        screen.queryByRole("textbox", { name: "File contents" }),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole("button", {
          name: localization.i18n.t("ledgerEditor.createFile"),
        }),
      ).not.toBeInTheDocument();
    },
    draftRow: () => document.querySelector<HTMLElement>("[data-draft-file]"),
    refreshPermission: () => view.rerender(contents(1)),
  };
  function queryNameField() {
    return screen.queryByPlaceholderText(
      localization.i18n.t("ledgerEditor.nameYourFile"),
    );
  }
  function nameField() {
    return screen.getByPlaceholderText(
      localization.i18n.t("ledgerEditor.nameYourFile"),
    );
  }
}

it("opens a file whose create succeeded but the response was lost", async () => {
  const { filename, save, confirmWhenReady, requests, mutations } = await setup(
    { loseCreateResponse: true },
  );
  fireEvent.change(filename(), { target: { value: "recovered.txt" } });
  await confirmWhenReady();
  fireEvent.change(screen.getByRole("textbox", { name: "File contents" }), {
    target: { value: "The saved text\n" },
  });
  await userEvent.click(save());

  await screen.findByRole("heading", { name: "File destination" });
  expect(mutations).toHaveLength(1);
  expect(requests).toContainEqual({
    name: "GetLedgerFile",
    variables: { ledgerId: "alice/books", path: "recovered.txt" },
  });
});

describe("including a new ledger file", () => {
  const label = "Add to main.bean so its entries count";
  const path = "years/2026.beancount";

  it.each([balanceError, null])(
    "checks for ledger errors after including a file (%s)",
    async (message) => {
      const { filename, save, confirmWhenReady, errorReads } = await setup({
        unloaded: true,
        holdPostIncludeErrors: true,
      });
      fireEvent.change(filename(), { target: { value: path } });
      await confirmWhenReady();
      expect(screen.getByRole("switch", { name: label })).toBeChecked();
      await userEvent.click(save());

      await waitFor(() => expect(errorReads.length).toBeGreaterThan(0));
      expect(
        screen.queryByRole("heading", { name: "File destination" }),
      ).not.toBeInTheDocument();
      expect(toast.warning).not.toHaveBeenCalled();
      await act(async () =>
        errorReads.splice(0).forEach((respond) => respond(message)),
      );
      await screen.findByRole("heading", { name: "File destination" });

      if (message) {
        expect(toast.warning).toHaveBeenCalledWith(
          `Saved, but your ledger now reports an error: ${message}`,
          expect.objectContaining({
            action: { label: "View errors", onClick: expect.any(Function) },
          }),
        );
      } else {
        expect(toast.warning).not.toHaveBeenCalled();
      }
    },
  );

  it("adds one include by default after the last include and preserves CRLF and the BOM", async () => {
    const mainText =
      '\uFEFFinclude "opening.bean"\r\ninclude "2025.bean"\r\n\r\n; keep this';
    const { filename, save, requests, confirmWhenReady } = await setup({
      unloaded: true,
      mainText,
    });
    fireEvent.change(filename(), { target: { value: path } });
    await confirmWhenReady();
    expect(screen.getByRole("switch", { name: label })).toBeChecked();
    await userEvent.setup().click(save());
    await screen.findByRole("heading", { name: "File destination" });
    expect(
      requests.find(({ name }) => name === "UpdateLedgerFile")?.variables,
    ).toMatchObject({
      ledgerId: "alice/books",
      path: "main.bean",
      sha: "synthetic-sha",
      content: base64Encode(
        '\uFEFFinclude "opening.bean"\r\ninclude "2025.bean"\r\ninclude "years/2026.beancount"\r\n\r\n; keep this',
      ),
    });
  });

  it.each(["new.BEAN", "notes.Beancount"])(
    "offers to include %s and writes its name as typed (w23-routine/517)",
    async (name) => {
      const { filename, save, requests, confirmWhenReady } = await setup({
        unloaded: true,
        mainText: 'include "opening.bean"\n',
      });
      fireEvent.change(filename(), { target: { value: name } });
      await confirmWhenReady();
      expect(screen.getByRole("switch", { name: label })).toBeChecked();
      await userEvent.setup().click(save());
      await screen.findByRole("heading", { name: "File destination" });
      expect(
        requests.find((request) => request.name === "UpdateLedgerFile")
          ?.variables,
      ).toMatchObject({
        path: "main.bean",
        content: base64Encode(`include "opening.bean"\ninclude "${name}"\n`),
      });
    },
  );

  it("leaves a lasting warning and the completed create when the switch is off", async () => {
    const { filename, save, requests, mutations, confirmWhenReady } =
      await setup({
        unloaded: true,
      });
    fireEvent.change(filename(), { target: { value: path } });
    await confirmWhenReady();
    const user = userEvent.setup();
    await user.click(screen.getByRole("switch", { name: label }));
    await user.click(save());
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "years/2026.beancount isn't included by any loaded file. Its entries don't count and were not checked.",
    );
    expect(requests.some(({ name }) => name === "UpdateLedgerFile")).toBe(
      false,
    );
    expect(mutations).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "Files" }));
    await screen.findByRole("heading", { name: "Files destination" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("doesn't duplicate an existing include", async () => {
    const { filename, save, requests, confirmWhenReady } = await setup({
      unloaded: true,
      mainText: `\uFEFFinclude "${path}"`,
    });
    fireEvent.change(filename(), { target: { value: path } });
    await confirmWhenReady();
    await userEvent.setup().click(save());
    await screen.findByRole("heading", { name: "File destination" });
    expect(requests.some(({ name }) => name === "UpdateLedgerFile")).toBe(
      false,
    );
  });

  it("keeps a file already loaded through another include", async () => {
    const { filename, save, requests, confirmWhenReady } = await setup();
    fireEvent.change(filename(), { target: { value: path } });
    await confirmWhenReady();
    await userEvent.setup().click(save());
    await screen.findByRole("heading", { name: "File destination" });
    expect(requests.some(({ name }) => name === "GetLedgerSourceFiles")).toBe(
      true,
    );
    expect(requests.some(({ name }) => name === "UpdateLedgerFile")).toBe(
      false,
    );
  });

  it("keeps the new file when updating main.bean fails", async () => {
    const { filename, save, requests, mutations, confirmWhenReady } =
      await setup({
        unloaded: true,
        failInclude: true,
      });
    fireEvent.change(filename(), { target: { value: path } });
    await confirmWhenReady();
    await userEvent.setup().click(save());
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "years/2026.beancount was created, but it couldn't be added to main.bean. Its entries won't count until the file is included.",
    );
    expect(
      requests.filter(({ name }) => name === "UpdateLedgerFile"),
    ).toHaveLength(1);
    expect(mutations).toHaveLength(1);
    expect(
      screen.queryByRole("button", { name: "Create File" }),
    ).not.toBeInTheDocument();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it.each(["main.bean", "bank.csv"])(
    "doesn't offer an include for %s",
    async (name) => {
      const { filename, confirm } = await setup();
      fireEvent.change(filename(), { target: { value: name } });
      confirm();
      expect(screen.queryByRole("switch")).not.toBeInTheDocument();
    },
  );
});

/**
 * A created file is a commit whether or not anything includes it: every page
 * reads the ledger again, and Out of date takes the commit (and the include's)
 * as the reader's own (w5/1230).
 */
describe("the ledger's other pages after Create File", () => {
  it.each([
    ["a file nothing includes", "bank.csv", {}],
    [
      "a ledger file and its include",
      "years/2026.beancount",
      { unloaded: true },
    ],
    ["a ledger file already included", "years/2026.beancount", {}],
  ])("refresh after %s", async (_, name, options) => {
    const { client, filename, save, confirmWhenReady } = await setup(options);
    const clearsBefore = seedReadsBeforeWrite(client, "alice/books");
    fireEvent.change(filename(), { target: { value: name } });
    await confirmWhenReady();
    await userEvent.setup().click(save());
    await screen.findByRole("heading", { name: "File destination" });

    expect(refreshAfterSeed(client, clearsBefore)).toEqual(REFRESHED);
  });

  it("stay as they were when the create fails", async () => {
    const { client, filename, save, mutations, confirmWhenReady } = await setup(
      { failFirstSave: true },
    );
    const clearsBefore = seedReadsBeforeWrite(client, "alice/books");
    fireEvent.change(filename(), { target: { value: "bank.csv" } });
    await confirmWhenReady();
    await userEvent.setup().click(save());
    await waitFor(() => expect(mutations).toHaveLength(1));
    await screen.findByRole("alert");

    expect(refreshAfterSeed(client, clearsBefore)).toEqual(UNTOUCHED);
  });
});

const messages = {
  en: {
    empty: "Remove the empty folder name (// or a trailing /)",
    git: "Files inside .git can't be edited",
  },
  de: {
    empty:
      "Entfernen Sie den leeren Ordnernamen (// oder ein abschließendes /)",
    git: "Dateien innerhalb von .git können nicht bearbeitet werden",
  },
};

describe("Create File normalized targets through the real form and mutation", () => {
  it.each(["en", "de"] as const)(
    "trims only the outside whitespace in the %s mutation path and commit message",
    async (language) => {
      const { filename, save, mutations, localization, confirmWhenReady } =
        await setup({
          dir: "FY2024",
          language,
        });
      fireEvent.change(filename(), {
        target: { value: "  bank exports/給与 明細.bean  " },
      });
      expect(filename()).toHaveValue("  bank exports/給与 明細.bean  ");
      await confirmWhenReady();
      fireEvent.change(screen.getByRole("textbox", { name: "File contents" }), {
        target: { value: "; Original یادداشت\n" },
      });
      await userEvent.setup().click(save());
      await screen.findByRole("heading", { name: "File destination" });
      const path = "FY2024/bank exports/給与 明細.bean";
      expect(mutations).toEqual([
        {
          ledgerId: "alice/books",
          path,
          content: base64Encode("; Original یادداشت\n"),
          message: localization.i18n.t("ledgerEditor.createFileCommit", {
            path,
          }),
        },
      ]);
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    },
  );

  it.each(
    (["en", "de"] as const).flatMap((language) =>
      ["a//b.bean", "dir/"].map((path) => [language, path] as const),
    ),
  )(
    "explains the %s empty segment in %s without using the traversal message",
    async (language, path) => {
      const { filename, confirm, refused, mutations } = await setup({
        language,
      });
      fireEvent.change(filename(), { target: { value: path } });
      expect(screen.getByRole("alert")).toHaveTextContent(
        messages[language].empty,
      );
      expect(filename()).toHaveAttribute("aria-invalid", "true");
      expect(filename()).toHaveAccessibleDescription(messages[language].empty);
      confirm();
      refused();
      expect(mutations).toEqual([]);
    },
  );

  it.each(
    (["en", "de"] as const).flatMap((language) =>
      [
        ["", ".git/config"],
        ["", "nested/.git/hooks/pre-commit"],
        ["nested/.git", "config"],
      ].map(([dir, path]) => [language, dir, path] as const),
    ),
  )(
    "blocks a %s reserved target from current directory %s and name %s before mutation",
    async (language, dir, path) => {
      const { filename, confirm, refused, mutations } = await setup({
        language,
        dir,
      });
      fireEvent.change(filename(), { target: { value: path } });
      expect(screen.getByRole("alert")).toHaveTextContent(
        messages[language].git,
      );
      confirm();
      refused();
      expect(mutations).toEqual([]);
    },
  );

  it.each(["en", "de"] as const)(
    "allows an ordinary %s .gitignore filename and opens it after saving",
    async (language) => {
      const {
        filename,
        save,
        mutations,
        localization,
        router,
        requests,
        confirmWhenReady,
      } = await setup({ language, dir: "FY2024" });
      fireEvent.change(filename(), { target: { value: ".gitignore" } });
      await confirmWhenReady();
      fireEvent.change(screen.getByRole("textbox", { name: "File contents" }), {
        target: { value: "*.log\n" },
      });
      expect(save()).toBeEnabled();
      await userEvent.setup().click(save());
      await screen.findByRole("heading", { name: "File destination" });
      expect(mutations).toEqual([
        {
          ledgerId: "alice/books",
          path: "FY2024/.gitignore",
          content: base64Encode("*.log\n"),
          message: localization.i18n.t("ledgerEditor.createFileCommit", {
            path: "FY2024/.gitignore",
          }),
        },
      ]);
      // The new file opens where it now lives.
      expect(router.state.matches.at(-1)?.params).toMatchObject({
        ledgerOwner: "alice",
        ledgerName: "books",
        branch: "main",
        _splat: "FY2024/.gitignore",
      });
      // Its folder is read for the name check and once more after the write
      // (the tree beside the page also reads the ledger's root).
      expect(
        requests.filter(
          ({ name, variables }) =>
            name === "GetLedgerDirContent" && variables.dirPath === "FY2024",
        ),
      ).toEqual([
        {
          name: "GetLedgerDirContent",
          variables: { ledgerId: "alice/books", dirPath: "FY2024" },
        },
        {
          name: "GetLedgerDirContent",
          variables: { ledgerId: "alice/books", dirPath: "FY2024" },
        },
      ]);
    },
  );

  it.each(["en", "de"] as const)(
    "retains %s collision-after-trim and traversal validation without mutation",
    async (language) => {
      const { filename, confirm, refused, mutations, localization } =
        await setup({
          language,
        });
      fireEvent.change(filename(), { target: { value: "  main.bean  " } });
      expect(await screen.findByRole("alert")).toHaveTextContent(
        localization.i18n.t("ledgerEditor.fileAlreadyExists"),
      );
      expect(filename()).toHaveValue("  main.bean  ");
      confirm();
      refused();
      fireEvent.change(filename(), { target: { value: "../escape.bean" } });
      expect(screen.getByRole("alert")).toHaveTextContent(
        localization.i18n.t("ledgerEditor.invalidFilePath"),
      );
      confirm();
      refused();
      fireEvent.change(filename(), {
        target: { value: "receipts\\2026-03.bean" },
      });
      expect(screen.getByRole("alert")).toHaveTextContent(
        language === "de"
          ? "Ersetzen Sie umgekehrte Schrägstriche (\\) zwischen Ordnern durch Schrägstriche (/)."
          : "Replace backslashes (\\) with slashes (/) between folders.",
      );
      confirm();
      refused();
      expect(mutations).toEqual([]);
    },
  );

  it.each(["en", "de"] as const)(
    "keeps a %s draft on Stay and leaves only after explicit discard",
    async (language) => {
      const {
        filename,
        mutations,
        localization,
        router,
        confirmWhenReady,
        draftRow,
      } = await setup({
        language,
        dir: "FY2024",
      });
      const text = "; unsaved یادداشت\n";
      fireEvent.change(filename(), { target: { value: "  draft.bean  " } });
      await confirmWhenReady();
      fireEvent.change(screen.getByRole("textbox", { name: "File contents" }), {
        target: { value: text },
      });
      const user = userEvent.setup();
      await user.click(
        screen.getByRole("link", {
          name: localization.i18n.t("common.cancel"),
        }),
      );
      const dialog = await screen.findByRole("dialog", {
        name: localization.i18n.t("ledgerEditor.unsavedChanges"),
      });
      await user.click(
        within(dialog).getByRole("button", {
          name: localization.i18n.t("ledgerEditor.stay"),
        }),
      );
      await waitFor(() =>
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
      );
      expect(draftRow()).toHaveTextContent("draft.bean");
      expect(
        screen.getByRole("textbox", { name: "File contents" }),
      ).toHaveValue(text);
      expect(router.state.location.pathname).toContain(
        "/files/new/main/FY2024",
      );
      await user.click(
        screen.getByRole("link", {
          name: localization.i18n.t("common.cancel"),
        }),
      );
      await user.click(
        within(await screen.findByRole("dialog")).getByRole("button", {
          name: localization.i18n.t("ledgerEditor.leaveWithoutSaving"),
        }),
      );
      await screen.findByRole("heading", { name: "Files destination" });
      expect(router.state.matches.at(-1)?.params).toMatchObject({
        _splat: "FY2024",
      });
      expect(mutations).toEqual([]);
    },
  );

  // A macOS or Windows clone keeps one of two names that differ only by
  // letter case or an invisible character; the server refuses the second
  // (w21/770), and the form offered it with Save enabled (w2/113).
  it.each(["Main.bean", "MAIN.BEAN", "ma\u200bin.bean"])(
    "names main.bean as the existing spelling of %j and opens no draft",
    async (name) => {
      const { filename, confirm, refused, mutations, localization } =
        await setup();
      fireEvent.change(filename(), { target: { value: name } });
      expect(await screen.findByRole("alert")).toHaveTextContent(
        localization.i18n.t("ledgerEditor.fileExistsAs", {
          name: "main.bean",
        }),
      );
      confirm();
      refused();
      expect(mutations).toEqual([]);
    },
  );

  it("names the twin the server refused instead of advising a refresh", async () => {
    const {
      filename,
      save,
      mutations,
      localization,
      confirmWhenReady,
      draftRow,
    } = await setup({
      twinOnSave: "receipts",
    });
    // A nested path is checked only by the server.
    fireEvent.change(filename(), { target: { value: "Receipts/new.bean" } });
    await confirmWhenReady();
    await waitFor(() => expect(save()).toBeEnabled());
    fireEvent.click(save());
    await waitFor(() => expect(mutations).toHaveLength(1));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      localization.i18n.t("ledgerEditor.fileNotCreated", {
        filename: "Receipts/new.bean",
        reason: localization.i18n.t("ledgerEditor.fileExistsAs", {
          name: "receipts",
        }),
      }),
    );
    expect(toast.error).not.toHaveBeenCalled();
    expect(draftRow()).toHaveTextContent("Receipts/new.bean");
  });

  // A name a Windows checkout cannot store was offered with Save enabled,
  // then refused as "information provided is invalid" (w2/127).
  it.each(["a?b.txt", "con.txt", "trail."])(
    "refuses %j before saving and says why",
    async (name) => {
      const { filename, confirm, refused, mutations, localization } =
        await setup();
      fireEvent.change(filename(), { target: { value: name } });
      expect(await screen.findByRole("alert")).toHaveTextContent(
        localization.i18n.t("ledgerEditor.portableFileName", {
          con: "con",
          nul: "nul",
        }),
      );
      confirm();
      refused();
      expect(mutations).toEqual([]);
    },
  );

  it("says an existing file cannot hold others instead of advising a refresh", async () => {
    const { filename, save, mutations, localization, confirmWhenReady } =
      await setup({
        folderOnSave: "main.bean",
      });
    fireEvent.change(filename(), { target: { value: "main.bean/qa-sub.txt" } });
    await confirmWhenReady();
    await waitFor(() => expect(save()).toBeEnabled());
    fireEvent.click(save());
    await waitFor(() => expect(mutations).toHaveLength(1));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      localization.i18n.t("ledgerEditor.fileIsNotFolder", {
        name: "main.bean",
      }),
    );
  });

  it("cancels a clean form without a draft prompt", async () => {
    const { localization, mutations } = await setup();
    await userEvent.setup().click(
      screen.getByRole("link", {
        name: localization.i18n.t("common.cancel"),
      }),
    );
    await screen.findByRole("heading", { name: "Files destination" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(mutations).toEqual([]);
  });

  it("denies a reader's direct route and preserves the parent-directory link", async () => {
    const { localization, mutations } = await setup({
      canWrite: false,
      dir: "FY2024",
    });
    expect(
      screen.queryByPlaceholderText(
        localization.i18n.t("ledgerEditor.nameYourFile"),
      ),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("textbox", { name: "File contents" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", {
        name: localization.i18n.t("ledgerEditor.createFile"),
      }),
    ).not.toBeInTheDocument();
    const browse = screen.getByRole("link", {
      name: localization.i18n.t("ledgerEditor.browseParentDirectory"),
    });
    expect(browse).toHaveAttribute(
      "href",
      "/ledger/alice/books/files/tree/main/FY2024",
    );
    await userEvent.setup().click(browse);
    await screen.findByRole("heading", { name: "Files destination" });
    expect(mutations).toEqual([]);
  });

  it("preserves a draft and disables the write when permission is lost", async () => {
    const {
      filename,
      save,
      refreshPermission,
      mutations,
      confirmWhenReady,
      draftRow,
    } = await setup();
    fireEvent.change(filename(), { target: { value: " notes.bean " } });
    await confirmWhenReady();
    fireEvent.change(screen.getByRole("textbox", { name: "File contents" }), {
      target: { value: "; preserve draft\n" },
    });
    access.canWrite = false;
    refreshPermission();
    expect(draftRow()).toHaveTextContent("notes.bean");
    expect(screen.getByRole("textbox", { name: "File contents" })).toHaveValue(
      "; preserve draft\n",
    );
    expect(save()).toBeDisabled();
    fireEvent.click(save());
    expect(mutations).toEqual([]);
  });

  it("retains a failed save's draft and guard, then retries the same normalized write", async () => {
    const expectedError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    const {
      filename,
      save,
      localization,
      mutations,
      router,
      confirmWhenReady,
      draftRow,
    } = await setup({
      failFirstSave: true,
      dir: "FY2024",
    });
    const draft = "; original Café یادداشت\n";
    fireEvent.change(filename(), { target: { value: " retry.bean " } });
    await confirmWhenReady();
    fireEvent.change(screen.getByRole("textbox", { name: "File contents" }), {
      target: { value: draft },
    });
    const user = userEvent.setup();
    await user.click(save());
    await waitFor(() =>
      expect(expectedError).toHaveBeenCalledWith(
        "Failed to create file:",
        expect.objectContaining({ message: "Synthetic connection failure" }),
      ),
    );
    expect(draftRow()).toHaveTextContent("retry.bean");
    expect(screen.getByRole("textbox", { name: "File contents" })).toHaveValue(
      draft,
    );
    expect(save()).toBeEnabled();
    expect(router.state.location.pathname).toContain("/files/new/main/FY2024");
    await user.click(
      screen.getByRole("link", {
        name: localization.i18n.t("common.cancel"),
      }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: localization.i18n.t("ledgerEditor.unsavedChanges"),
    });
    await user.click(
      within(dialog).getByRole("button", {
        name: localization.i18n.t("ledgerEditor.stay"),
      }),
    );
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    await user.click(save());
    await screen.findByRole("heading", { name: "File destination" });
    const expected = {
      ledgerId: "alice/books",
      path: "FY2024/retry.bean",
      content: base64Encode(draft),
      message: localization.i18n.t("ledgerEditor.createFileCommit", {
        path: "FY2024/retry.bean",
      }),
    };
    expect(mutations).toEqual([expected, expected]);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});
