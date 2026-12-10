import {
  accountFolder,
  documentRoots,
  holdsAccount,
  leadsToAccount,
} from "../document-folders";

/** w31-routine/149 — the folders an account rename moves, found as discovery finds them. */
describe("documentRoots", () => {
  it("reads each documents option of the entry point as a repository path", () => {
    expect(
      documentRoots(
        [
          'option "operating_currency" "USD"',
          'option "documents" "docs"',
          '  option "documents" "./scans/"',
          'option "documents" "docs"',
          "",
        ].join("\n"),
        "main.bean",
      ),
    ).toEqual(["docs", "scans"]);
  });

  it('reads "." as the repository root and resolves against the entry point folder', () => {
    expect(documentRoots('option "documents" "."\n', "main.bean")).toEqual([
      "",
    ]);
    expect(
      documentRoots('option "documents" "../docs"\n', "ledger/main.bean"),
    ).toEqual(["docs"]);
  });

  it("leaves out a root outside the repository, and commented or other options", () => {
    expect(
      documentRoots(
        [
          'option "documents" "../elsewhere"',
          '; option "documents" "old"',
          'option "title" "documents"',
        ].join("\n"),
        "main.bean",
      ),
    ).toEqual([]);
  });

  // w31-routine/401: Beancount's lexer ends a line at "\n" alone, so the option is
  // still the comment's text after each of these, as discovery reads it.
  it.each([
    ["U+2028", "\u2028"],
    ["U+2029", "\u2029"],
    ["U+0085", "\u0085"],
    ["a lone \\r", "\r"],
  ])("reads no root after %s in a comment", (_name, separator) => {
    expect(
      documentRoots(
        `; note${separator}option "documents" "old"\n`,
        "main.bean",
      ),
    ).toEqual([]);
    expect(
      documentRoots(`; note\noption "documents" "old"\r\n`, "main.bean"),
    ).toEqual(["old"]);
  });

  it("names each account's folder under its root", () => {
    expect(accountFolder("docs", "Assets:Bank:Checking")).toBe(
      "docs/Assets/Bank/Checking",
    );
    expect(accountFolder("", "Expenses:Food:日本")).toBe("Expenses/Food/日本");
  });
});

// w31-routine/429: stock discovery (`account.walk`) reads a folder's name
// NFKC-normalized.
describe("holdsAccount and leadsToAccount", () => {
  const CAFE = "Expenses:Café".normalize("NFC");
  const DECOMPOSED = "Café".normalize("NFD");
  const FULL_WIDTH = "Ｔransport";

  it("reads a folder stored decomposed or full-width as discovery does, and the account's own spelling", () => {
    expect(holdsAccount(["Expenses", DECOMPOSED], CAFE)).toBe(true);
    expect(holdsAccount(["Expenses", "Café".normalize("NFC")], CAFE)).toBe(
      true,
    );
    expect(holdsAccount(["Expenses", FULL_WIDTH], "Expenses:Transport")).toBe(
      true,
    );
    expect(
      holdsAccount(["Expenses", FULL_WIDTH], `Expenses:${FULL_WIDTH}`),
    ).toBe(true);
  });

  it("holds no lookalike, parent or child folder", () => {
    expect(holdsAccount(["Expenses", "Cafe"], CAFE)).toBe(false);
    expect(holdsAccount(["Expenses"], CAFE)).toBe(false);
    expect(holdsAccount(["Expenses", DECOMPOSED, "Beans"], CAFE)).toBe(false);
  });

  it("leads only into a folder above the account, in any form", () => {
    expect(leadsToAccount(["Expenses", DECOMPOSED], `${CAFE}:Beans`)).toBe(
      true,
    );
    expect(leadsToAccount(["Expenses"], CAFE)).toBe(true);
    expect(leadsToAccount(["Expenses", DECOMPOSED], CAFE)).toBe(false);
    expect(leadsToAccount(["Expenses", "Caf"], CAFE)).toBe(false);
    expect(leadsToAccount(["Income"], CAFE)).toBe(false);
  });
});
