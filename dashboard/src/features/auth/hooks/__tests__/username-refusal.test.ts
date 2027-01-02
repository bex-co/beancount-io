import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { CombinedGraphQLErrors } from "@apollo/client/errors";
import { useOtpForm } from "../use-otp-form";
import { useRegisterForm } from "../use-register-form";

// A username can be refused at the form, or after the code from the mail,
// because only the Git host knows the names that it reserves. "Refresh and try
// again" helps with neither: the reader has to choose another (w31-routine/794).
// The form says it on the field, and so gets it as an answer (w31-routine/795).

const { mutate } = vi.hoisted(() => ({ mutate: vi.fn() }));
vi.mock("@apollo/client/react", () => ({ useMutation: () => [mutate] }));

const refuseWith = (extensions: Record<string, unknown>) =>
  mutate.mockRejectedValueOnce(
    new CombinedGraphQLErrors({
      errors: [{ message: "Username conflict: user is reserved", extensions }],
    }),
  );

const STEPS = {
  form: async () => {
    const { result } = renderHook(() =>
      useRegisterForm({ onSuccess: vi.fn(), onSignedIn: vi.fn() }),
    );
    const refusal = await act(() =>
      result.current.onSubmit({
        email: "pat@example.org",
        username: "user",
        password: "password123",
        confirmPassword: "password123",
      }),
    );
    if (!refusal) return result.current.serverError;
    expect(result.current.serverError).toBe("");
    expect(refusal.field).toBe("username");
    return refusal.message;
  },
  code: async () => {
    const { result } = renderHook(() =>
      useOtpForm({ sessionId: "s-1", onSuccess: vi.fn() }),
    );
    await act(() => result.current.onSubmit({ otp: "1234" }));
    return result.current.serverError;
  },
};

describe.each(Object.entries(STEPS))("a refusal at the %s", (_step, submit) => {
  beforeEach(() => mutate.mockReset());

  it.each([
    ["USERNAME_RESERVED", "This username is reserved. Choose another one."],
    ["USERNAME_TAKEN", "This username is taken. Choose another one."],
  ])("for %s says so", async (reasonCode, message) => {
    refuseWith({ code: "CONFLICT", reasonCode });
    expect(await submit()).toBe(message);
  });

  // After the code, a name from before the rule had its last part. "Some of
  // the information provided is invalid" read as a wrong code.
  it("for a name outside the rule says what is wrong with it", async () => {
    refuseWith({ code: "BAD_USER_INPUT", field: "username" });
    expect(await submit()).toBe(
      "Each underscore in a username must have a letter or number on both sides",
    );
  });

  it("for another conflict keeps the shared message", async () => {
    refuseWith({ code: "CONFLICT", resource: "User" });
    expect(await submit()).toBe(
      "This change conflicts with the current state. Please refresh and try again.",
    );
  });
});

it("still says that a code was wrong", async () => {
  refuseWith({ code: "UNAUTHENTICATED" });
  expect(await STEPS.code()).toBe("An error occurred during OTP verification");
});
