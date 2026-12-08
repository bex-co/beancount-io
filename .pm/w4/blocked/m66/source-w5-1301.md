# Saving one New Entry tab throws away another tab's draft without asking: open an account or add a note partway through a transaction, and the transaction is gone (gap in w2/123 and w4/256)

**Severity:** minor (typed work is lost; nothing wrong is saved). **Owner:** `dashboard` (client only). **Estimate:** 40–60 minutes including tests. **A2:** New Entry keeps a draft on every tab, so it looks safe to leave a half-typed transaction to open an account or add a note. Escape protects that transaction, but a successful save on another tab erases it. **Found by:** `/qa-find-bugs-dashboard` (`dashboard-qa` routine) on 2026-12-01 (13:34 UTC) against `https://beancount.io`, entry chunk `main-BBmi61Hs.js`. Local HEAD was `0cf9cf31f`. In the served chunk `ledger._ledgerOwner._ledgerName.journal-BTQpF6KT.js`, the source maps for the dialog's `index.tsx` and for `journal-page.tsx` match local source exactly, so this is not deployment lag. Isolated headless Chromium, English, UTC, signed in as the QA account, which owns the disposable ledger `<qa-owner>/qa-20261102-units-by-cost`. Each row below is one run from its own fresh browser context.

## Repro

1. Open **Journal → New Entry → Transaction**. Enter payee `qa-20261201-r11 draft`, narration `half-typed`, `Assets:Cash` with a blank amount, and `Assets:Later` with `40.00`. Don't save.
2. Switch to another tab and do one of the following:

| Width | Tab and action | Result |
| --- | --- | --- |
| 1440×1000 | **Account:** press Escape (control) | Asks **"Discard what you typed?"** |
| 1440×1000 | **Account:** enter `Assets:Qa-20261201-r11-Probe`, click **Create Account Entry** | Saved. The dialog closes without asking. |
| 390×844 | **Note:** enter `Assets:Cash` and `qa-20261201-r11 note`, click **Create Note Entry** | Saved. The dialog closes without asking. |

3. After each save, the only message is **"Entry created successfully"**. Open **New Entry** again from the same page. The Transaction tab is blank: the payee, narration, both accounts and the 40.00 are gone.

Both saves were real. The ledger was restored afterwards (see **Cleanup**).

**Expected:** a save ends only the draft it saved. If another tab has unsaved input, New Entry stays open, confirms the save, and shows that draft exactly as typed. If no other tab does, New Entry closes as it does now.

The Transaction form can already open a missing account with "Also open…" ([w3-routine/560](../../../w3-routine/done/560.md)), so the Account tab is not the only way to do that. It is still offered beside the draft. The same loss happened after saving a note, which has no such shortcut.

## Root cause

In `dashboard/src/features/journal/components/new-directive-dialog/index.tsx`:

- All four forms stay mounted while the dialog is open ([w4/256](../../done/256.md)), and `dirtyTabs` records which ones have unsaved input. `dirty` (`:88`) covers all four. Close, Escape and outside clicks check it through `requestLeave` (`:142-143`). This is why the control asks.
- All four forms call the same `handleSuccess` (`:121`). It calls `onOpenChange(false, { saved: true })` (`:124`), which skips `requestLeave` and never looks at the other tabs.
- The Journal page (`features/journal/pages/journal-page.tsx:435-451`) then removes `action=new-entry` from the URL with `ignoreBlocker: true`, so the Back guard doesn't ask either. Closing unmounts all four forms. The comment there says, "The dialog has already confirmed this close or saved the draft." That isn't true when another tab has a draft.

[w2/123](../../../w2/done/123.md) says to leave the close after a save as it is, because "a successful write is not a discard". That holds for the form that was saved, not for the others. Its tests cover a draft on a hidden tab, and a successful save, but never both together.

## Fix

