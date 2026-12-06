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
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  useBlocker,
} from "@tanstack/react-router";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  discardFileDrafts,
  unsavedFiles,
  useFileDraft,
} from "../../hooks/use-file-drafts";
import { FilesWorkspaceContext } from "../../hooks/use-files-workspace";
import { FileDraftGuard } from "../file-draft-guard";

vi.mock("@/common/hooks/use-translations", () => ({
  useTranslations: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values ? `${key} ${Object.values(values).join(" ")}` : key,
  }),
}));

const LEDGER = "alice/books";
const FILES = "/ledger/alice/books/files";

type SetDraft = ReturnType<typeof useFileDraft>[1];
const set: Record<string, SetDraft> = {};
function Hold({ path }: { path: string }) {
  const [, setDraft] = useFileDraft(path);
  set[path] = setDraft;
  return null;
}
const edit = (path: string) =>
  act(() =>
    set[path]!({
      content: "edited",
      base: { sha: "s" } as never,
      dirty: true,
    }),
  );

// Another page's own question (Create File's, for its new file): while set,
// it keeps the reader where they are. Blockers ask in the order they last
// registered, so setting it re-renders it to ask after the guard.
let pageKeeps: (keeps: boolean) => void = () => {};
function PageQuestion() {
  const [keeps, setKeeps] = useState(false);
  pageKeeps = setKeeps;
  useBlocker({ shouldBlockFn: () => keeps, enableBeforeUnload: false });
  return null;
}

async function setup() {
  const root = createRootRoute({ component: Outlet });
  const page = (path: string, component: () => React.ReactNode) =>
    createRoute({ getParentRoute: () => root, path, component });
  const files = () => (
    <FilesWorkspaceContext.Provider
      value={{ ledgerId: LEDGER, currentPath: "", currentType: "dir" }}
    >
      <div data-slot="editor-frame">
        <textarea aria-label="source" />
      </div>
      <Hold path="main.bean" />
      <Hold path="2026/card.bean" />
      <FileDraftGuard ledgerId={LEDGER} />
      <PageQuestion />
    </FilesWorkspaceContext.Provider>
  );
  const history = createMemoryHistory({
    initialEntries: [`${FILES}/blob/main/main.bean`],
  });
  const block = vi.spyOn(history, "block");
  const router = createRouter({
    routeTree: root.addChildren([
      page("/ledger/$ledgerOwner/$ledgerName/files/tree/$branch/$", files),
      page("/ledger/$ledgerOwner/$ledgerName/files/blob/$branch/$", files),
      page("/ledger/$ledgerOwner/$ledgerName/journal", () => <h1>Journal</h1>),
    ]),
    history,
  });
  render(<RouterProvider router={router} />);
  await screen.findByLabelText("source");
  const go = (to: string) =>
    act(async () => {
      void router.navigate({ to });
      await Promise.resolve();
    });
  return { router, block, go, at: () => router.state.location.pathname };
}

const question = () =>
  screen.findByRole("dialog", { name: "ledgerEditor.unsavedChanges" });

afterEach(() => {
  cleanup();
  discardFileDrafts(LEDGER);
});

