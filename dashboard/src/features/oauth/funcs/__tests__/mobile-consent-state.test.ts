import { describe, expect, it } from "vitest";
import {
  initialMobileOAuthConsentState,
  mobileOAuthConsentReducer,
  type MobileOAuthConsentState,
} from "../mobile-consent-state";

function transition(
  state: MobileOAuthConsentState,
  action: Parameters<typeof mobileOAuthConsentReducer>[1],
) {
  return mobileOAuthConsentReducer(state, action);
}

describe("mobile OAuth consent state", () => {
  it("goes from registration through OTP into approval", () => {
    let state: MobileOAuthConsentState = { step: "login" };
    state = transition(state, { type: "show_register" });
    state = transition(state, {
      type: "registration_submitted",
      sessionId: "otp-session",
      email: "ada@example.test",
    });
    expect(state).toEqual({
      step: "otp",
      sessionId: "otp-session",
      email: "ada@example.test",
    });
    state = transition(state, { type: "authenticated" });
    expect(state).toEqual({ step: "approve" });
  });

  it("returns an account switch to login", () => {
    expect(transition({ step: "approve" }, { type: "show_login" })).toEqual({
      step: "login",
    });
  });

  it("moves between login and password recovery without losing the consent flow", () => {
    const recovery = transition(
      { step: "login" },
      { type: "show_forgot_password" },
    );
    expect(recovery).toEqual({ step: "forgot_password" });
    expect(transition(recovery, { type: "show_login" })).toEqual({
      step: "login",
    });
  });

  it("moves a password login directly to account-wide approval", () => {
    expect(transition({ step: "login" }, { type: "authenticated" })).toEqual({
      step: "approve",
    });
  });

  it("lets a signed-in browser keep its account or start a fresh registration", () => {
    const chooser: MobileOAuthConsentState = {
      step: "choose_account",
      email: "old@example.test",
    };
    expect(transition(chooser, { type: "authenticated" })).toEqual({
      step: "approve",
    });
    expect(transition(chooser, { type: "show_register" })).toEqual({
      step: "register",
    });
  });
});

describe("initialMobileOAuthConsentState", () => {
  it("opens a signed-out browser on login unless the app said Sign Up", () => {
    expect(
      initialMobileOAuthConsentState({
        userProfile: null,
        screenHint: undefined,
      }),
    ).toEqual({ step: "login" });
    expect(
      initialMobileOAuthConsentState({
        userProfile: null,
        screenHint: "signup",
      }),
    ).toEqual({ step: "register" });
  });

  it("never approves a signed-in browser silently when the app said Sign Up", () => {
    const userProfile = { email: "ada@example.test" };
    expect(
      initialMobileOAuthConsentState({ userProfile, screenHint: undefined }),
    ).toEqual({ step: "approve" });
    expect(
      initialMobileOAuthConsentState({ userProfile, screenHint: "signup" }),
    ).toEqual({
      step: "choose_account",
      email: "ada@example.test",
      alternative: "register",
    });
  });

  // w21/153: the app's first Sign In after a sign-out, with the browser still
  // signed in to the previous account.
  it("asks which account after the app signed out, offering a fresh sign-in", () => {
    expect(
      initialMobileOAuthConsentState({
        userProfile: { email: "ada@example.test" },
        screenHint: "select_account",
      }),
    ).toEqual({
      step: "choose_account",
      email: "ada@example.test",
      alternative: "login",
    });
    expect(
      initialMobileOAuthConsentState({
        userProfile: null,
        screenHint: "select_account",
      }),
    ).toEqual({ step: "login" });
  });
});
