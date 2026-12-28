import fs from "fs";
import path from "path";
import {
  isolateAccountPath,
  isolateLtr,
  isolateParts,
  isolatePath,
  isolateRtlSymbol,
  isolateSourceLine,
  rtlSourceParts,
} from "../bidi";

// w21/095: in Persian, "مانده: -$1,234.50" rendered as `1,234.50$- :مانده`,
// the sign and symbol pulled to the wrong side of the number.
describe("isolateLtr", () => {
  it("wraps an amount in a left-to-right isolate", () => {
    expect(isolateLtr("-$1.00")).toBe("⁦-$1.00⁩");
  });

  it("is used for every amount the account journal puts in a sentence", () => {
    const row = fs.readFileSync(
      path.join(
        __dirname,
        "..",
        "..",
        "screens",
        "account-detail-screen",
        "components",
        "account-entry-row.tsx",
      ),
      "utf8",
    );
    expect(row.includes('`${t("balance")}: ${isolateLtr(balanceText)}`')).toBe(
      true,
    );
    // A Balance row's assertion and "Off by" amounts, isolated and kept whole
    // (w23-routine/405).
    expect(
      row.includes("isolateLtr(keepAmountWhole(formatLedgerAmount(amount)))"),
    ).toBe(true);
    expect(row.includes("amount: ledgerAmount(detail.offBy)")).toBe(true);
    expect(
      row.includes('`${t("balance")} ${ledgerAmount(detail.amount)}`'),
    ).toBe(true);
  });

  // w21/249: two more notes interpolated signed amounts into Persian sentences
  // unwrapped: "-$540.00 به ارزش بازار" laid out as `$540.00- ...`.
  it("is used for the at-market / at-cost note and the not-in-total list", () => {
    const read = (...parts: string[]) =>
      fs
        .readFileSync(path.join(__dirname, "..", "..", ...parts), "utf8")
        .replace(/\s+/g, "");
    expect(
      read("common", "valuation.ts").includes(
        "amount:isolateLtr(keepAmountWhole(formatSignedMoneyWithCurrency(value.amount,currency)),)",
      ),
    ).toBe(true);
    expect(
      read("common", "balance-display.ts").includes(
        "holdings.map((holding)=>isolateLtr(keepAmountWhole(formatHolding(holding))))",
      ),
    ).toBe(true);
    expect(
      read(
        "screens",
        "reports-screen",
        "selectors",
        "select-ranged-account-tree.ts",
      ).includes(
        "isolateLtr(`${keepAmountWhole(formatHolding(holding))}(${account})`,)",
      ),
    ).toBe(true);
  });

  it("keeps each holding in the list its own isolate", () => {
    const list = ["-500 EUR", "20 GBP"].map(isolateLtr).join(", ");
    expect(list).toBe("⁦-500 EUR⁩, ⁦20 GBP⁩");
  });
});

describe("isolateRtlSymbol", () => {
  it("isolates a symbol in Arabic or Hebrew script", () => {
    expect(isolateRtlSymbol("د.ك")).toBe("\u2067د.ك\u2069");
    expect(isolateRtlSymbol("﷼")).toBe("\u2067﷼\u2069");
    expect(isolateRtlSymbol("₪")).toBe("₪");
    expect(isolateRtlSymbol("ש״ח")).toBe("\u2067ש״ח\u2069");
  });

  it("leaves every other symbol, and no symbol, as it is", () => {
    for (const symbol of ["$", "€", "¥", "₹", "CHF", "zł", ""]) {
      expect(isolateRtlSymbol(symbol)).toBe(symbol);
    }
  });
});

// w22/010: in Persian a commit's "author · date" put the day beside the author
// and the rest of the date after it.
describe("isolateParts", () => {
  const FSI = "⁨";
  const PDI = "⁩";

  it("puts each part of a line with right-to-left letters in its own isolate", () => {
    expect(isolateParts(["Tian Pan", "۸ سپتامبر ۲۰۱۷"], " · ")).toBe(
      `${FSI}Tian Pan${PDI} · ${FSI}۸ سپتامبر ۲۰۱۷${PDI}`,
    );
  });

  it("isolates the parts when only the first has right-to-left letters", () => {
    // A Persian author in an English app: the date's digits would join the name.
    expect(isolateParts(["پان", "13 Sep 2026"], " · ")).toBe(
      `${FSI}پان${PDI} · ${FSI}13 Sep 2026${PDI}`,
    );
  });

  it("keeps the order and text of the parts", () => {
    const parts = ["Tian Pan", "۸ سپتامبر ۲۰۱۷", "21:14"];
    expect(isolateParts(parts, " · ").replace(/[⁨⁩]/g, "")).toBe(
      parts.join(" · "),
    );
  });

  it("leaves a line in a left-to-right script exactly as it was", () => {
    expect(isolateParts(["Tian Pan", "Sep 13, 2026, 12:00 PM"], " · ")).toBe(
      "Tian Pan · Sep 13, 2026, 12:00 PM",
    );
    expect(isolateParts(["Tian Pan", "13. Sept. 2026"], " · ")).toBe(
      "Tian Pan · 13. Sept. 2026",
    );
  });

  it("has nothing to keep apart in a single part", () => {
    expect(isolateParts(["پان"], " · ")).toBe("پان");
    expect(isolateParts([], " · ")).toBe("");
  });
});

