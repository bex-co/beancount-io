import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { describe, expect, it, vi, beforeEach } from "vitest";
import { EditActionBar, EditModeToolbar } from "../file-edit-mode";
import { alignAmounts } from "../text-editor-utils";

vi.mock("@/common/hooks/use-translations", () => ({
  useTranslations: () => ({ t: (key: string) => key }),
}));
vi.mock("@/common/components/ledger-permission/write", () => ({
  LedgerWritePermission: ({ children }: { children: React.ReactNode }) =>
    children,
}));
vi.mock("../../../hooks/use-platform", () => ({
  useIsMac: () => true,
}));
vi.mock("../text-editor-utils", () => ({
  alignAmounts: vi.fn(),
  toggleComment: vi.fn(),
  foldAll: vi.fn(),
  unfoldAll: vi.fn(),
}));

const focus = vi.fn();
const onSave = vi.fn();
const onDiscard = vi.fn();
const onDone = vi.fn();

type Props = ComponentProps<typeof EditModeToolbar>;

function toolbar(overrides: Partial<Props> = {}) {
  return (
    <EditModeToolbar
      editorRef={{ current: { focus } as never }}
      filename="main.bean"
      fileContent={{ content: "eA==", size: 1 } as never}
      isDirty
      isSaving={false}
      onSave={onSave}
      onDiscard={onDiscard}
      onDone={onDone}
      onDelete={vi.fn()}
      {...overrides}
    />
  );
}

const button = (name: string) => screen.getByRole("button", { name });
const openMenu = async (user: ReturnType<typeof userEvent.setup>) =>
  user.click(button("common.moreActions"));

beforeEach(() => {
  vi.clearAllMocks();
});

describe("EditModeToolbar's Save", () => {
  it("is one button that says whether anything is left to save", async () => {
    const user = userEvent.setup();
    const view = render(toolbar());
    const save = button("common.save");
    await user.click(save);
    expect(onSave).toHaveBeenCalledTimes(1);

    view.rerender(toolbar({ isSaving: true }));
    expect(button("common.saving")).toBe(save);
    await user.click(save);

    view.rerender(toolbar({ isDirty: false }));
    expect(button("ledgerEditor.saved")).toBe(save);
    await user.click(save);
    // Neither a save under way nor a saved file sends another.
    expect(onSave).toHaveBeenCalledTimes(1);
  });

  it("keeps focus through a save, ready for a retry if it fails (w4/970)", async () => {
    const user = userEvent.setup();
    const view = render(toolbar());
    const save = button("common.save");
    save.focus();
    await user.keyboard("{Enter}");
    view.rerender(toolbar({ isSaving: true }));
    expect(save).toHaveFocus();
    expect(save).toBeEnabled();
    expect(save).toHaveAttribute("aria-disabled", "true");

    view.rerender(toolbar());
    expect(save).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(onSave).toHaveBeenCalledTimes(2);
  });

  it("keeps every control named at every width (w4/240)", () => {
    render(toolbar({ onNewTransaction: vi.fn() }));
    for (const name of [
      "ledgerEditor.newTransaction",
      "common.save",
      "ledgerEditor.doneEditing",
    ]) {
      expect(button(name)).toBeInTheDocument();
    }
    expect(button("common.moreActions")).toBeInTheDocument();
  });
});

describe("EditModeToolbar's edits", () => {
  it("leaves at once when there is nothing to lose", async () => {
    render(toolbar({ isDirty: false }));
    await userEvent.click(button("ledgerEditor.doneEditing"));
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(onDiscard).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it.each([
    ["Keep editing", "keep"],
    ["Escape", "escape"],
  ])("keeps them, and the reader in the editor, on %s", async (_name, how) => {
    const user = userEvent.setup();
    render(toolbar());
    await user.click(button("ledgerEditor.doneEditing"));
    const dialog = await screen.findByRole("dialog");
    if (how === "escape") await user.keyboard("{Escape}");
    else {
      await user.click(
        within(dialog).getByRole("button", { name: "common.keepEditing" }),
      );
    }
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(focus).toHaveBeenCalled());
    expect(onDiscard).not.toHaveBeenCalled();
    expect(onDone).not.toHaveBeenCalled();
  });

  it("drops them only once confirmed, and then leaves", async () => {
    const user = userEvent.setup();
    render(toolbar());
    await user.click(button("ledgerEditor.doneEditing"));
    expect(onDiscard).not.toHaveBeenCalled();
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", {
        name: "common.discardDraft",
      }),
    );
    expect(onDiscard).toHaveBeenCalledTimes(1);
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["nothing to discard", { isDirty: false }],
    ["a save under way", { isSaving: true }],
  ])("offers no discard with %s", async (_why, state) => {
    const user = userEvent.setup();
    render(toolbar(state));
    await openMenu(user);
    expect(
      await screen.findByRole("menuitem", {
        name: "ledgerEditor.discardChanges",
      }),
    ).toHaveAttribute("aria-disabled", "true");
  });

  it("stays put while a save is under way", async () => {
    render(toolbar({ isSaving: true }));
    await userEvent.click(button("ledgerEditor.doneEditing"));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(onDone).not.toHaveBeenCalled();
  });
});

