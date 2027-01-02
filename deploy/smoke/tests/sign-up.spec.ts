import { test } from "@playwright/test";
import { newAccount } from "../lib/accounts.ts";
import { hydrated, logIn, signUp } from "../lib/pages.ts";

test("a reader signs up with the emailed code, logs out, and logs back in", async ({
  page,
}) => {
  const account = newAccount();
  await page.goto("/auth/sign-up");
  await signUp(page, account);
  await page.waitForURL("**/auth/welcome");

  // A typed address asks before it signs out.
  await page.goto("/auth/logout");
  const logOut = page.getByRole("button", { name: "Logout", exact: true });
  await hydrated(logOut);
  await logOut.click();
  await page.waitForURL("**/auth/login**");

  await logIn(page, account);
  await page.waitForURL(/\/(auth\/welcome|ledger)/);
});
