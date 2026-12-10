export function unrootedAccountsNotice(
  accounts: readonly string[] | null | undefined,
  locale: string,
  translate: (
    key: "page.reports.unrootedAccounts",
    params: { accounts: string },
  ) => string,
): string | null {
  if (!accounts?.length) return null;

  // Keep every name isolated from the direction of the sentence and list.
  const names = new Intl.ListFormat(locale).format(
    accounts.map((account) => `\u2068${account}\u2069`),
  );
  return translate("page.reports.unrootedAccounts", { accounts: names });
}
