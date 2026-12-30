import {
  budgetEndsOn,
  budgetHasEnded,
  closeDatesOf,
  closedAccountNamed,
  closedBefore,
  closedBeforeDate,
  closedOnBy,
  datesOn,
  firstOpeningAfter,
  isOpenOn,
  isSeedableOn,
  listedAccountsAsOf,
  notYetOpenAccountNamed,
  openOn,
} from "../account-close-dates";

// w21/045: the posting picker offered a closed account, and the save was then
// refused at Done ("Posting to inactive account … (closed on …)").
describe("accounts open on an entry's date", () => {
  const closeDates = closeDatesOf([
    { account: "Assets:Checking", closedAt: null },
    { account: "Assets:Qa20261020Closed", closedAt: "2026-09-01" },
  ]);
  const accounts = [
    "Assets:Checking",
    "Assets:Qa20261020Closed",
    "Assets:Cash",
  ];

  it("leaves out an account closed before the entry's date", () => {
    expect(openOn(accounts, "2026-10-20", closeDates)).toEqual([
      "Assets:Checking",
      "Assets:Cash",
    ]);
  });

  it("offers it again for an entry back-dated to while it was open", () => {
    expect(openOn(accounts, "2026-08-15", closeDates)).toEqual(accounts);
  });

  it("keeps it on the close date itself, where Beancount books the posting first", () => {
    expect(isOpenOn("Assets:Qa20261020Closed", "2026-09-01", closeDates)).toBe(
      true,
    );
    expect(isOpenOn("Assets:Qa20261020Closed", "2026-09-02", closeDates)).toBe(
      false,
    );
  });

  it("offers everything until close dates load", () => {
    expect(openOn(accounts, "2026-10-20", closeDatesOf(undefined))).toEqual(
      accounts,
    );
  });
});

describe("the account picker", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const source: string = require("fs").readFileSync(
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    require("path").join(
      __dirname,
      "..",
      "..",
      "screens",
      "account-picker-screen",
      "account-picker-screen.tsx",
    ),
    "utf8",
  );

  it("filters posting pickers by the entry date and leaves the filter picker whole", () => {
    expect(
      source
        .replace(/\s+/g, "")
        .includes(
          "pickerAccounts(type,opened,entryDate??getFormatDate(newDate()),closeDates,roots,)",
        ),
    ).toBe(true);
    // `pickerAccounts` keeps the filter list whole and dates the posting pickers.
    const sections = require("fs").readFileSync(
      require("path").join(
        __dirname,
        "../../screens/account-picker-screen/picker-sections.ts",
      ),
      "utf8",
    );
    expect(
      sections.includes(
        'if (type === "filter") return withParentAccounts(opened);',
      ),
    ).toBe(true);
    expect(
      sections.includes("const allOpen = openOn(opened, onDate, closeDates);"),
    ).toBe(true);
  });
});

// w21/122: a closed account's exact name offered Create in the picker, and
// Open Account then refused it as "already open".
describe("closedAccountNamed", () => {
  const { closedAccountNamed } = require("../account-close-dates");
  const closeDates = new Map([["Liabilities:QaOldCard", "2026-09-01"]]);

  it("finds a closed account by its exact name, ignoring case", () => {
    expect(
      closedAccountNamed("liabilities:qaoldcard ", "2026-10-21", closeDates),
    ).toEqual({ account: "Liabilities:QaOldCard", closedAt: "2026-09-01" });
  });

  // w21/912: search folds full-width Latin as its ordinary forms, so a
  // full-width typing of the closed name is still that account, not a new one.
  it("finds a closed account by its full-width name", () => {
    expect(
      closedAccountNamed(
        "\uff4c\uff49\uff41\uff42\uff49\uff4c\uff49\uff54\uff49\uff45\uff53\uff1a\uff51\uff41\uff4f\uff4c\uff44\uff43\uff41\uff52\uff44",
        "2026-10-21",
        closeDates,
      ),
    ).toEqual({ account: "Liabilities:QaOldCard", closedAt: "2026-09-01" });
  });

  it("finds nothing for a partial name or before the close", () => {
    expect(
      closedAccountNamed("Liabilities:QaOld", "2026-10-21", closeDates),
    ).toBe(null);
    expect(
      closedAccountNamed("Liabilities:QaOldCard", "2026-08-01", closeDates),
    ).toBe(null);
  });

  it("replaces Create in the picker and 'already open' in Open Account", () => {
    const read = (...parts: string[]) =>
      require("fs").readFileSync(
        require("path").join(__dirname, "..", "..", ...parts),
        "utf8",
      ) as string;
    const picker = read(
      "screens",
      "account-picker-screen",
      "account-picker-screen.tsx",
    );
    expect(picker.includes("!closedMatch &&")).toBe(true);
    expect(picker.includes('t("accountPickerClosedOn", {')).toBe(true);
    const open = read(
      "screens",
      "open-account-screen",
      "open-account-screen.tsx",
    );
    // The closed wording is chosen by `existingAccountNotice` (w21/723).
    expect(open.includes("existingAccountNotice(")).toBe(true);
    expect(open.includes("datesOn(existingName, today, closeDates)")).toBe(
      true,
    );
  });
});

