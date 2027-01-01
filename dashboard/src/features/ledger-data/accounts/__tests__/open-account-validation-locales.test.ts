import { describe, expect, it } from "vitest";
import frAccounts from "@/i18n/locales/common/fr";
import caAccounts from "@/i18n/locales/common/ca";
import ukAccounts from "@/i18n/locales/common/uk";
import enAccounts from "@/i18n/locales/common/en";

describe("open account validation locales", () => {
  it("localizes required and prefix messages in fr, ca, and uk", () => {
    expect(frAccounts["page.accounts.accountMustStartWith"].message).not.toBe(
      enAccounts["page.accounts.accountMustStartWith"].message,
    );
    expect(frAccounts["page.accounts.accountMustStartWith"].message).toContain(
      "{prefixes}",
    );
    expect(caAccounts["page.accounts.accountMustStartWith"].message).not.toBe(
      enAccounts["page.accounts.accountMustStartWith"].message,
    );
    expect(caAccounts["page.accounts.accountMustStartWith"].message).toContain(
      "{prefixes}",
    );
    expect(ukAccounts["page.accounts.accountNameRequired"].message).not.toBe(
      enAccounts["page.accounts.accountNameRequired"].message,
    );
  });

  it("localizes the complete-token syntax error in fr, ca, and uk", () => {
    expect(enAccounts["page.accounts.accountNameInvalid"].message).toMatch(
      /colon-separated/i,
    );
    expect(frAccounts["page.accounts.accountNameInvalid"].message).not.toBe(
      enAccounts["page.accounts.accountNameInvalid"].message,
    );
    expect(caAccounts["page.accounts.accountNameInvalid"].message).not.toBe(
      enAccounts["page.accounts.accountNameInvalid"].message,
    );
    expect(ukAccounts["page.accounts.accountNameInvalid"].message).not.toBe(
      enAccounts["page.accounts.accountNameInvalid"].message,
    );
  });
});
