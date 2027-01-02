import { expect, test } from "@playwright/test";
import { createAccount } from "../lib/accounts.ts";
import { hydrated, logIn } from "../lib/pages.ts";

test("a reader creates a ledger, finds it in the list, and deletes it", async ({
  page,
}) => {
  const account = await createAccount({ withDefaultLedger: false });
  const ledger = `smoke${Date.now().toString(36)}`;
  await page.goto("/auth/login");
  await logIn(page, account);
  await page.waitForURL(/\/(auth\/welcome|ledger)/);

  await page.goto("/ledger");
  const create = page.getByTestId("create-ledger-btn");
  await hydrated(create);
  await create.click();
  await expect(page.getByTestId("create-ledger-dialog")).toBeVisible();
  await page.getByTestId("ledger-name-input").fill(ledger);
  await page.getByTestId("ledger-form-submit").click();
  // A new ledger opens.
  await page.waitForURL(`**/ledger/${account.username}/${ledger}**`);

  await page.goto("/ledger");
  const row = page.getByTestId("ledger-item").filter({ hasText: ledger });
  const settings = row.getByTestId("ledger-settings-btn");
  await hydrated(settings);
  await settings.click();
  await page.getByTestId("delete-ledger-menu-item").click();
  await page.getByTestId("delete-ledger-confirm-btn").click();
  await expect(row).toHaveCount(0);
});