// w21/122 + w21/374: an account the ledger opens after the entry's date is
// not "closed by" it, even when it also carries a close date — the picker
// must report when it opens, not when it closes.
describe("closedAccountNamed for an account that opens later", () => {
  const dates = closeDatesOf([
    {
      account: "Assets:QaFutureCard",
      openedAt: "2026-06-01",
      closedAt: "2026-09-01",
    },
  ]);

  it("yields to the opens-on message before the account opens", () => {
    expect(closedAccountNamed("Assets:QaFutureCard", "2026-01-01", dates)).toBe(
      null,
    );
    expect(
      notYetOpenAccountNamed("Assets:QaFutureCard", "2026-01-01", dates),
    ).toEqual({ account: "Assets:QaFutureCard", openedAt: "2026-06-01" });
  });

  it("still reports the close once the account has closed", () => {
    expect(
      closedAccountNamed("Assets:QaFutureCard", "2026-10-01", dates),
    ).toEqual({ account: "Assets:QaFutureCard", closedAt: "2026-09-01" });
  });
});

// w21/229: the other half of w21/045. An account opened after a back-dated
// entry was offered, filled in by the payee seed, and refused at Done with
// "not opened until".
describe("accounts opened after an entry's date", () => {
  const dates = closeDatesOf([
    { account: "Assets:NewBank", closedAt: null, openedAt: "2026-10-01" },
    { account: "Assets:Checking", closedAt: null, openedAt: "2020-01-01" },
    {
      account: "Assets:Old",
      closedAt: "2026-09-01",
      openedAt: "2025-01-01T00:00:00Z",
    },
  ]);
  const accounts = ["Assets:NewBank", "Assets:Checking", "Assets:Old"];

  it("hides an account that is not open yet on the entry's date", () => {
    // (Assets:Old closed on 2026-09-01, so it is out as well.)
    expect(openOn(accounts, "2026-09-15", dates)).toEqual(["Assets:Checking"]);
    expect(openOn(accounts, "2026-08-15", dates)).toEqual([
      "Assets:Checking",
      "Assets:Old",
    ]);
  });

  it("shows it from its open date on, where Beancount books the open first", () => {
    expect(isOpenOn("Assets:NewBank", "2026-09-30", dates)).toBe(false);
    expect(isOpenOn("Assets:NewBank", "2026-10-01", dates)).toBe(true);
    expect(openOn(accounts, "2026-10-01", dates)).toEqual([
      "Assets:NewBank",
      "Assets:Checking",
    ]);
  });

  it("needs both ends for an account that has closed", () => {
    expect(isOpenOn("Assets:Old", "2024-12-31", dates)).toBe(false);
    expect(isOpenOn("Assets:Old", "2025-01-01", dates)).toBe(true);
    expect(isOpenOn("Assets:Old", "2026-09-01", dates)).toBe(true);
    expect(isOpenOn("Assets:Old", "2026-09-02", dates)).toBe(false);
  });

  it("falls back to the first open account for the payee seed's accounts", () => {
    const isOpen = (account: string) => isOpenOn(account, "2026-09-15", dates);
    expect(isOpen("Assets:NewBank")).toBe(false);
    expect(isOpen("Assets:Checking")).toBe(true);
  });

  it("offers everything until open dates load, as before", () => {
    expect(openOn(accounts, "2026-09-15", closeDatesOf(undefined))).toEqual(
      accounts,
    );
    // A read that supplied only close dates still filters by them alone.
    expect(
      isOpenOn(
        "Assets:NewBank",
        "2026-09-15",
        closeDatesOf([{ account: "Assets:NewBank", closedAt: null }]),
      ),
    ).toBe(true);
  });
});

