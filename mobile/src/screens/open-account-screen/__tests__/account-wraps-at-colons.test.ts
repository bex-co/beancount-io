import { brokenLabels } from "../../../common/__tests__/fixtures/account-text";
import { openForm } from "./fixtures/open-form";

// w23-routine/413: at AX2 the preview under the name read "Will be created as" /
// "Expenses:Entertainment:Str" / "eaming:Subscriptions": UAX #14 does not break
// at a colon between letters, so iOS broke the unbroken name by character. The
// field beside the root shows only a few letters there, so the preview is
// where the whole typed name is read. It and the "already open" notice now
// draw the account with a break after each colon, as Accounts, New Transaction
// and the account detail header do. The field, the save and the duplicate
// check keep the plain name.

const ZWSP = String.fromCharCode(0x200b);
const STREAMING = "Expenses:Entertainment:Streaming";

describe("Open Account's composed name at AX2 (w23-routine/413)", () => {
  it("breaks the preview only after a colon", () => {
    const form = openForm(`${STREAMING}:Subscriptions`);
    expect(form.preview().map((text) => text.split(ZWSP))).toEqual([
      [
        "Will be created as Expenses:",
        "Entertainment:",
        "Streaming:",
        "Subscriptions",
      ],
    ]);
  });

  it("follows the name as it is typed", () => {
    const form = openForm("");
    expect(form.preview()).toEqual([]);
    form.typeName("Entertainment:Str");
    expect(form.preview().map((text) => text.split(ZWSP))).toEqual([
      ["Will be created as Expenses:", "Entertainment:", "Str"],
    ]);
  });

  it("breaks the account in the already-open notice only after a colon", () => {
    const form = openForm(STREAMING, [STREAMING]);
    expect(form.preview()).toEqual([]);
    expect(form.notices().map((text) => text.split(ZWSP))).toEqual([
      [
        "Expenses:",
        "Entertainment:",
        "Streaming is already open in this ledger.",
      ],
    ]);
  });

  // w23-routine/414: the preview's Text had no label of its own, so VoiceOver
  // got "Will be created as Expenses:<U+200B>Entertainment:<U+200B>…", and
  // the notice was labelled and announced with the breaks too.
  it("reads the preview to VoiceOver without the breaks", () => {
    const form = openForm(`${STREAMING}:Subscriptions`);
    expect(
      form.previewTexts().map((text) => text.props.accessibilityLabel),
    ).toEqual([`Will be created as ${STREAMING}:Subscriptions`]);
    expect(brokenLabels(form.tree())).toEqual([]);
  });

  it("labels and announces the already-open notice without the breaks", () => {
    const form = openForm(STREAMING, [STREAMING]);
    expect(form.spokenNotices()).toEqual([
      `${STREAMING} is already open in this ledger.`,
    ]);
  });

  it("keeps the typed field and the saved account plain", async () => {
    const form = openForm(`${STREAMING}:Subscriptions`);
    expect(form.input().props.value).toBe(
      "Entertainment:Streaming:Subscriptions",
    );
    await form.pressDone();
    expect(form.sent.map((input) => input.account)).toEqual([
      `${STREAMING}:Subscriptions`,
    ]);
  });
});
