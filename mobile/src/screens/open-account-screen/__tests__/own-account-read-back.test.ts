import { openForm } from "./fixtures/open-form";

// w23-routine/562: the form closes once the ledger is read back, and the new
// account in that answer turned "Will be created as" into a red "already open".
const WALLET = "Assets:Wallet";
const PREVIEW = "Will be created as Assets:Wallet";
const ALREADY_OPEN = "Assets:Wallet is already open in this ledger.";
const NOT_CONFIRMED = "The server didn't confirm the save.";

/** Done tapped on a new account, its save on its way. */
function openWallet() {
  const accounts = ["Assets:Cash"];
  const form = openForm(WALLET, accounts);
  const save = form.holdSave();
  const pressed = form.pressDone();
  form.tree();
  return {
    /** The account list lands, the new account in it. */
    readBack: () => {
      accounts.push(WALLET);
      form.tree();
    },
    settle: async (result: { ok: boolean; message?: string }) => {
      save.settle(result);
      await pressed;
      form.tree();
    },
    says: () =>
      [...form.preview(), ...form.notices()].map((text) =>
        text.replace(/\u200b/g, ""),
      ),
    canSubmit: form.canSubmit,
  };
}

describe("Open Account when its own account is read back", () => {
  it("does not call it already open, before or after the save ends", async () => {
    const form = openWallet();
    expect(form.says()).toEqual([PREVIEW]);
    form.readBack();
    expect(form.says()).toEqual([PREVIEW]);
    await form.settle({ ok: true });
    expect(form.says()).toEqual([PREVIEW]);
    expect(form.canSubmit()).toBe(false);
  });

  it("does not when the list lands after the wait for it", async () => {
    const form = openWallet();
    await form.settle({ ok: true });
    form.readBack();
    expect(form.says()).toEqual([PREVIEW]);
    expect(form.canSubmit()).toBe(false);
  });

  it("does once a save without an answer turns out to have landed", async () => {
    const form = openWallet();
    await form.settle({ ok: false, message: NOT_CONFIRMED });
    expect(form.says()).toEqual([PREVIEW, NOT_CONFIRMED]);
    expect(form.canSubmit()).toBe(true);
    form.readBack();
    expect(form.says()).toEqual([ALREADY_OPEN, NOT_CONFIRMED]);
    expect(form.canSubmit()).toBe(false);
  });
});
