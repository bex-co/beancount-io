import { expect, type Locator, type Page } from "@playwright/test";
import { signUpCode, type Account } from "./accounts.ts";

/** Until React takes over the server's HTML, a click or a key does nothing. */
export async function hydrated(element: Locator): Promise<void> {
  await expect(async () => {
    const taken = await element.evaluate((node) =>
      Object.keys(node).some((key) => key.startsWith("__reactFiber")),
    );
    expect(taken, "React has not hydrated the page").toBe(true);
  }).toPass({ timeout: 30_000 });
}

export async function logIn(page: Page, account: Account): Promise<void> {
  await hydrated(page.locator("#email"));
  await page.locator("#email").fill(account.email);
  await page.locator("#password").fill(account.password);
  await page.locator("#password").press("Enter");
}

/** Fill in the sign-up form, then the code from the email it sends. */
export async function signUp(page: Page, account: Account): Promise<void> {
  await expect(page.getByTestId("register-submit")).toBeVisible();
  await hydrated(page.locator("#email"));
  await page.locator("#firstName").fill(account.firstName);
  await page.locator("#lastName").fill(account.lastName);
  await page.locator("#email").fill(account.email);
  // The consent page picks the username itself.
  const username = page.locator("#username");
  if (await username.isVisible()) await username.fill(account.username);
  await page.locator("#password").fill(account.password);
  await page.locator("#confirmPassword").fill(account.password);
  await page.getByTestId("register-submit").click();

  const code = page.locator('[data-input-otp="true"]');
  await expect(code).toBeAttached();
  // The input is transparent, under the boxes that show its digits.
  await code.click({ force: true });
  await page.keyboard.type(await signUpCode(account.email), { delay: 50 });
}
