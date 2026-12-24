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
import { afterEach, describe, expect, it, vi } from "vitest";
import i18n from "@/i18n";
import { FileTree, type NewFileState } from "../file-tree";

const entry = (path: string, type = "file") => ({
  __typename: "LedgerFileContent" as const,
  name: path.split("/").at(-1)!,
  path,
  type,
  sha: `synthetic-${path}`,
  size: 42,
  encoding: "base64",
  content: null,
  lastCommitSha: null,
  lastAuthorDate: null,
  lastCommitterDate: null,
});

// A synthetic ledger: two year folders and a root file. 2026/card.bean holds
// two ledger errors.
const FOLDERS: Record<string, ReturnType<typeof entry>[]> = {
  "": [entry("main.bean"), entry("2026", "dir"), entry("2025", "dir")],
  "2025": [entry("2025/bank.bean")],
  "2026": [entry("2026/card.bean"), entry("2026/bank.bean")],
};

const clients: ApolloClient[] = [];
// The open folders are kept per ledger for the tab's life; a ledger per test
// keeps tests apart.
let ledgerCount = 0;
afterEach(async () => {
  cleanup();
  clients.splice(0).forEach((client) => client.stop());
  await i18n.changeLanguage("en");
});

async function setup(
  currentPath: string,
  currentType: "file" | "dir",
  newFile?: NewFileState,
  {
    folders = FOLDERS,
    held = {},
  }: {
    folders?: Record<string, ReturnType<typeof entry>[]>;
    /** Folders whose listing waits for its promise. */
    held?: Record<string, Promise<void>>;
  } = {},
) {
  const reads: string[] = [];
  const ledgerName = `books-${++ledgerCount}`;
  const client = new ApolloClient({
    cache: new InMemoryCache(),
    link: new ApolloLink(
      (operation) =>
        new Observable((observer) => {
          if (operation.operationName === "GetLedgerDirContent") {
            const folder = (operation.variables.dirPath as string | null) ?? "";
            reads.push(folder);
            const answer = () => {
              observer.next({
                data: { getLedgerDirContent: folders[folder] ?? [] },
              });
              observer.complete();
            };
            if (held[folder]) void held[folder].then(answer);
            else answer();
            return;
          } else if (operation.operationName === "GetLedgerErrors") {
            const error = (lineno: number) => ({
              __typename: "BeancountError" as const,
              filename: "2026/card.bean",
              lineno,
              message: "Transaction does not balance",
            });
            observer.next({ data: { getLedgerErrors: [error(3), error(9)] } });
          }
          observer.complete();
        }),
    ),
  });
  clients.push(client);
  const root = createRootRoute({ component: () => <Outlet /> });
  const page = createRoute({
    getParentRoute: () => root,
    path: "/ledger/$ledgerOwner/$ledgerName/files/blob/$branch/$",
    component: () => (
      <FileTree
        newFile={newFile}
        ledgerId={`alice/${ledgerName}`}
        currentPath={currentPath}
        currentType={currentType}
      />
    ),
  });
  const router = createRouter({
    routeTree: root.addChildren([page]),
    history: createMemoryHistory({
      initialEntries: ["/ledger/alice/books/files/blob/main/main.bean"],
    }),
  });
  await router.load();
  render(
    <ApolloProvider client={client}>
      <RouterProvider router={router} />
    </ApolloProvider>,
  );
  const tree = await screen.findByRole("tree", { name: "Files" });
  await within(tree).findByRole("treeitem", { name: /main\.bean/ });
  return { tree, reads, ledgerName };
}

const row = (tree: HTMLElement, name: RegExp) =>
  within(tree).getByRole("treeitem", { name });