// w21/256: a closed account stored decomposed is still the one the user typed.
describe("closedAccountNamed against decomposed Unicode", () => {
  it("finds it by the composed spelling", () => {
    const dates = closeDatesOf([
      { account: "Expenses:Cafe\u0301", closedAt: "2026-01-31" },
    ]);
    expect(
      closedAccountNamed("expenses:caf\u00e9", "2026-10-01", dates),
    ).toEqual({
      account: "Expenses:Cafe\u0301",
      closedAt: "2026-01-31",
    });
  });
});

// w21/281: a receipt parse could prefill an account the ledger never opened,
// and the save wrote it.
describe("isSeedableOn", () => {
  const directives = [
    { account: "Assets:Bank:Checking", openedAt: "2020-01-01" },
    { account: "Expenses:Dining", openedAt: "2020-01-01" },
    {
      account: "Assets:OldCard",
      openedAt: "2020-01-01",
      closedAt: "2024-01-01",
    },
  ];
  const dates = closeDatesOf(directives);

  it("takes a declared, open account", () => {
    expect(isSeedableOn("Expenses:Dining", "2026-10-01", dates)).toBe(true);
  });

  it("refuses an account the ledger never declared", () => {
    expect(isSeedableOn("Expenses:Food:Groceries", "2026-10-01", dates)).toBe(
      false,
    );
    expect(isSeedableOn("Assets:Cash", "2026-10-01", dates)).toBe(false);
  });

  it("still refuses a closed one", () => {
    expect(isSeedableOn("Assets:OldCard", "2026-10-01", dates)).toBe(false);
  });

  it("claims nothing when no accounts were read", () => {
    expect(isSeedableOn("Assets:Cash", "2026-10-01", closeDatesOf([]))).toBe(
      true,
    );
    expect(isSeedableOn("Assets:Cash", "2026-10-01", closeDatesOf(null))).toBe(
      true,
    );
  });
});

// w21/374: an account the ledger opens later is hidden for an earlier entry but
// its name then read as new, and Create ended at "already open".
describe("notYetOpenAccountNamed", () => {
  const closeDates = closeDatesOf([
    { account: "Assets:QaFutureBank", openedAt: "2026-11-01" },
    { account: "Assets:Cash", openedAt: "2025-01-01" },
  ]);

  it("names an account that opens after the entry's date, with its open date", () => {
    expect(
      notYetOpenAccountNamed("Assets:QaFutureBank", "2026-10-21", closeDates),
    ).toEqual({ account: "Assets:QaFutureBank", openedAt: "2026-11-01" });
    expect(
      notYetOpenAccountNamed(
        "  assets:qafuturebank ",
        "2026-10-21",
        closeDates,
      ),
    ).toEqual({ account: "Assets:QaFutureBank", openedAt: "2026-11-01" });
  });

  it("is nothing once the entry is on or after the open date, or for another name", () => {
    expect(
      notYetOpenAccountNamed("Assets:QaFutureBank", "2026-11-01", closeDates),
    ).toBe(null);
    expect(
      notYetOpenAccountNamed("Assets:Cash", "2026-10-21", closeDates),
    ).toBe(null);
    expect(notYetOpenAccountNamed("Assets:New", "2026-10-21", closeDates)).toBe(
      null,
    );
    expect(notYetOpenAccountNamed("", "2026-10-21", closeDates)).toBe(null);
  });

  it("the picker shows the opens-on row and no Create for it", () => {
    const fs = require("fs");
    const path = require("path");
    const src = fs
      .readFileSync(
        path.join(
          __dirname,
          "../../screens/account-picker-screen/account-picker-screen.tsx",
        ),
        "utf8",
      )
      .replace(/\s+/g, "");
    expect(
      src.includes("constshowCreateRow=!closedMatch&&!futureMatch&&"),
    ).toBe(true);
    expect(
      src.includes("constshowCreateFooter=!closedMatch&&!futureMatch&&"),
    ).toBe(true);
    expect(src.includes('testID="account-picker-opens-row"')).toBe(true);
  });
});

