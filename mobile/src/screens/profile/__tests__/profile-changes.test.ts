import {
  profileChanges,
  usernameAllowed,
  usernameErrorKey,
} from "../profile-changes";

const saved = { firstName: "Ada", lastName: "", username: "ada" };

describe("profileChanges", () => {
  it("writes nothing for an untouched or whitespace-only edit", () => {
    expect(profileChanges(saved, { ...saved })).toEqual({});
    expect(
      profileChanges(saved, { ...saved, firstName: " Ada ", username: "ada " }),
    ).toEqual({});
  });

  it("sends both names when either changes, since the API clears a missing one", () => {
    expect(profileChanges(saved, { ...saved, lastName: " Lovelace" })).toEqual({
      name: { firstName: "Ada", lastName: "Lovelace" },
    });
  });

  it("renames only when the username changed", () => {
    expect(profileChanges(saved, { ...saved, username: "lovelace" })).toEqual({
      username: "lovelace",
    });
  });
});

// w23-routine/502: Save tapped before a Pinyin word was chosen sent the
// keyboard's U+2006 in the names, and refused a username that follows the rule.
describe("a Pinyin word not chosen yet", () => {
  it("is saved without the keyboard's gaps", () => {
    expect(
      profileChanges(saved, {
        firstName: "xiao\u2006ming",
        lastName: "wang\u2006",
        username: "xiao\u2006ming",
      }),
    ).toEqual({
      name: { firstName: "xiaoming", lastName: "wang" },
      username: "xiaoming",
    });
    expect(usernameAllowed("ada", "xiao\u2006ming")).toBe(true);
    expect(usernameAllowed("ada", "xiao\u00a0ming")).toBe(false);
  });

  it("already in a stored name is no edit, and can be corrected", () => {
    const stored = { ...saved, firstName: "xiao\u2006ming" };
    expect(profileChanges(stored, { ...stored })).toEqual({});
    expect(profileChanges(stored, { ...stored, lastName: "Wang" })).toEqual({
      name: { firstName: "xiao\u2006ming", lastName: "Wang" },
    });
    expect(
      profileChanges(stored, { ...stored, firstName: "xiaoming" }),
    ).toEqual({ name: { firstName: "xiaoming", lastName: "" } });
  });
});

const apiError = (code: string, message = "refused", reasonCode?: string) => ({
  graphQLErrors: [{ message, extensions: { code, reasonCode } }],
});

describe("usernameErrorKey", () => {
  it("reads the API's CONFLICT code as a taken username", () => {
    expect(
      usernameErrorKey(apiError("CONFLICT", "Username conflict: lovelace")),
    ).toBe("profileUsernameTaken");
    expect(
      usernameErrorKey(apiError("CONFLICT", "refused", "USERNAME_TAKEN")),
    ).toBe("profileUsernameTaken");
  });

  it("does not call a reserved username taken", () => {
    expect(
      usernameErrorKey(apiError("CONFLICT", "refused", "USERNAME_RESERVED")),
    ).toBe("profileUsernameReserved");
  });

  it("reads BAD_USER_INPUT as a name outside the rule, on the field", () => {
    // Refused renames used to land in the generic "Failed to save" (w0/036).
    expect(usernameErrorKey(apiError("BAD_USER_INPUT"))).toBe(
      "profileUsernameRule",
    );
  });

  it("does not guess from message text", () => {
    // A merge conflict or any other failure mentioning "conflict" is not a
    // taken username; only the typed code says so.
    expect(usernameErrorKey(new Error("Username conflict: lovelace"))).toBe(
      null,
    );
    expect(
      usernameErrorKey(apiError("INTERNAL_SERVER_ERROR", "conflict")),
    ).toBe(null);
    expect(usernameErrorKey(undefined)).toBe(null);
  });
});

describe("usernameAllowed", () => {
  // Sign-up's rule: 1–20 of a–z and 0–9, with single underscores between them
  // (w0/036, w31-routine/795).
  it("accepts a new name inside the rule", () => {
    for (const name of ["lovelace", "ada_1815", "a_b_9", "a", "a".repeat(20)]) {
      expect(usernameAllowed("ada", name)).toBe(true);
    }
  });

  it("refuses a new name sign-up would refuse", () => {
    for (const name of [
      "José",
      "Ada",
      "ada.lovelace",
      "ada-lovelace",
      "ada lovelace",
      "a".repeat(21),
      "john_",
      "_john",
      "a__b",
      "_",
    ]) {
      expect(usernameAllowed("ada", name)).toBe(false);
    }
  });

  it("trims before checking, as the save does", () => {
    expect(usernameAllowed("ada", "  lovelace ")).toBe(true);
  });

  it("lets an unchanged name that predates the rule be saved", () => {
    expect(usernameAllowed("john.doe", "john.doe")).toBe(true);
    expect(usernameAllowed("john.doe", " john.doe ")).toBe(true);
    expect(usernameAllowed("john.doe", "john.doe2")).toBe(false);
    expect(usernameAllowed("john_", "john_")).toBe(true);
    expect(usernameAllowed("john_", "john__")).toBe(false);
    expect(
      profileChanges(
        { ...saved, username: "john_" },
        { firstName: "John", lastName: "", username: "john_" },
      ),
    ).toEqual({ name: { firstName: "John", lastName: "" } });
  });
});