// w21/743: "Qa20261020Bank:بانک:ملی" drew the child ملی before its parent, on
// Accounts, in the detail header and in the picker.
describe("isolateAccountPath", () => {
  const LRI = "⁦";
  const FSI = "⁨";
  const PDI = "⁩";

  it("isolates each segment of a right-to-left path, in a left-to-right path", () => {
    expect(isolateAccountPath("Assets:Qa20261020Bank:بانک:ملی")).toBe(
      `${LRI}${FSI}Assets${PDI}:${FSI}Qa20261020Bank${PDI}:${FSI}بانک${PDI}:${FSI}ملی${PDI}${PDI}`,
    );
    // Hebrew too, and a picker's parent path with its trailing separator.
    expect(isolateAccountPath("Assets:בנק:").startsWith(LRI)).toBe(true);
    expect(
      isolateAccountPath("Assets:בנק:").endsWith(`:${FSI}${PDI}${PDI}`),
    ).toBe(true);
  });

  it("keeps the order and text, and leaves a left-to-right path alone", () => {
    const written = "Assets:Qa20261020Bank:بانک:ملی";
    expect(isolateAccountPath(written).replace(/[⁦⁨⁩]/g, "")).toBe(written);
    expect(isolateAccountPath("Assets:Bank:Checking")).toBe(
      "Assets:Bank:Checking",
    );
  });

  // w21/766: Money flow, Entry Context balances and both budget cards still
  // drew the raw path, child before parent.
  // Each draws it through `AccountText`, wrapped at its colons and labelled
  // without the breaks (w23-routine/414), isolated by `format`.
  it("is what every other surface showing a path draws", () => {
    const read = (...parts: string[]) =>
      fs
        .readFileSync(path.join(__dirname, "..", "..", ...parts), "utf8")
        .replace(/\s+/g, "");
    for (const [file, drawn] of [
      [
        [
          "screens",
          "transaction-detail-screen",
          "components",
          "posting-row.tsx",
        ],
        // Wrapped at its colons at every size (w23-routine/380).
        "account={posting.account}format={isolateAccountPath}",
      ],
      [
        [
          "screens",
          "transactions-screen",
          "entry-context",
          "balance-section.tsx",
        ],
        // Wrapped at its colons at every size (w23-routine/411).
        "account={balance.account}format={isolateAccountPath}",
      ],
      [
        ["screens", "budget-screen", "components", "budget-group-card.tsx"],
        // Wrapped at its colons at every size (w23-routine/382).
        "account={group.account}format={isolateAccountPath}",
      ],
      [
        ["screens", "home-screen", "components", "budget-card.tsx"],
        "account={row.shortAccount}format={isolateAccountPath}",
      ],
      // w21/927: New Transaction, Add Budget, Transaction Filters and the Open
      // Account preview drew the raw path.
      [
        [
          "screens",
          "multi-postings-transaction",
          "multi-postings-transaction-screen.tsx",
        ],
        // Wrapped at its colons at every size (w23-routine/379).
        "account={posting.account}format={isolateAccountPath}",
      ],
      [
        ["screens", "add-budget-screen", "add-budget-screen.tsx"],
        // Wrapped at its colons, as on New Transaction (w23-routine/410).
        "account={account}format={isolateAccountPath}",
      ],
      [
        // Transaction Filters' account row, wrapped at its colons
        // (w23-routine/412).
        ["screens", "multi-postings-transaction", "list-item.tsx"],
        "account={account}format={isolateAccountPath}",
      ],
      [
        // The preview, wrapped at its colons (w23-routine/413).
        ["screens", "open-account-screen", "open-account-screen.tsx"],
        'account={account}format={(path)=>t("openAccountNamePreview",{account:isolateAccountPath(path),})}',
      ],
      [
        // The "already open" notice, wrapped at its colons (w23-routine/413).
        ["screens", "open-account-screen", "open-account-screen.tsx"],
        "accountLine(account,(path)=>t(existing.key,{account:isolateAccountPath(path),",
      ],
    ] as const) {
      expect([file.at(-1), read(...file).includes(drawn)]).toEqual([
        file.at(-1),
        true,
      ]);
    }
  });

  it("is what Accounts, the detail header and the picker draw", () => {
    const read = (...parts: string[]) =>
      fs.readFileSync(path.join(__dirname, "..", "..", ...parts), "utf8");
    expect(
      read("components", "account-table", "account-table.tsx").includes(
        ": isolateAccountPath(item.label)",
      ),
    ).toBe(true);
    expect(
      read("screens", "account-detail-screen", "account-detail-screen.tsx")
        .replace(/\s+/g, "")
        .includes("account={account}format={isolateAccountPath}"),
    ).toBe(true);
    expect(
      read(
        "screens",
        "account-picker-screen",
        "account-picker-screen.tsx",
      ).includes("{isolateAccountPath(parent)}"),
    ).toBe(true);
  });
});