// w21/643: a back-dated entry's picker came up blank as "No matching accounts"
// when every account opens later.
describe("firstOpeningAfter", () => {
  const dates = closeDatesOf([
    { account: "Assets:Cash", openedAt: "2024-01-01" },
    { account: "Assets:Bank", openedAt: "2024-03-01" },
    { account: "Assets:Old", openedAt: "2020-01-01", closedAt: "2021-01-01" },
  ]);

  it("names the first opening when nothing is open on the entry's date", () => {
    expect(
      firstOpeningAfter(["Assets:Cash", "Assets:Bank"], "2023-12-31", dates),
    ).toBe("2024-01-01");
    expect(
      firstOpeningAfter(
        ["Assets:Bank", "Assets:Old", "Assets:Cash"],
        "2023-12-31",
        dates,
      ),
    ).toBe("2024-01-01");
  });

  it("is null when an account is open, or nothing opens later", () => {
    expect(
      firstOpeningAfter(["Assets:Cash", "Assets:Bank"], "2024-01-01", dates),
    ).toBe(null);
    expect(firstOpeningAfter(["Assets:Old"], "2023-12-31", dates)).toBe(null);
    expect(firstOpeningAfter([], "2023-12-31", dates)).toBe(null);
    expect(
      firstOpeningAfter(["Assets:Cash"], "2023-12-31", closeDatesOf(undefined)),
    ).toBe(null);
  });
});

// w21/624: Update on a closed account's card wrote a directive that never applied.
describe("budgetHasEnded", () => {
  it("is true once the account's close date has passed", () => {
    expect(budgetHasEnded("2026-06-15", "2026-10-22")).toBe(true);
    expect(budgetHasEnded("2026-10-21", "2026-10-22")).toBe(true);
  });

  // The close date itself stays live for entries and display: the account
  // takes same-day entries (isOpenOn), Home still lists the group
  // (closedBefore), and the Add form still accepts that date
  // (closedBeforeDate). But an Update writes a budget dated today, and a
  // budget dated on the close is refused — by `bea add custom` (w1/467) and
  // the hosted writes (w1/468), "closed on or before the budget's date" — so
  // Update hides from the close day on, as the dashboard card does (w1/471).
  it("is true on the close date itself, when a today-dated Update is refused", () => {
    const closeDates = closeDatesOf([
      { account: "Expenses:Food", closedAt: "2026-10-22" },
    ]);
    const endsOn = budgetEndsOn("Expenses:Food", closeDates);
    expect(endsOn).toBe("2026-10-22");
    expect(budgetHasEnded(endsOn, "2026-10-22")).toBe(true);
    expect(closedBefore("Expenses:Food", "2026-10-22", closeDates)).toBe(false);
    expect(closedBeforeDate("Expenses:Food", "2026-10-22", closeDates)).toBe(
      undefined,
    );
    expect(budgetHasEnded(endsOn, "2026-10-23")).toBe(true);
    expect(closedBefore("Expenses:Food", "2026-10-23", closeDates)).toBe(true);
  });

  it("is false for an open account or a close date still ahead", () => {
    expect(budgetHasEnded(undefined, "2026-10-22")).toBe(false);
    expect(budgetHasEnded("2026-12-31", "2026-10-22")).toBe(false);
  });

  it("is what hides Update on the card", () => {
    const card = require("fs")
      .readFileSync(
        require("path").join(
          __dirname,
          "..",
          "..",
          "screens",
          "budget-screen",
          "components",
          "budget-group-card.tsx",
        ),
        "utf8",
      )
      .replace(/\s+/g, "");
    expect(card.includes("{onUpdate&&!budgetHasEnded(endsOn,today)&&(")).toBe(
      true,
    );
  });
});

// w21/836: an exact name is the same account in either spelling.
describe("closed and not-yet-open names across Arabic-script spellings", () => {
  const { closedAccountNamed: named } = require("../account-close-dates");
  const closed = new Map([["Assets:Qa:بانك-ملي", "2026-01-31"]]);

  test("closedAccountNamed finds the Arabic spelling from a Persian name", () => {
    expect(named("Assets:Qa:بانک-ملی", "2026-06-01", closed)?.account).toBe(
      "Assets:Qa:بانك-ملي",
    );
  });
});