describe("FileTree", () => {
  it("lists folders first and opens the folders on the way to the open file", async () => {
    const { tree, reads, ledgerName } = await setup("2026/card.bean", "file");
    const card = await within(tree).findByRole("treeitem", {
      name: /card\.bean/,
    });
    expect(
      within(tree)
        .getAllByRole("treeitem")
        .map((item) => item.textContent),
    ).toEqual([
      "2025",
      "2026",
      "bank.bean",
      "card.bean2, 2 errors",
      "main.bean",
    ]);
    expect(card).toHaveAttribute("aria-current", "page");
    expect(card).toHaveAttribute(
      "href",
      `/ledger/alice/${ledgerName}/files/blob/main/2026/card.bean`,
    );
    expect(row(tree, /^2026/)).toHaveAttribute("aria-expanded", "true");
    expect(row(tree, /^2025/)).toHaveAttribute("aria-expanded", "false");
    // A closed folder is not read until it opens.
    expect(reads).not.toContain("2025");
    // Exactly one row takes Tab: the open file.
    expect(card).toHaveAttribute("tabindex", "0");
    expect(row(tree, /^main\.bean/)).toHaveAttribute("tabindex", "-1");
  });

  it("sums a closed folder's errors and loads a folder when it opens", async () => {
    const user = userEvent.setup();
    const { tree, reads } = await setup("main.bean", "file");
    const year = await within(tree).findByRole("treeitem", {
      name: "2026, 2 errors",
    });
    await user.click(year);
    expect(year).toHaveAttribute("aria-expanded", "true");
    expect(
      await within(tree).findByRole("treeitem", { name: /card\.bean/ }),
    ).toBeInTheDocument();
    expect(reads).toContain("2026");
    // Open, the folder no longer repeats its files' count.
    expect(year).toHaveAccessibleName("2026");
  });

  it("closes the open file's folders on request", async () => {
    const user = userEvent.setup();
    const { tree } = await setup("2026/card.bean", "file");
    const year = row(tree, /^2026/);
    expect(year).toHaveAttribute("aria-expanded", "true");
    await user.click(year);
    expect(year).toHaveAttribute("aria-expanded", "false");
    expect(
      within(tree).queryByRole("treeitem", { name: /card\.bean/ }),
    ).toBeNull();
    year.focus();
    await user.keyboard("{ArrowRight}");
    expect(year).toHaveAttribute("aria-expanded", "true");
    await user.keyboard("{ArrowLeft}");
    expect(year).toHaveAttribute("aria-expanded", "false");
  });

  it.each([
    ["en", "{ArrowRight}", "{ArrowLeft}"],
    ["fa", "{ArrowLeft}", "{ArrowRight}"],
  ])(
    "opens, enters, and closes folders in %s reading direction",
    async (language, enterFolder, leaveFolder) => {
      await i18n.changeLanguage(language);
      const user = userEvent.setup();
      const { tree } = await setup("main.bean", "file");
      row(tree, /^main\.bean/).focus();
      await user.keyboard("{Home}");
      const first = row(tree, /^2025/);
      expect(first).toHaveFocus();
      await user.keyboard(enterFolder);
      expect(first).toHaveAttribute("aria-expanded", "true");
      expect(first).toHaveFocus();
      const child = await within(tree).findByRole("treeitem", {
        name: /^bank\.bean/,
      });
      await user.keyboard(enterFolder);
      expect(child).toHaveFocus();
      await user.keyboard(leaveFolder);
      expect(first).toHaveFocus();
      await user.keyboard(leaveFolder);
      expect(first).toHaveAttribute("aria-expanded", "false");
      await user.keyboard("{End}");
      expect(row(tree, /^main\.bean/)).toHaveFocus();
      await user.keyboard("{ArrowUp}");
      expect(row(tree, /^2026/)).toHaveFocus();
    },
  );

  describe("creating a file, as in VS Code", () => {
    const naming = (dir: string, overrides: Partial<NewFileState> = {}) => ({
      dir,
      phase: "naming" as const,
      name: "",
      onNameChange: vi.fn(),
      onConfirm: vi.fn(),
      onCancel: vi.fn(),
      onRename: vi.fn(),
      ...overrides,
    });

    it("names the file in its folder: Enter confirms, Escape cancels, arrows stay in the field", async () => {
      const newFile = naming("2026");
      const user = userEvent.setup();
      const { tree } = await setup("2026", "dir", newFile);
      const field =
        await within(tree).findByPlaceholderText("Name your file...");
      // The field leads the folder's rows, under the folder.
      const group = field.closest('[role="group"]');
      expect(group).not.toBeNull();
      expect(
        within(group as HTMLElement).getAllByRole("treeitem")[0],
      ).toContainElement(field);
      await waitFor(() => expect(field).toHaveFocus());

      await user.keyboard("{ArrowDown}");
      expect(field).toHaveFocus();
      await user.keyboard("{Enter}");
      expect(newFile.onConfirm).toHaveBeenCalledTimes(1);
      await user.keyboard("{Escape}");
      expect(newFile.onCancel).toHaveBeenCalledTimes(1);
    });

    // In Persian a typed ".git/x.bean" was drawn "git/x.bean.". The empty
    // field's placeholder is a sentence, so it keeps the page's direction: a
    // left-to-right field would draw a Persian one's "..." at its start.
    it("reads a typed path left to right, and its placeholder as the page does", async () => {
      const field = async (name: string) => {
        const { tree } = await setup("2026", "dir", naming("2026", { name }));
        return within(tree).findByPlaceholderText("Name your file...");
      };
      const typed = await field(".git/x.bean");
      expect(typed).toHaveValue(".git/x.bean");
      expect(typed).toHaveAttribute("dir", "ltr");
      // On a right-to-left page it still starts beside its icon.
      expect(typed).toHaveClass("rtl:text-right");
      cleanup();

      expect(await field("")).not.toHaveAttribute("dir");
    });

    it("goes on from its visible buttons too, once the name can be used", async () => {
      const user = userEvent.setup();
      const newFile = naming("2026", { name: "amex.bean", canConfirm: true });
      const { tree } = await setup("2026", "dir", newFile);
      // One beside the field, one in words under it for touch; CSS shows
      // whichever suits the pointer.
      const buttons = await within(tree).findAllByRole("button", {
        name: "Next",
      });
      expect(buttons).toHaveLength(2);
      for (const button of buttons) await user.click(button);
      expect(newFile.onConfirm).toHaveBeenCalledTimes(2);
      cleanup();

      const refused = naming("2026", { name: "checking.bean" });
      const again = await setup("2026", "dir", refused);
      for (const button of await within(again.tree).findAllByRole("button", {
        name: "Next",
      })) {
        expect(button).toBeDisabled();
      }
    });

    it("leads the deepest folder shown when its own is not in the tree yet", async () => {
      await setup("2027/q1", "dir", naming("2027/q1"));
      const field = await screen.findByPlaceholderText("Name your file...");
      expect(field.closest('[role="group"]')).toBeNull();
      expect(field.parentElement).toHaveTextContent("2027/q1 /");
    });

    it("keeps the caret when the field moves into a folder that loads", async () => {
      let release = () => {};
      const archive = new Promise<void>((resolve) => {
        release = resolve;
      });
      const folders = {
        ...FOLDERS,
        "": [...FOLDERS[""]!, entry("archive", "dir")],
        archive: [entry("archive/old", "dir")],
        "archive/old": [entry("archive/old/2019.bean")],
      };
      await setup(
        "archive/old",
        "dir",
        naming("archive/old", { name: "rep" }),
        {
          folders,
          held: { archive },
        },
      );
      // While archive loads, the field waits under it, naming "old /" too.
      const first = await screen.findByPlaceholderText("Name your file...");
      expect(first.parentElement).toHaveTextContent("old /");
      await waitFor(() => expect(first).toHaveFocus());
      (first as HTMLInputElement).setSelectionRange(3, 3);

      await act(async () => release());
      const moved = await waitFor(() => {
        const field = screen.getByPlaceholderText("Name your file...");
        expect(field).not.toBe(first);
        return field as HTMLInputElement;
      });
      expect(moved.closest('[role="group"]')).not.toBeNull();
      expect(moved).toHaveFocus();
      expect([moved.selectionStart, moved.selectionEnd]).toEqual([3, 3]);
    });

    it("shows the draft row, marked unsaved, that F2 or Enter names again", async () => {
      const newFile = naming("2026", { phase: "editing", name: "amex.bean" });
      const user = userEvent.setup();
      const { tree } = await setup("2026", "dir", newFile);
      const row = await within(tree).findByRole("treeitem", {
        name: /amex\.bean, Unsaved Changes/,
      });
      expect(row).toHaveAttribute("aria-current", "page");
      row.focus();
      await user.keyboard("{F2}");
      await user.keyboard("{Enter}");
      expect(newFile.onRename).toHaveBeenCalledTimes(2);
    });
  });
});
