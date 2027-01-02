import { randomBytes } from "node:crypto";
import { expect } from "@playwright/test";
import { env } from "./env.ts";

export interface Account {
  firstName: string;
  lastName: string;
  email: string;
  username: string;
  password: string;
}

export function newAccount(): Account {
  const suffix = randomBytes(5).toString("hex");
  return {
    firstName: "Smoke",
    lastName: "Test",
    email: `smoke_${suffix}@test.beancount.io`,
    username: `smoke_${suffix}`,
    // The password policy refuses one like the username or the email.
    password: `Aa1!${randomBytes(12).toString("hex")}`,
  };
}

/** The code the sign-up email carries, once the API has made it. */
export async function signUpCode(email: string): Promise<string> {
  let code = "";
  await expect(async () => {
    const response = await fetch(`${env.apiUrl}/api/admin/get-signup-otp`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-admin-token": env.adminToken,
      },
      body: JSON.stringify({ email }),
    });
    const text = await response.text();
    expect(response.status, text).toBe(200);
    code = (JSON.parse(text) as { otp: string }).otp;
  }).toPass({ timeout: 10_000 });
  return code;
}

async function mutate<Data>(
  query: string,
  variables: Record<string, unknown>,
): Promise<Data> {
  const response = await fetch(`${env.apiUrl}/api-gateway/`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query, variables }),
  });
  const { data, errors } = (await response.json()) as {
    data?: Data;
    errors?: unknown;
  };
  if (!data || errors) {
    throw new Error(`The API refused: ${JSON.stringify(errors)}`);
  }
  return data;
}

/** An account made without a browser. The Free plan holds one ledger. */
export async function createAccount(options: {
  withDefaultLedger: boolean;
}): Promise<Account> {
  const account = newAccount();
  const { signUp } = await mutate<{ signUp: { sessionId: string } }>(
    `mutation SignUp($email: String!, $password: String!, $firstName: String!, $lastName: String!, $username: String, $withDefaultLedger: Boolean) {
      signUp(email: $email, password: $password, firstName: $firstName, lastName: $lastName, username: $username, withDefaultLedger: $withDefaultLedger) {
        sessionId
      }
    }`,
    { ...account, ...options },
  );
  await mutate(
    `mutation VerifyOtp($sessionId: String!, $otp: String!) {
      verifySignUpOtp(sessionId: $sessionId, otp: $otp) { token }
    }`,
    { sessionId: signUp.sessionId, otp: await signUpCode(account.email) },
  );
  return account;
}