// w21/877: an Update dated after the account closes writes a budget that never applies.
describe("closedBeforeDate", () => {
  const closeDates = new Map([["Expenses:QaLease", "2026-12-31"]]) as never;

  it("names the day an account closed when the date is after it", () => {
    expect(closedBeforeDate("Expenses:QaLease", "2027-01-01", closeDates)).toBe(
      "2026-12-31",
    );
    expect(
      closedBeforeDate(" Expenses:QaLease ", "2027-01-01", closeDates),
    ).toBe("2026-12-31");
  });

  it("is undefined on or before the close, and for an open or unknown account", () => {
    expect(closedBeforeDate("Expenses:QaLease", "2026-12-31", closeDates)).toBe(
      undefined,
    );
    expect(closedBeforeDate("Expenses:QaLease", "2026-06-01", closeDates)).toBe(
      undefined,
    );
    expect(closedBeforeDate("Expenses:QaFood", "2027-01-01", closeDates)).toBe(
      undefined,
    );
    expect(closedBeforeDate("", "2027-01-01", closeDates)).toBe(undefined);
  });
});

describe("the Add Budget form and the close date", () => {
  const form = require("fs")
    .readFileSync(
      require("path").join(
        __dirname,
        "..",
        "..",
        "screens",
        "add-budget-screen",
        "add-budget-screen.tsx",
      ),
      "utf8",
    )
    .replace(/\s+/g, "");

  it("refuses a date past the close, and hands the picker its date", () => {
    expect(
      form.includes("canSubmit=closedAt===undefined&&opensLater===undefined&&"),
    ).toBe(true);
    expect(form.includes("entryDate:getFormatDate(date),")).toBe(true);
    expect(form.includes('t("accountPickerClosedOn"')).toBe(true);
  });
});

// w21/948: a date before the account opened was accepted.
describe("the Add Budget form and the open date", () => {
  const form = require("fs")
    .readFileSync(
      require("path").join(
        __dirname,
        "..",
        "..",
        "screens",
        "add-budget-screen",
        "add-budget-screen.tsx",
      ),
      "utf8",
    )
    .replace(/\s+/g, "");
  const dates = closeDatesOf([
    { account: "Expenses:Gym", openedAt: "2026-11-01" },
  ]);

  it("knows when an account opens, and nothing for a rolled-up parent", () => {
    expect(dates.openedOn?.get("Expenses:Gym")).toBe("2026-11-01");
    expect(dates.openedOn?.get("Expenses")).toBe(undefined);
  });

  it("disables Done and names the open date for a date before it", () => {
    expect(
      form.includes(
        "openedAt!==undefined&&getFormatDate(date)<openedAt?openedAt:undefined;",
      ),
    ).toBe(true);
    expect(form.includes('t("accountPickerOpensOn"')).toBe(true);
  });
});

// w21/945: a parent closed when it was split into open children still has a
// budget, which Update and Add refused.
describe("closedBeforeDate for a closed parent with open children", () => {
  const split = closeDatesOf([
    {
      account: "Expenses:Food",
      openedAt: "2024-01-01",
      closedAt: "2026-06-30",
    },
    {
      account: "Expenses:Food:Groceries",
      openedAt: "2026-06-01",
      closedAt: null,
    },
    {
      account: "Expenses:Food:Restaurants",
      openedAt: "2026-06-01",
      closedAt: null,
    },
  ]);

  it("does not refuse a date while a child is open", () => {
    expect(closedBeforeDate("Expenses:Food", "2026-10-23", split)).toBe(
      undefined,
    );
  });

  it("still refuses a closed account with no open children, or whose children closed", () => {
    const lone = closeDatesOf([
      {
        account: "Expenses:Gym",
        openedAt: "2024-01-01",
        closedAt: "2026-06-30",
      },
    ]);
    expect(closedBeforeDate("Expenses:Gym", "2026-10-23", lone)).toBe(
      "2026-06-30",
    );
    const allClosed = closeDatesOf([
      {
        account: "Expenses:Food",
        openedAt: "2024-01-01",
        closedAt: "2026-06-30",
      },
      {
        account: "Expenses:Food:Groceries",
        openedAt: "2026-06-01",
        closedAt: "2026-08-31",
      },
    ]);
    expect(closedBeforeDate("Expenses:Food", "2026-10-23", allClosed)).toBe(
      "2026-08-31",
    );
    expect(closedBeforeDate("Expenses:Food", "2026-08-31", allClosed)).toBe(
      undefined,
    );
  });
});