// w21/780: a diff drew "Assets:Qa20261020Bank:بانک:ملی      100.00 USD" as
// "Assets:Qa20261020Bank:100.00      ملی:بانک USD": the amount joined the
// Arabic-script run, and the path read child first.
describe("isolateSourceLine", () => {
  const LRM = "‎";
  const fsi = (text: string) => `⁨${text}⁩`;
  const account = isolateAccountPath("Assets:Qa20261020Bank:بانک:ملی");

  it("keeps a posting's amount after its account, the path root first", () => {
    expect(
      isolateSourceLine("-  Assets:Qa20261020Bank:بانک:ملی      100.00 USD"),
    ).toBe(`${LRM}-  ${account}      100.00 USD`);
    expect(
      isolateSourceLine("-2026-01-01 open Assets:Qa20261020Bank:بانک:ملی USD"),
    ).toBe(`${LRM}-2026-01-01 open ${account} USD`);
  });

  it("keeps a string, a comment and a tag whole, their marks outside", () => {
    expect(isolateSourceLine('+2026-10-21 * "پرداخت قبض" ; یادداشت مهم')).toBe(
      `${LRM}+2026-10-21 * "${fsi("پرداخت قبض")}" ; ${fsi("یادداشت مهم")}`,
    );
    expect(isolateSourceLine("+  #سفر ^پیوند")).toBe(
      `${LRM}+  #${fsi("سفر")} ^${fsi("پیوند")}`,
    );
    expect(isolateSourceLine('+  memo: "خرید!"')).toBe(
      `${LRM}+  memo: "${fsi("خرید!")}"`,
    );
  });

  it("leaves a line without right-to-left letters as it is", () => {
    for (const line of [
      "-  Assets:Bank      100.00 USD",
      '+2026-10-21 * "Café" ; note',
      "",
    ]) {
      expect(isolateSourceLine(line)).toBe(line);
    }
  });

  it("is what the commit diff draws each line through", () => {
    const screen = fs.readFileSync(
      path.join(
        __dirname,
        "..",
        "..",
        "screens",
        "commit-detail-screen",
        "commit-detail-screen.tsx",
      ),
      "utf8",
    );
    // Its lone carriage returns drawn as a symbol first (w21/827).
    expect(
      screen.includes("{isolateSourceLine(diffLineText(line.content))}"),
    ).toBe(true);
  });
});

// w21/824: "qa20261020/بانک/ملی" drew the child folder before its parent, and
// a dated document's name moved into the folder path, read backwards.
describe("isolatePath", () => {
  const LRI = "⁦";
  const PDI = "⁩";
  const fsi = (text: string) => `⁨${text}${PDI}`;

  it("keeps each segment in order inside a left-to-right path", () => {
    expect(isolatePath("qa20261020/بانک/ملی")).toBe(
      `${LRI}${fsi("qa20261020")}/${fsi("بانک")}/${fsi("ملی")}${PDI}`,
    );
    expect(isolatePath("documents/Assets/بانک/ملی/2026-10-01.pdf")).toBe(
      `${LRI}${["documents", "Assets", "بانک", "ملی", "2026-10-01.pdf"].map(fsi).join("/")}${PDI}`,
    );
  });

  it("leaves a left-to-right path as it is", () => {
    expect(isolatePath("documents/Assets/Bank/2026-10-01.pdf")).toBe(
      "documents/Assets/Bank/2026-10-01.pdf",
    );
    expect(isolatePath("")).toBe("");
  });

  it("isolates a diff header's path segment by segment", () => {
    expect(
      isolateSourceLine("--- a/documents/Assets/بانک/ملی/2026-10-01.pdf"),
    ).toBe(`‎--- ${isolatePath("a/documents/Assets/بانک/ملی/2026-10-01.pdf")}`);
  });

  it("is how the breadcrumb, commit files and error places draw", () => {
    const read = (...parts: string[]) =>
      fs
        .readFileSync(path.join(__dirname, "..", "..", ...parts), "utf8")
        .replace(/\s+/g, "");
    expect(
      read("screens", "ledger-file-browser-screen", "index.tsx").includes(
        "{isolatePath(breadcrumbLabel)}",
      ),
    ).toBe(true);
    const commit = read(
      "screens",
      "commit-detail-screen",
      "commit-detail-screen.tsx",
    );
    expect(commit.includes("{isolatePath(drawn(f.filename))}")).toBe(true);
    expect(
      commit.includes('name:isolatePath(file.previousFilename??""),'),
    ).toBe(true);
    expect(
      read(
        "screens",
        "notifications-screen",
        "notifications-screen.tsx",
      ).includes("{isolatePath(formatErrorLocation(err))}"),
    ).toBe(true);
  });
});