- Tell `handleSuccess` which tab was saved. Check for unsaved input on the **other** tabs only. Don't use `dirty`: each form resets just before it calls `onSuccess` (for example, `transaction-form.tsx:297`, then `:317`). The dialog hears about that reset in an effect, so the saved tab can still count as unsaved.
- If another tab has a draft, keep the dialog open and switch to that tab, or to the first such tab in tab order. Move focus into its form. Keep every value, and don't show "Discard what you typed?".
- Still refresh the ledger, check the write's outcome and show its message. A newly opened account should appear in the draft's account list without a reload. A refresh or a failed refresh must not unmount the dialog.
- A saved entry also sends the Journal back to its first page, by clearing `offset`. If the dialog stays open, do this without closing it, or remember to do it when the dialog closes.
- Keep the session checks from w4/m33 and [w4/1078](../../done/1078.md), so a late save cannot close, reset or switch a newer draft. Keep the tabs locked while a save is running.
- Update the rule in `dashboard/AGENTS.md` ("a successful write closes directly (w2/123)") to say: unless another tab has a draft.

## Done when

- With a half-typed transaction, saving on the Account, Note or Balance tab keeps New Entry open on Transaction, with the payee, narration and every posting unchanged and focus inside the form. The saved form is blank, its entry is saved exactly once, and "Entry created successfully" appears. Saving the transaction then closes the dialog.
- The reverse also works: with a half-typed note, saving a transaction keeps the note. With two other drafts, both are kept.
- An account opened this way appears in the draft's account list without a reload.
- With no other draft, every tab closes after a save as it does now, with no question. If the save adds a ledger error, its warning still appears and the draft is still there.
- After a save that keeps New Entry open, Escape, Close, Back and reload still protect the remaining draft. Discarding it leaves the Journal on its first page, with the saved entry loaded.
- Tests use the real dialog and Journal navigation. They fail on the current code, and the existing tests in `discard-draft.test.tsx` still pass.
- `yarn format:check`, `yarn lint`, `yarn test` and `yarn build` pass in `dashboard/`. `python3 scripts/check-agent-guidance.py` passes at the repository root.

## Blast radius

`NewDirectiveDialog` has one caller, the Journal page. By source, all four forms share `handleSuccess`, so any of them can erase another's draft. Only the two saves in the table were run. The separate Open Account dialog on the Accounts page and Add Budget each have a single form, so no other tab can hold a draft. Entry Context is a separate editor and was not checked.

## Adjacent states

- **Save refused or failed:** the dialog stays open on that tab, and no draft changes. This already works that way.
- **Save result unknown** (`EntryWriteMaybeSavedError`): keep the current message. Don't treat it as a success or switch tabs.
- **Session ended:** keep the draft protection from [w5/1167](../../../w5/done/1167.md).
- **The reader left the page while saving:** don't reopen the dialog or navigate.

## Dedupe

Searched `.pm/**`, including `done/` and `blocked/`, for `handleSuccess`, `NewDirectiveDialog`, `dirtyTabs`, "another tab", "other tab", "hidden tab", and drafts lost after a save.

- [w4/256](../../done/256.md) (done) keeps drafts when switching tabs, but only until the dialog closes.
- [w2/123](../../../w2/done/123.md) and [w5/1166](../../../w5/done/1166.md) (done) ask before Close, Escape, outside clicks, Back and reload. Neither covers a save made while another tab has a draft.
- w4/m33 and [w4/1078](../../done/1078.md) (done) cover a save that finishes after the reader has moved on. Here the save finishes normally.
- [w5/1291](../../../w5/done/1291.md) (done) fixes the wrong message after some saves. [w5/1248](../../../w5/done/1248.md) (open) changes what the Journal shows after saving a note or account. Both affect what happens after a save, so coordinate with them.

## Cleanup

The probes were commits `ce8a911` (account) and `46ceed9` (note). Commit `1474e1a` restored `main.bean` byte for byte (blob `64a178bd`, 3,008 bytes, 0 ledger errors, only `main.bean` loaded). Only those three commits remain in the history.

**Not checked:** saving on the Balance or Transaction tab while another tab has a draft, other languages, Firefox, Safari, and a live fix.