// w21/972: the identity key keeps accents, so a different account is not named.
describe("closedAccountNamed across accents", () => {
  const dates = closeDatesOf([
    { account: "Expenses:Café", closedAt: "2026-06-30" },
    { account: "Expenses:Cafe", closedAt: null },
  ]);

  it("does not call a different account closed", () => {
    expect(closedAccountNamed("Expenses:Cafe", "2026-10-23", dates)).toBe(null);
    expect(closedAccountNamed("Expenses:Café", "2026-10-23", dates)).toEqual({
      account: "Expenses:Café",
      closedAt: "2026-06-30",
    });
  });
});

// w23-routine/392: case folds as the picker's search folds it, Greek final
// sigma included, whichever engine lower-cases it.
describe("closedAccountNamed across case", () => {
  const dates = closeDatesOf([
    { account: "Expenses:Gym", closedAt: "2026-06-30" },
    { account: "Expenses:ΦΟΡΟΣ", closedAt: "2026-06-30" },
  ]);

  it("names a closed account typed in another case", () => {
    expect(closedAccountNamed("EXPENSES:GYM", "2026-10-23", dates)).toEqual({
      account: "Expenses:Gym",
      closedAt: "2026-06-30",
    });
    for (const query of ["expenses:φορος", "expenses:φοροσ"]) {
      expect(closedAccountNamed(query, "2026-10-23", dates)).toEqual({
        account: "Expenses:ΦΟΡΟΣ",
        closedAt: "2026-06-30",
      });
    }
  });
});

