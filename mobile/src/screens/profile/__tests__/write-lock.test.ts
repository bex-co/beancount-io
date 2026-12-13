import {
  fakeHookForm,
  heldWrite,
  loadScreen,
} from "../../../common/__tests__/fixtures/render-screen";

// w23-routine/402: Profile's fields took edits while Save's writes were on
// their way, and the screen closed over them when the writes it had already
// sent landed. They now hold still until the writes settle, and a failed save
// frees them again.
function openProfile() {
  const write = heldWrite<unknown>();
  const guard: { writing?: boolean } = {};
  const { form, module: hookForm } = fakeHookForm({
    firstName: "Ada",
    lastName: "Lovelace",
    username: "ada",
  });
  const screen = loadScreen({
    file: "screens/profile/profile-screen.tsx",
    component: "ProfileScreen",
    expand: ["Controller"],
    real: ["./profile-changes"],
    modules: {
      "react-native": {
        Platform: { OS: "ios" },
        StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
        KeyboardAvoidingView: "KeyboardAvoidingView",
        Pressable: "Pressable",
        ScrollView: "ScrollView",
        Text: "Text",
        TextInput: "TextInput",
        View: "View",
        useWindowDimensions: () => ({ fontScale: 1 }),
      },
      "expo-router": {
        Stack: { Screen: "Stack.Screen" },
        router: {
          back: () => undefined,
          canGoBack: () => true,
          replace: () => undefined,
        },
      },
      "react-hook-form": hookForm,
      "@/common/hooks/use-unsaved-changes-guard": {
        useUnsavedChangesGuard: (
          _dirty: boolean,
          _leavingSaved: unknown,
          writing: boolean,
        ) => {
          guard.writing = writing;
        },
      },
      "@/generated-graphql/graphql": {
        useUpdateProfileMutation: () => [write.run],
        useUpdateUsernameMutation: () => [write.run],
      },
      "@/common/hooks/use-current-user": {
        useCurrentUser: () => ({
          user: {
            firstName: "Ada",
            lastName: "Lovelace",
            username: "ada",
            email: "ada@example.com",
            avatarUrl: "",
          },
          displayName: "Ada Lovelace",
          loading: false,
        }),
      },
      "@/common/user-display": { isGravatarUrl: () => false },
      "@/common/hooks/use-is-here": { useIsHere: () => () => true },
      "@/common/hooks/use-translations": {
        useTranslations: () => ({ t: (key: string) => key }),
      },
      "@/common/hooks/use-theme-style": { useThemeStyle: () => ({}) },
    },
  });
  screen.render();

  const field = (testID: string) =>
    screen.find((el) => el.props.testID === testID);
  const footer = () =>
    screen.find(
      (el) =>
        typeof el.type === "function" &&
        (el.type as { name: string }).name === "ProfileFooter",
    );

  return {
    form,
    write,
    guard,
    render: screen.render,
    type: (testID: string, text: string) => {
      field(testID).props.onChangeText(text);
      screen.render();
    },
    save: () => {
      footer().props.onSave();
      screen.render();
    },
    rootError: () => footer().props.rootError,
    /** Whether each field refuses edits: first name, last name, username. */
    held: () =>
      ["profile-first-name", "profile-last-name", "profile-username"].map(
        (testID) => field(testID).props.editable === false,
      ),
  };
}

describe("Profile while Save's writes are on their way", () => {
  it("takes edits before Save", () => {
    const profile = openProfile();
    profile.type("profile-first-name", "Augusta");
    expect(profile.held()).toEqual([false, false, false]);
  });

  it("holds every field still until the writes settle", async () => {
    const profile = openProfile();
    profile.type("profile-first-name", "Augusta");
    profile.save();
    expect(profile.write.writing).toBe(true);
    expect(profile.guard.writing).toBe(true);
    expect(profile.held()).toEqual([true, true, true]);

    profile.write.fail(new Error("offline"));
    await profile.form.submitted;
    profile.render();
    expect(profile.held()).toEqual([false, false, false]);
    expect(profile.rootError()).toBe("saveFailed");
  });
});
