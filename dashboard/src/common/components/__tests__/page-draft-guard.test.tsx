import { useState } from "react";
import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { PageDraftGuard } from "@/common/components/page-draft-guard";
import {
  pressBack,
  reloadIsWarned,
  renderAfterJournal,
} from "@/test/render-after-journal";

function NotesPage() {
  const [note, setNote] = useState("");
  return (
    <>
      <PageDraftGuard dirty={note !== ""} />
      <textarea
        aria-label="Note"
        value={note}
        onChange={(event) => setNote(event.target.value)}
      />
    </>
  );
}

const renderNotes = () =>
  renderAfterJournal(
    {
      path: "/ledger/$ledgerOwner/$ledgerName/notes",
      component: NotesPage,
      validateSearch: (search) => ({
        lang: typeof search.lang === "string" ? search.lang : undefined,
      }),
    },
    "/ledger/alice/books/notes",
  );

describe("PageDraftGuard", () => {
  it("keeps a draft through a language change without asking (w4/1088)", async () => {
    const user = userEvent.setup();
    const router = await renderNotes();
    const note = screen.getByRole("textbox", { name: "Note" });
    await user.type(note, "call the bank");

    // How useChangeLanguage moves `?lang=` into the address.
    act(() => {
      window.history.replaceState(
        window.history.state,
        "",
        "/ledger/alice/books/notes?lang=fr",
      );
      window.dispatchEvent(
        new PopStateEvent("popstate", { state: window.history.state }),
      );
    });
    await waitFor(() =>
      expect(router.state.location.search).toMatchObject({ lang: "fr" }),
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(note).toHaveValue("call the bank");
    expect(reloadIsWarned()).toBe(true);

    pressBack();
    expect(
      await screen.findByRole("dialog", { name: "Discard what you typed?" }),
    ).toBeVisible();
  });
});