describe("EditModeToolbar's tools", () => {
  it("hand focus to the text they change", async () => {
    const user = userEvent.setup();
    render(toolbar());
    await openMenu(user);
    await user.click(
      await screen.findByRole("menuitem", {
        name: /ledgerEditor\.alignAmounts/,
      }),
    );
    expect(alignAmounts).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(focus).toHaveBeenCalled());
  });

  it("align amounts at the ledger's currency column as it is when chosen", async () => {
    const user = userEvent.setup();
    let column: number | undefined = 50;
    render(toolbar({ currencyColumn: () => column }));
    const align = async () => {
      await openMenu(user);
      await user.click(
        await screen.findByRole("menuitem", {
          name: /ledgerEditor\.alignAmounts/,
        }),
      );
    };
    await align();
    expect(alignAmounts).toHaveBeenLastCalledWith(
      expect.objectContaining({ focus }),
      50,
    );
    column = undefined;
    await align();
    // alignAmounts falls back to Fava's default, column 61.
    expect(alignAmounts).toHaveBeenLastCalledWith(
      expect.objectContaining({ focus }),
      undefined,
    );
  });

  it("return focus to the menu's button when it is only closed", async () => {
    const user = userEvent.setup();
    render(toolbar());
    await openMenu(user);
    await screen.findByRole("menu");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(button("common.moreActions")).toHaveFocus());
    expect(focus).not.toHaveBeenCalled();
  });

  it("start a transaction only in a file that holds them", async () => {
    const onNewTransaction = vi.fn();
    const view = render(toolbar());
    expect(
      screen.queryByRole("button", { name: "ledgerEditor.newTransaction" }),
    ).toBeNull();
    view.rerender(toolbar({ onNewTransaction }));
    await userEvent.click(button("ledgerEditor.newTransaction"));
    expect(onNewTransaction).toHaveBeenCalledWith(
      expect.objectContaining({ focus }),
    );
  });
});

describe("a phone's action bar", () => {
  const bar = (overrides = {}) => (
    <EditActionBar
      editorRef={{ current: { focus } as never }}
      isDirty
      isSaving={false}
      onSave={onSave}
      {...overrides}
    />
  );

  it("takes Save and New Transaction over from the title row", () => {
    render(toolbar({ compact: true, onNewTransaction: vi.fn() }));
    expect(
      screen.queryByRole("button", { name: "common.save" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "ledgerEditor.newTransaction" }),
    ).not.toBeInTheDocument();
    // Leaving the editor and the file's menu stay in the row.
    expect(button("ledgerEditor.doneEditing")).toBeInTheDocument();
    expect(button("common.moreActions")).toBeInTheDocument();
  });

  it("saves, and starts a transaction, but neither during a save", async () => {
    const user = userEvent.setup();
    const onNewTransaction = vi.fn();
    const view = render(bar({ onNewTransaction }));
    await user.click(button("ledgerEditor.newTransaction"));
    await user.click(button("common.save"));
    expect(onNewTransaction).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledTimes(1);

    view.rerender(bar({ onNewTransaction, isSaving: true }));
    await user.click(button("ledgerEditor.newTransaction"));
    await user.click(button("common.saving"));
    expect(onNewTransaction).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledTimes(1);
  });

  it("offers only Save in a file that holds no transactions", () => {
    render(bar());
    expect(screen.getAllByRole("button")).toEqual([button("common.save")]);
  });
});
