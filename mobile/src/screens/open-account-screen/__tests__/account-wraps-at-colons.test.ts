import { I18n } from "i18n-js";
import type { AccountLine } from "../../../common/account-util";
import { brokenLabels } from "../../../common/__tests__/fixtures/account-text";
import {
  loadScreen,
  type Node,
} from "../../../common/__tests__/fixtures/render-screen";
import { en } from "../../../translations/en";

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

function openForm(prefill: string) {
  const i18n = new I18n({ en });
  i18n.locale = "en";
  const sent: { account: string }[] = [];
  const screen = loadScreen({
    file: "screens/open-account-screen/open-account-screen.tsx",
    component: "OpenAccountScreenComponent",
    real: [
      "./account-name",
      "./open-date",
      "@/common/account-util",
      "@/common/bidi",
      "@/common/draft-dirty",
      "@/common/format-util",
    ],
    modules: {
      "react-native": {
        StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
        Pressable: "Pressable",
        ScrollView: "ScrollView",
        Text: "Text",
        TextInput: "TextInput",
        TouchableOpacity: "TouchableOpacity",
        View: "View",
        useWindowDimensions: () => ({ fontScale: 2.143 }),
      },
      "expo-router": {
        Stack: { Screen: "Stack.Screen" },
        useRouter: () => ({
          back: () => undefined,
          canGoBack: () => true,
          replace: () => undefined,
        }),
      },
      "@/common/hooks/use-single-entry-write": {
        useSingleEntryWrite: () => ({
          writeEntry: async (input: { account: string }) => {
            sent.push(input);
            return { ok: false, message: "Refused" };
          },
          loading: false,
        }),
      },
      "@/common/hooks/use-ledger-meta": {
        useLedgerMeta: () => ({
          data: { accounts: [STREAMING], currencies: ["USD"] },
          currencies: ["USD"],
          error: undefined,
        }),
      },
      "@/common/hooks/use-account-close-dates": {
        useAccountCloseDates: () => ({ get: () => undefined }),
      },
      "@/common/hooks/use-ledger-root-names": {
        useLedgerRootNames: () => ({}),
      },
      "@/common/hooks/use-route-params": {
        useRouteParams: () => ({ prefill, prefillRoot: "Expenses" }),
      },
      "@/common/hooks/use-today": { useToday: () => "2026-12-13" },
      "@/common/hooks/use-is-here": { useIsHere: () => () => true },
      "@/common/hooks/use-translations": {
        useTranslations: () => ({
          t: (key: string, values?: Record<string, unknown>) =>
            i18n.t(key, values),
          locale: "en",
        }),
      },
      "@/common/hooks/use-theme-style": { useThemeStyle: () => ({}) },
      "@/components/inline-error": { InlineError: "InlineError" },
      "@/common/rtl": {
        LEADING_TEXT_ALIGN: "left",
        directionalIcon: (name: string) => name,
      },
    },
  });
  screen.render();
  const input = () =>
    screen.find((el) => el.props.testID === "open-account-name-input");
  const done = (): Node =>
    screen.find((el) => el.type === "Stack.Screen").props.options.headerRight();
  return {
    sent,
    input,
    typeName: (text: string) => {
      input().props.onChangeText(text);
      screen.render();
    },
    previewTexts: () =>
      screen.findAll(
        (el) =>
          el.type === "Text" && String(el.props.key).startsWith("preview-"),
      ),
    preview: () =>
      screen
        .findAll(
          (el) =>
            el.type === "Text" && String(el.props.key).startsWith("preview-"),
        )
        .map((el) => el.children.join("")),
    notices: () =>
      screen
        .findAll((el) => el.type === "InlineError")
        .map((el) => (el.props.message as AccountLine).shown),
    spokenNotices: () =>
      screen
        .findAll((el) => el.type === "InlineError")
        .map((el) => (el.props.message as AccountLine).spoken),
    tree: () => screen.render(),
    pressDone: () => done().props.onPress() as Promise<void>,
  };
}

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
    const form = openForm(STREAMING);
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
    const form = openForm(STREAMING);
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