// w23-routine/577: both editors drew `Expenses:Travel:خانه‌ها  15.00 USD` with the
// 15.00 before the name. They isolate these parts without a character in the
// text.
describe("rtlSourceParts", () => {
  const texts = (line: string, startsInString?: boolean) =>
    rtlSourceParts(line, startsInString).map(({ from, to }) =>
      line.slice(from, to),
    );

  it("cuts an account at its colons and leaves the amount out", () => {
    expect(rtlSourceParts("  Assets:בנק:חיסכון  -15.00 USD")).toEqual([
      { from: 9, to: 12, rtl: true },
      { from: 13, to: 19, rtl: true },
    ]);
    // With the joiner a Persian name may hold.
    expect(texts("  Expenses:Travel:خانه\u200cها  15.00 USD")).toEqual([
      "خانه\u200cها",
    ]);
  });

  it("keeps a string and a comment whole, their marks outside", () => {
    expect(texts('2026-12-25 * "פיצה" "ארוחה 12" #סעיף ; תזכורת 7')).toEqual([
      "פיצה",
      "ארוחה 12",
      "סעיף",
      "תזכורת 7",
    ]);
    expect(texts('include "رسیدها/خرید.bean"')).toEqual(["رسیدها/خرید.bean"]);
  });

  it("reads each part the way of its first letter", () => {
    const ways = (line: string) => rtlSourceParts(line).map(({ rtl }) => rtl);
    expect(ways('* "Café בית" "בית Café" "12 בית" "۵۰"')).toEqual([
      false,
      true,
      true,
      false,
    ]);
  });

  it("goes on with a string from the line above", () => {
    const line = 'שני 2.00 USD, (3) ועוד" #tag ; עוד';
    expect(texts(line, true)).toEqual(["שני 2.00 USD, (3) ועוד", "עוד"]);
    expect(texts('עם \\" בפנים" "בית"', true)).toEqual(['עם \\" בפנים', "בית"]);
    expect(texts('" "בית"', true)).toEqual(["בית"]);
  });

  it("keeps the segments of an account that is still being typed apart", () => {
    expect(texts("  Assets:בנק:")).toEqual(["בנק"]);
    expect(texts("  Assets:בנק:חיסכון:")).toEqual(["בנק", "חיסכון"]);
    expect(texts('2026-12-25 * "פיצה" "ארו')).toEqual(["פיצה", "ארו"]);
  });

  it("finds nothing in a line without right-to-left letters", () => {
    expect(rtlSourceParts('2026-10-21 * "Café" ; 咖啡 5.00 USD')).toEqual([]);
    expect(rtlSourceParts("", true)).toEqual([]);
  });

  it("cuts a line where the diff and the source card cut it", () => {
    for (const line of [
      "  Assets:בנק:חיסכון  -15.00 USD",
      "2026-01-01 open Expenses:سفر:فندق USD",
      '2026-12-25 * "פיצה" "ארוחת ערב, 12" #tag',
      '2026-12-23 * "Café בית" "Dinner בית with 3"',
      "  Assets:Cash  -15.00 USD @ 2 EUR ; תזכורת 7",
      "documents/بانک/ملی",
    ]) {
      const isolated = Array.from(
        isolateSourceLine(line).matchAll(/\u2068([^\u2068\u2069]*)\u2069/gu),
        ([, text]) => text,
      );
      expect(texts(line)).toEqual(
        isolated.filter((text) => rtlSourceParts(text).length > 0),
      );
    }
  });
});