describe("FileDraftGuard", () => {
  it("never asks between the ledger's files and folders", async () => {
    const { go, at } = await setup();
    edit("main.bean");
    for (const path of ["blob/main/2026/card.bean", "tree/main/2026"]) {
      await go(`${FILES}/${path}`);
      await waitFor(() => expect(at()).toBe(`${FILES}/${path}`));
      expect(screen.queryByRole("dialog")).toBeNull();
    }
    expect(unsavedFiles(LEDGER)).toEqual(["main.bean"]);
  });

  it("lets the reader leave at once with nothing unsaved", async () => {
    const { go } = await setup();
    await go("/ledger/alice/books/journal");
    expect(
      await screen.findByRole("heading", { name: "Journal" }),
    ).toBeVisible();
  });

  it.each([
    "/ledger/alice/books/journal",
    "/ledger/alice/other/files/tree/main/",
  ])("asks before %s, naming every unsaved file", async (destination) => {
    const { go, at } = await setup();
    edit("main.bean");
    edit("2026/card.bean");
    await go(destination);
    const dialog = await question();
    expect(dialog).toHaveTextContent("ledgerEditor.unsavedChangesInFiles 2");
    expect(
      within(dialog)
        .getAllByRole("link")
        .map((link) => link.textContent),
    ).toEqual(["2026/card.bean", "main.bean"]);
    expect(at()).toBe(`${FILES}/blob/main/main.bean`);
  });

  it.each(["Stay", "Escape"])(
    "keeps the drafts and returns to the editor on %s",
    async (how) => {
      const user = userEvent.setup();
      const { go, at } = await setup();
      edit("main.bean");
      await go("/ledger/alice/books/journal");
      const dialog = await question();
      expect(dialog).toHaveTextContent(
        "ledgerEditor.unsavedChangesInFile main.bean",
      );
      if (how === "Escape") await user.keyboard("{Escape}");
      else {
        await user.click(
          within(dialog).getByRole("button", { name: "ledgerEditor.stay" }),
        );
      }
      await waitFor(() =>
        expect(screen.getByLabelText("source")).toHaveFocus(),
      );
      expect(at()).toBe(`${FILES}/blob/main/main.bean`);
      expect(unsavedFiles(LEDGER)).toEqual(["main.bean"]);
    },
  );

  it("opens a named file, where its edits can be saved", async () => {
    const { go, router } = await setup();
    edit("main.bean");
    edit("2026/card.bean");
    await go("/ledger/alice/books/journal");
    fireEvent.click(
      within(await question()).getByRole("link", { name: "2026/card.bean" }),
    );
    await waitFor(() =>
      expect(router.state.location).toMatchObject({
        pathname: `${FILES}/blob/main/2026/card.bean`,
        search: { editMode: true },
      }),
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(unsavedFiles(LEDGER)).toHaveLength(2);
  });

  it("drops every draft only once the reader has left without saving", async () => {
    const { go } = await setup();
    edit("main.bean");
    edit("2026/card.bean");
    await go("/ledger/alice/books/journal");
    const leave = within(await question()).getByRole("button", {
      name: "ledgerEditor.leaveWithoutSaving",
    });
    expect(unsavedFiles(LEDGER)).toHaveLength(2);
    await userEvent.click(leave);
    expect(
      await screen.findByRole("heading", { name: "Journal" }),
    ).toBeVisible();
    expect(unsavedFiles(LEDGER)).toEqual([]);
  });

  it("keeps the drafts, and asks again, when another question kept the reader here", async () => {
    const { go, at } = await setup();
    edit("main.bean");
    act(() => pageKeeps(true));
    await go("/ledger/alice/books/journal");
    await userEvent.click(
      within(await question()).getByRole("button", {
        name: "ledgerEditor.leaveWithoutSaving",
      }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(at()).toBe(`${FILES}/blob/main/main.bean`);

    // Moving on inside Files later, as Create File does once it saves, is not
    // the leave the reader agreed to.
    act(() => pageKeeps(false));
    await go(`${FILES}/tree/main/2026`);
    await waitFor(() => expect(at()).toBe(`${FILES}/tree/main/2026`));
    expect(unsavedFiles(LEDGER)).toEqual(["main.bean"]);

    await go("/ledger/alice/books/journal");
    expect(await question()).toHaveTextContent(
      "ledgerEditor.unsavedChangesInFile main.bean",
    );
    expect(at()).toBe(`${FILES}/tree/main/2026`);
  });

  it("goes on when a save lands while it is asking", async () => {
    const { go } = await setup();
    edit("main.bean");
    await go("/ledger/alice/books/journal");
    await question();
    act(() => set["main.bean"]!(null));
    expect(
      await screen.findByRole("heading", { name: "Journal" }),
    ).toBeVisible();
  });

  it("warns before the tab closes only while something is unsaved", async () => {
    const { block } = await setup();
    // The router's browser history asks this on `beforeunload`.
    const asks = () => {
      const [{ enableBeforeUnload }] = block.mock.lastCall!;
      return typeof enableBeforeUnload === "function"
        ? enableBeforeUnload()
        : enableBeforeUnload;
    };
    expect(asks()).toBe(false);
    edit("main.bean");
    expect(asks()).toBe(true);
  });
});