// w23-routine/542: an account opened again after its close has a row for each
// open. Read as one open and one close, it was "Closed" on Accounts and in no
// picker, while the ledger took every entry on it.
describe("an account the ledger opens again after its close", () => {
  const COFFEE = "Expenses:Coffee";
  const TODAY = "2026-12-25";
  // As the server answers: the latest open first, each with its own close.
  const rows = [
    { account: COFFEE, openedAt: "2026-09-01", closedAt: null },
    {
      account: "Expenses:Again",
      openedAt: "2026-09-01",
      closedAt: "2026-10-31",
    },
    { account: "Expenses:Twice", openedAt: "2026-09-01", closedAt: null },
    {
      account: "Expenses:SameDay",
      openedAt: "2026-06-30",
      closedAt: "2026-06-30",
    },
    { account: COFFEE, openedAt: "2026-01-01", closedAt: "2026-06-30" },
    {
      account: "Expenses:Again",
      openedAt: "2026-01-01",
      closedAt: "2026-06-30",
    },
    {
      account: "Expenses:Later",
      openedAt: "2026-01-01",
      closedAt: "2027-03-31",
    },
    { account: "Expenses:Never", openedAt: "2026-01-01", closedAt: null },
    {
      account: "Expenses:Once",
      openedAt: "2026-01-01",
      closedAt: "2026-06-30",
    },
    {
      account: "Expenses:SameDay",
      openedAt: "2026-01-01",
      closedAt: "2026-06-30",
    },
    { account: "Expenses:Twice", openedAt: "2026-01-01", closedAt: null },
  ];
  const names = [...new Set(rows.map(({ account }) => account))].sort();
  const dates = closeDatesOf(rows);
  const short = (accounts: string[]) =>
    accounts.map((account) => account.slice("Expenses:".length)).join(" ");

  it("takes entries while one of its opens lasts, and none between them", () => {
    const offered: [string, string][] = [
      ["2025-12-31", ""],
      ["2026-01-01", "Again Coffee Later Never Once SameDay Twice"],
      ["2026-03-15", "Again Coffee Later Never Once SameDay Twice"],
      ["2026-06-30", "Again Coffee Later Never Once SameDay Twice"],
      ["2026-07-01", "Later Never Twice"],
      ["2026-08-31", "Later Never Twice"],
      ["2026-09-01", "Again Coffee Later Never Twice"],
      ["2026-10-31", "Again Coffee Later Never Twice"],
      ["2026-11-01", "Coffee Later Never Twice"],
      [TODAY, "Coffee Later Never Twice"],
      ["2027-04-01", "Coffee Never Twice"],
    ];
    for (const [day, expected] of offered) {
      expect(`${day} ${short(openOn(names, day, dates))}`).toBe(
        `${day} ${expected}`,
      );
    }
  });

  it("reads the same in whatever order the rows come", () => {
    const reversed = closeDatesOf([...rows].reverse());
    for (const day of ["2025-12-31", "2026-03-15", "2026-07-15", TODAY]) {
      for (const name of names) {
        expect(datesOn(name, day, reversed)).toEqual(datesOn(name, day, dates));
      }
    }
  });

  it("is listed and unmarked today, and marked on a day between its opens", () => {
    expect(short(listedAccountsAsOf(names, TODAY, dates))).toBe(
      "Coffee Later Never Twice",
    );
    const marks = (day: string) =>
      names.map((name) => closedOnBy(name, day, dates) ?? "-").join(" ");
    expect(marks(TODAY)).toBe("2026-10-31 - - - 2026-06-30 2026-06-30 -");
    expect(marks("2026-07-15")).toBe(
      "2026-06-30 2026-06-30 - - 2026-06-30 2026-06-30 -",
    );
  });

  it("is still closed today when its second open is dated later", () => {
    const later = closeDatesOf([
      { account: COFFEE, openedAt: "2027-01-01", closedAt: null },
      { account: COFFEE, openedAt: "2026-01-01", closedAt: "2026-06-30" },
    ]);
    expect(closedOnBy(COFFEE, TODAY, later)).toBe("2026-06-30");
    expect(isOpenOn(COFFEE, TODAY, later)).toBe(false);
    expect(isOpenOn(COFFEE, "2027-01-01", later)).toBe(true);
  });

  it("is named with the dates of that day when a search asks for it", () => {
    const closed = (day: string, name = COFFEE) =>
      closedAccountNamed(name, day, dates)?.closedAt ?? null;
    expect([closed(TODAY), closed("2026-07-15"), closed("2026-03-15")]).toEqual(
      [null, "2026-06-30", null],
    );
    expect(closed(TODAY, "Expenses:Again")).toBe("2026-10-31");
    expect(notYetOpenAccountNamed(COFFEE, "2025-12-31", dates)).toEqual({
      account: COFFEE,
      openedAt: "2026-01-01",
    });
    expect(notYetOpenAccountNamed(COFFEE, "2026-07-15", dates)).toBe(null);
    expect(firstOpeningAfter([COFFEE], "2025-12-31", dates)).toBe("2026-01-01");
    // Closed that day, and it opens again.
    expect(firstOpeningAfter([COFFEE], "2026-07-15", dates)).toBe("2026-09-01");
  });

  it("keeps its budget running, until it is closed again", () => {
    expect(names.map((name) => budgetEndsOn(name, dates) ?? "-")).toEqual([
      "2026-10-31",
      "-",
      "2027-03-31",
      "-",
      "2026-06-30",
      "2026-06-30",
      "-",
    ]);
    expect(closedBeforeDate(COFFEE, "2026-10-15", dates)).toBe(undefined);
    expect(closedBeforeDate("Expenses:Again", TODAY, dates)).toBe("2026-10-31");
  });

  // A backend-v2 from before the fix gives every open the first close, and so
  // answers the same for an account that is open again and one closed again.
  // Neither may read as open until the server can tell them apart.
  it("reads as closed, as before, from a server that cannot say", () => {
    const old = closeDatesOf([
      { account: COFFEE, openedAt: "2026-09-01", closedAt: "2026-06-30" },
      { account: COFFEE, openedAt: "2026-01-01", closedAt: "2026-06-30" },
      // Closed before its only open: listed under its close, not lost.
      {
        account: "Expenses:Odd",
        openedAt: "2026-09-01",
        closedAt: "2026-06-30",
      },
    ]);
    expect(closedOnBy(COFFEE, TODAY, old)).toBe("2026-06-30");
    expect(openOn([COFFEE, "Expenses:Odd"], TODAY, old)).toEqual([]);
    expect(openOn([COFFEE], "2026-03-15", old)).toEqual([COFFEE]);
    expect(closedAccountNamed(COFFEE, TODAY, old)?.closedAt).toBe("2026-06-30");
    expect(closedAccountNamed("Expenses:Odd", TODAY, old)?.closedAt).toBe(
      "2026-06-30",
    );
  });
});
