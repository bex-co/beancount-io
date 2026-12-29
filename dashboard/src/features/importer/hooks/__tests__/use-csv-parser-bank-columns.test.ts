import { describe, expect, it } from "vitest";
import { parseCSVContent } from "../use-csv-parser";
import { detectHeaderRow, withDateOrder } from "../../utils/csv-validator";
import type { CSVParseResult } from "../../types";
// Synthetic rows in Chase's own layouts. The CLI's mapper tests read the
// same files (`cli/tests/fixtures/chase-*.csv`) and assert the same
// columns, so the two readers cannot drift on them.
import chaseChecking from "./fixtures/chase-checking.csv?raw";
import chaseCard from "./fixtures/chase-card.csv?raw";
// Synthetic rows in N26's layout, read by the CLI's mapper tests too
// (`cli/tests/fixtures/n26.csv`).
import n26 from "./fixtures/n26.csv?raw";
// Synthetic rows in DKB's layout, read by `bea import`'s tests too
// (`cli/tests/fixtures/dkb.csv`).
import dkb from "./fixtures/dkb.csv?raw";
// Synthetic rows in Wise's statement layout, read by `bea import`'s tests too
// (`cli/tests/fixtures/wise.csv`).
import wise from "./fixtures/wise.csv?raw";
// Synthetic rows under NatWest's statement header, read by `bea import`'s
// tests too (`cli/tests/fixtures/natwest.csv`).
import natwest from "./fixtures/natwest.csv?raw";
// Synthetic rows in ING's (Netherlands) account export layout, read by
// `bea import`'s tests too (`cli/tests/fixtures/ing.csv`).
import ing from "./fixtures/ing.csv?raw";

/**
 * A bank export imports as downloaded: its own column names, no Payee column
 * (w0/m11).
 */
const parse = (text: string): CSVParseResult => parseCSVContent(text, "mdy");
const parseLines = (lines: string[]) => parse(lines.join("\n"));

const read = (parsed: CSVParseResult) =>
  parsed.rows.map(({ date, payee, description, amountInput }) => ({
    date,
    payee,
    description,
    amountInput,
  }));

describe("Chase exports as downloaded (w0/m11)", () => {
  it("previews the checking export: Posting Date, Description, no payee, signed amounts", () => {
    const parsed = parse(chaseChecking);
    expect(parsed.fileFailure).toBeUndefined();
    expect(parsed.validCount).toBe(3);
    expect(parsed.errorCount).toBe(0);
    expect(read(parsed)).toEqual([
      {
        date: "2026-09-13",
        payee: "",
        description: "Online Transfer to Savings",
        amountInput: "-2500.00",
      },
      {
        date: "2026-09-12",
        payee: "",
        description: "Payroll Example Corp",
        amountInput: "3100.00",
      },
      {
        date: "2026-09-10",
        payee: "",
        description: "Sample Grocery 0042",
        amountInput: "-54.21",
      },
    ]);
    expect(parsed.rows.every((row) => row.payeeOptional)).toBe(true);
  });

  it("previews the card export: Transaction Date, not Post Date, and Description, not Memo", () => {
    const parsed = parse(chaseCard);
    expect(parsed.fileFailure).toBeUndefined();
    expect(parsed.validCount).toBe(3);
    expect(read(parsed)).toEqual([
      {
        date: "2026-09-06",
        payee: "",
        description: "Example Books",
        amountInput: "-20.54",
      },
      {
        date: "2026-09-05",
        payee: "",
        description: "Sample Coffee",
        amountInput: "-4.75",
      },
      {
        date: "2026-08-30",
        payee: "",
        description: "Payment Thank You-Mobile",
        amountInput: "500.00",
      },
    ]);
  });

  it("reads a Date,Payee,Description,Amount file exactly as before", () => {
    const parsed = parseLines([
      "Date,Payee,Description,Amount",
      "2026-08-02,qa Shop,Lunch,-12.50",
      "2026-08-03,,Salary,2000.00",
    ]);
    expect(read(parsed)).toEqual([
      {
        date: "2026-08-02",
        payee: "qa Shop",
        description: "Lunch",
        amountInput: "-12.50",
      },
      {
        date: "2026-08-03",
        payee: "",
        description: "Salary",
        amountInput: "2000.00",
      },
    ]);
    // A file that names a payee column still needs a payee in every row.
    expect(parsed.rows[0].payeeOptional).toBeUndefined();
    expect(parsed.rows[1].errors).toEqual(["Payee cannot be empty"]);
  });
});

describe("bank column names (w0/m11)", () => {
  it.each([
    "Date",
    "Transaction Date",
    "Posting Date",
    "Post Date",
    "Posted Date",
    "Date Posted",
    "Booking Date",
  ])("reads a date column headed %s", (header) => {
    const parsed = parseLines([
      `${header},Description,Amount`,
      "08/25/2026,Lunch,-12.50",
    ]);
    expect(parsed.fileFailure).toBeUndefined();
    expect(read(parsed)).toEqual([
      {
        date: "2026-08-25",
        payee: "",
        description: "Lunch",
        amountInput: "-12.50",
      },
    ]);
  });

  it.each([
    "Payee",
    "Merchant",
    "Merchant Name",
    "Name",
    "Counterparty",
    // Starling's (w1/572).
    "Counter Party",
  ])("reads a payee column headed %s", (header) => {
    const parsed = parseLines([
      `Date,${header},Description,Amount`,
      "2026-08-25,qa Shop,Lunch,-12.50",
    ]);
    expect(parsed.validCount).toBe(1);
    expect(parsed.rows[0].payee).toBe("qa Shop");
    expect(parsed.rows[0].payeeOptional).toBeUndefined();
  });

  it.each([
    ["Posting Date,Date", "2026-08-03,2026-08-02"],
    ["Date,Posting Date", "2026-08-02,2026-08-03"],
    ["Booking Date,Transaction Date", "2026-08-03,2026-08-02"],
    ["Transaction Date,Post Date", "2026-08-02,2026-08-03"],
    ["Trans. Date,Post Date", "2026-08-02,2026-08-03"],
  ])(
    "takes Date or Transaction Date over a posting date (%s)",
    (dates, cells) => {
      const parsed = parseLines([
        `${dates},Description,Amount`,
        `${cells},Lunch,-12.50`,
      ]);
      expect(parsed.validCount).toBe(1);
      expect(parsed.rows[0].date).toBe("2026-08-02");
    },
  );

  it("refuses two date columns of the same rank rather than pick one", () => {
    expect(
      parseLines([
        "Date,Transaction Date,Description,Amount",
        "2026-08-01,2026-08-02,Lunch,-12.50",
      ]).fileFailure,
    ).toEqual({ kind: "columns" });
  });

  it("takes Description over Memo and Details whatever their order", () => {
    const parsed = parseLines([
      "Date,Memo,Details,Description,Amount",
      "2026-08-02,memo text,details text,Lunch,-12.50",
    ]);
    expect(parsed.validCount).toBe(1);
    expect(parsed.rows[0].description).toBe("Lunch");
  });

  it("reads Memo or Details as the description when there is no other", () => {
    for (const header of ["Memo", "Details"]) {
      const parsed = parseLines([
        `Posting Date,${header},Amount`,
        "08/25/2026,Lunch,-12.50",
      ]);
      expect(parsed.validCount, header).toBe(1);
      expect(parsed.rows[0].description, header).toBe("Lunch");
    }
  });

  it("never takes a column of DEBIT/CREDIT words as the description", () => {
    // Without the rule, Details and Memo tie and the file is refused.
    const parsed = parseLines([
      "Details,Posting Date,Memo,Amount",
      "DEBIT,08/25/2026,Lunch,-12.50",
      "CREDIT,08/26/2026,Salary,2000.00",
    ]);
    expect(parsed.validCount).toBe(2);
    expect(parsed.rows.map((row) => row.description)).toEqual([
      "Lunch",
      "Salary",
    ]);
    // With nothing else to read, the file is refused, not imported as DEBIT.
    expect(
      parseLines([
        "Details,Posting Date,Amount",
        "DEBIT,08/25/2026,-12.50",
        "CREDIT,08/26/2026,2000.00",
      ]).fileFailure,
    ).toEqual({ kind: "columns" });
    // Nor is one inferred as the missing description.
    expect(
      parseLines(["Date,Payee,Kind,Amount", "2026-08-25,qa Shop,DEBIT,-12.50"])
        .fileFailure,
    ).toEqual({ kind: "columns" });
  });

  it("refuses a DEBIT/CREDIT Details column beside unsigned amounts, naming it", () => {
    const parsed = parseLines([
      "Details,Posting Date,Description,Amount",
      "DEBIT,08/25/2026,Lunch,12.50",
      "CREDIT,08/26/2026,Salary,2000.00",
    ]);
    expect(parsed.fileFailure).toEqual({
      kind: "posting-column",
      column: "Details",
      role: "direction",
    });
  });

  it("refuses Wise's OUT/IN and Alipay's 支出/收入 beside unsigned amounts, naming the column (w1/623)", () => {
    expect(
      parseLines([
        "Date,Description,Amount,Direction",
        "2026-01-15,Rent Jan,99.50,OUT",
        "2026-01-16,Salary,2000.00,IN",
        "2026-01-17,Convert,10.00,NEUTRAL",
      ]).fileFailure,
    ).toEqual({
      kind: "posting-column",
      column: "Direction",
      role: "direction",
    });
    expect(
      parseLines([
        "日期,描述,金额,收/支",
        "2026-01-15,房租,99.50,支出",
        "2026-01-16,工资,2000.00,收入",
      ]).fileFailure,
    ).toEqual({ kind: "posting-column", column: "收/支", role: "direction" });
    // In/Out under a header that names no direction is left alone.
    const note = parseLines([
      "Date,Description,Amount,Note",
      "2026-01-15,Rent Jan,99.50,Out",
      "2026-01-16,Salary,2000.00,In",
    ]);
    expect(note.fileFailure).toBeUndefined();
    expect(note.rows.map((row) => row.amountInput)).toEqual([
      "99.50",
      "2000.00",
    ]);
  });

  it("refuses a Volksbank export's Soll/Haben beside its unsigned Umsatz, naming the column (w1/624)", () => {
    // Without its `Währung` column, which the free reading stops at first.
    expect(
      parseLines([
        "Buchungstag;Vorgang/Verwendungszweck;Umsatz;Soll/Haben",
        "15.01.2025;REWE Markt;12,50;S",
        "16.01.2025;Gehalt Januar;2.500,00;H",
      ]).fileFailure,
    ).toEqual({
      kind: "posting-column",
      column: "Soll/Haben",
      role: "direction",
    });
    // S/H under a header that names no direction is left alone.
    const size = parseLines([
      "Date,Description,Amount,Size",
      "2025-01-15,Shirt,12.50,S",
      "2025-01-16,Coat,80.00,H",
    ]);
    expect(size.fileFailure).toBeUndefined();
    expect(size.rows.map((row) => row.amountInput)).toEqual(["12.50", "80.00"]);
  });

  it("refuses a Volksbank export's S/H under a blank header, naming its position (w1/625)", () => {
    for (const blank of [" ", "", '""']) {
      expect(
        parseLines([
          `Buchungstag;Vorgang/Verwendungszweck;Umsatz;${blank}`,
          "15.01.2025;REWE Markt;12,50;S",
          "16.01.2025;Gehalt Januar;2.500,00;H",
        ]).fileFailure,
      ).toEqual({
        kind: "posting-column",
        column: "",
        role: "direction",
        position: 4,
      });
    }
  });

  it("refuses two payee columns rather than pick one", () => {
    expect(
      parseLines([
        "Date,Payee,Merchant,Description,Amount",
        "2026-08-25,qa Shop,qa Store,Lunch,-12.50",
      ]).fileFailure,
    ).toEqual({ kind: "columns" });
  });

  it("never guesses an unknown column is the payee", () => {
    const parsed = parseLines([
      "Date,Description,Amount,Balance",
      "2026-08-25,Lunch,-12.50,987.50",
    ]);
    expect(parsed.validCount).toBe(1);
    expect(parsed.rows[0].payee).toBe("");
  });

  it.each([
    ["995.50", "2230.06"],
    ['"(€1.234,50)"', '"2.230,06"'],
  ])("never infers a description from amounts %s and %s", (first, second) => {
    const parsed = parseLines([
      "Date,Payee,Unlabeled,Amount",
      `2026-08-01,Example Shop,${first},-4.50`,
      "2026-08-02,Example Shop, ,3.00",
      `2026-08-03,Example Employer,${second},1234.56`,
    ]);
    expect(parsed.fileFailure).toEqual({ kind: "columns" });
  });

  it("keeps descriptions whose column has both numeric and text values", () => {
    const parsed = parseLines([
      "Date,Payee,Notes,Amount",
      "2026-08-01,Example Shop,42,-4.50",
      "2026-08-03,Example Employer,August salary,1234.56",
    ]);
    expect(parsed.validCount).toBe(2);
    expect(parsed.rows.map((row) => row.description)).toEqual([
      "42",
      "August salary",
    ]);
  });

  // Some banks write a placeholder where a row has no note.
  it.each(["-", "--", "$"])(
    "keeps a Notes column holding only the placeholder %s",
    (placeholder) => {
      const parsed = parseLines([
        "Date,Payee,Notes,Amount",
        `2026-08-01,Example Shop,${placeholder},-4.50`,
        `2026-08-03,Example Employer,${placeholder},1234.56`,
      ]);
      expect(parsed.fileFailure).toBeUndefined();
      expect(parsed.validCount).toBe(2);
      expect(parsed.rows.map((row) => row.description)).toEqual([
        placeholder,
        placeholder,
      ]);
    },
  );

  it("honors a named Memo column containing only numeric descriptions", () => {
    const parsed = parseLines([
      "Date,Payee,Memo,Amount",
      "2026-08-01,Example Shop,12345,-4.50",
    ]);
    expect(parsed.validCount).toBe(1);
    expect(parsed.rows[0].description).toBe("12345");
  });

  it("keeps a payee-less row valid when its date order is switched", () => {
    const parsed = parseLines([
      "Posting Date,Description,Amount",
      "03/04/2026,Lunch,-12.50",
    ]);
    expect(parsed.assumedDateOrder).toBeDefined();
    const [row] = withDateOrder(parsed.rows, "dmy");
    expect(row.date).toBe("2026-04-03");
    expect(row.payeeOptional).toBe(true);
    expect(row.errors).toBeUndefined();
  });
});

/**
 * N26 heads its amount column `Amount (EUR)` and Apple Card `Amount (USD)`:
 * the currency is in the header, not the cells. The free reading refused
 * both files for having no Amount column, and read `Amount` while ignoring
 * an `Amount (EUR)` beside it. It now maps the column and hands its
 * currency to Configure, which refuses to post it as another (w1/561), as
 * `bea import` does (w1/559).
 */
describe("an amount header naming its currency (w1/561)", () => {
  it("previews a Date,Description,Amount (EUR) file and carries its currency", () => {
    const parsed = parseLines([
      "Date,Description,Amount (EUR)",
      "2026-09-01,Sample Market,-23.40",
      "2026-09-02,Example Employer,2500.00",
    ]);
    expect(parsed.fileFailure).toBeUndefined();
    expect(parsed.validCount).toBe(2);
    expect(parsed.rows.map((row) => row.amountInput)).toEqual([
      "-23.40",
      "2500.00",
    ]);
    expect(parsed.amountCurrency).toEqual({
      column: "Amount (EUR)",
      currencies: ["EUR"],
    });
  });

  it("previews Apple Card's export with no other change", () => {
    const parsed = parseLines([
      "Transaction Date,Clearing Date,Description,Merchant,Category,Type,Amount (USD),Purchased By",
      "09/14/2026,09/15/2026,SAMPLE COFFEE 0042,Sample Coffee,Restaurants,Purchase,4.50,Jane Doe",
    ]);
    expect(parsed.fileFailure).toBeUndefined();
    expect(read(parsed)).toEqual([
      {
        date: "2026-09-14",
        payee: "Sample Coffee",
        description: "SAMPLE COFFEE 0042",
        amountInput: "4.50",
      },
    ]);
    expect(parsed.amountCurrency).toEqual({
      column: "Amount (USD)",
      currencies: ["USD"],
    });
  });

  it("reads a translated amount header with its code (Betrag (EUR))", () => {
    const parsed = parseLines([
      "Buchungstag;Verwendungszweck;Betrag (EUR)",
      "01.09.2026;Kaffee;-4,50",
    ]);
    expect(parsed.fileFailure).toBeUndefined();
    expect(parsed.rows[0].amount).toBe(-4.5);
    expect(parsed.amountCurrency).toEqual({
      column: "Betrag (EUR)",
      currencies: ["EUR"],
    });
  });

  it("refuses Amount beside Amount (EUR) rather than pick one", () => {
    expect(
      parseLines([
        "Date,Description,Amount,Amount (EUR)",
        "2026-09-01,Coffee,-4.50,-4.50",
      ]).fileFailure,
    ).toEqual({ kind: "columns" });
  });

  it("refuses a second amount whose header carries a code, naming it", () => {
    expect(
      parseLines([
        "Date,Description,Amount (EUR),Debit (EUR)",
        "2026-09-01,Coffee,-4.50,4.50",
      ]).fileFailure,
    ).toEqual({
      kind: "posting-column",
      column: "Debit (EUR)",
      role: "amount",
    });
  });

  it.each(["Amount (net)", "Amount (eur)", "Amount (USD, net)", "Amount EUR"])(
    "claims no amount for %s, as bea import does not",
    (header) => {
      expect(
        parseLines([`Date,Description,${header}`, "2026-09-01,Coffee,-4.50"])
          .fileFailure,
      ).toEqual({ kind: "columns" });
    },
  );

  it("never reads a code as an amount for a text column (Description (EUR))", () => {
    expect(
      parseLines(["Date,Description (EUR),Amount", "2026-09-01,Coffee,-4.50"])
        .fileFailure,
    ).toEqual({ kind: "columns" });
  });

  it("names no currency for a plain Amount column", () => {
    const parsed = parseLines([
      "Date,Description,Amount",
      "2026-09-01,Coffee,-4.50",
    ]);
    expect(parsed.validCount).toBe(1);
    expect(parsed.amountCurrency).toBeUndefined();
  });
});

/**
 * DKB heads its amount column `Betrag (€)`: the symbol, not the code. The free
 * reading refused the file for having no Amount column while it read
 * `Betrag (EUR)`. A symbol that names a currency now reads as the code does,
 * as `bea import` reads it (w1/566).
 */
describe("an amount header naming its currency by symbol (w1/566)", () => {
  it("reads DKB's export and carries its currency", () => {
    const parsed = parse(dkb);
    expect(parsed.fileFailure).toBeUndefined();
    expect(
      parsed.rows.map(({ description, amountInput }) => ({
        description,
        amountInput,
      })),
    ).toEqual([
      { description: "Card purchase 0001", amountInput: "-12,34" },
      { description: "Salary January", amountInput: "1.500,00" },
    ]);
    expect(parsed.amountCurrency).toEqual({
      column: "Betrag (€)",
      currencies: ["EUR"],
    });
  });

  it.each(["Betrag (€)", "Betrag(€)"])("previews %s", (header) => {
    const parsed = parseLines([
      `Buchungstag;Verwendungszweck;${header}`,
      "01.09.2026;Kaffee;-4,50",
    ]);
    expect(parsed.fileFailure).toBeUndefined();
    expect(parsed.rows[0].amount).toBe(-4.5);
    expect(parsed.amountCurrency).toEqual({
      column: header,
      currencies: ["EUR"],
    });
  });

  it("carries every currency a pound header can mean", () => {
    const parsed = parseLines([
      "Date,Description,Amount (£)",
      "2026-09-01,Tesco,-12.34",
    ]);
    expect(parsed.validCount).toBe(1);
    expect(parsed.amountCurrency).toEqual({
      column: "Amount (£)",
      currencies: ["GBP", "GIP", "FKP", "SHP", "EGP"],
    });
  });

  it.each(["Amount ($)", "Amount (¥)", "Description (€)"])(
    "claims no amount for %s, as bea import does not",
    (header) => {
      expect(
        parseLines([`Date,Memo,${header}`, "2026-09-01,Coffee,-4.50"])
          .fileFailure,
      ).toEqual({ kind: "columns" });
    },
  );

  it("refuses Amount beside Amount (€) rather than pick one", () => {
    expect(
      parseLines([
        "Date,Description,Amount,Amount (€)",
        "2026-09-01,Coffee,-4.50,-4.50",
      ]).fileFailure,
    ).toEqual({ kind: "columns" });
  });
});

/**
 * DKB dates its rows `15.01.26`: day first, a two-digit year. Smart Import
 * read no dotted date with a two-digit year, so every row of the export was
 * refused as "Invalid date format" (w1/567). It reads them as `bea import`
 * does (`%d.%m.%y`), whatever the app language's order.
 */
describe("DKB's two-digit-year dates (w1/567)", () => {
  it.each(["mdy", "dmy"] as const)(
    "previews DKB's export with every row dated (%s)",
    (order) => {
      const parsed = parseCSVContent(dkb, order);
      expect(parsed.fileFailure).toBeUndefined();
      expect(parsed.errorCount).toBe(0);
      expect(parsed.validCount).toBe(2);
      expect(
        parsed.rows.map(({ date, description, amountInput }) => ({
          date,
          description,
          amountInput,
        })),
      ).toEqual([
        {
          date: "2026-01-15",
          description: "Card purchase 0001",
          amountInput: "-12,34",
        },
        {
          date: "2026-01-28",
          description: "Salary January",
          amountInput: "1.500,00",
        },
      ]);
      expect(parsed.assumedDateOrder).toBeUndefined();
    },
  );

  it("reads a day and month that read either way day first, asking nothing", () => {
    const parsed = parseLines([
      "Buchungstag;Verwendungszweck;Betrag (€)",
      "03.04.26;Kaffee;-4,50",
    ]);
    expect(parsed.errorCount).toBe(0);
    expect(parsed.rows[0].date).toBe("2026-04-03");
    expect(parsed.rows[0].dateInput).toBeUndefined();
  });
});

/**
 * N26 has no Description column: its free text is under `Payment Reference`
 * and its payee under `Partner Name` (`Payee` before 2023). The free reading
 * refused the file for having no description, as `bea import --csv auto`
 * refused it for having no narration (w1/562).
 */
describe("N26 exports as downloaded (w1/562)", () => {
  it("previews the export: Partner Name as the payee, Payment Reference as the description", () => {
    const parsed = parse(n26);
    expect(parsed.fileFailure).toBeUndefined();
    expect(parsed.errorCount).toBe(0);
    expect(read(parsed)).toEqual([
      {
        date: "2026-01-05",
        payee: "Example Grocer",
        description: "Card purchase 0001",
        amountInput: "-12.34",
      },
      {
        date: "2026-01-07",
        payee: "Example Employer GmbH",
        description: "Salary January",
        amountInput: "1500.00",
      },
    ]);
    expect(parsed.amountCurrency).toEqual({
      column: "Amount (EUR)",
      currencies: ["EUR"],
    });
  });

  it("books a card purchase abroad from Amount (EUR), not its Original Amount", () => {
    const parsed = parse(
      `${n26.trimEnd()}\n"2026-01-09","2026-01-10","Example Shop US","","Presentment","Card purchase 0002","Main Account","-9.27","-10.00","USD","1.0787"\n`,
    );
    expect(parsed.fileFailure).toBeUndefined();
    expect(parsed.rows.at(-1)?.amountInput).toBe("-9.27");
  });

  it("previews the export from before 2023 with its Payment reference", () => {
    const parsed = parseLines([
      "Date,Payee,Account number,Transaction type,Payment reference,Amount (EUR),Amount (Foreign Currency),Type Foreign Currency,Exchange Rate",
      "2026-01-05,Example Grocer,DE00000000000000000000,MasterCard Payment,Card purchase 0001,-12.34,-12.34,EUR,1.0",
    ]);
    expect(parsed.fileFailure).toBeUndefined();
    expect(read(parsed)).toEqual([
      {
        date: "2026-01-05",
        payee: "Example Grocer",
        description: "Card purchase 0001",
        amountInput: "-12.34",
      },
    ]);
  });

  it("refuses Partner Name beside Payee rather than pick one, as bea import does", () => {
    expect(
      parseLines([
        "Date,Partner Name,Payee,Description,Amount",
        "2026-01-05,A,B,Lunch,-4.50",
      ]).fileFailure,
    ).toEqual({ kind: "columns" });
  });
});

/**
 * A Wise statement heads its free text `Description` and carries a
 * `Payment Reference` beside it. w1/562 ranked N26's `Payment Reference`
 * with `Description`, so the two tied and Smart Import refused every Wise
 * statement as unreadable columns. `Payment Reference` now fills the
 * description only when no other column does, as `bea import` reads it
 * (w1/574, w1/575).
 */
describe("Wise statements as downloaded (w1/575)", () => {
  const wiseHeader = wise
    .split(/\r?\n/)[0]
    .split(",")
    .map((cell) => cell.replace(/^"|"$/g, ""));
  const fieldOf = (fields: (string | null)[], column: string) =>
    fields[wiseHeader.indexOf(column)];

  it("maps Description, not Payment Reference, as the description", () => {
    const { supported, fields } = detectHeaderRow(wiseHeader);
    expect(supported).toBe(true);
    expect(fieldOf(fields, "Date")).toBe("date");
    expect(fieldOf(fields, "Amount")).toBe("amount");
    expect(fieldOf(fields, "Merchant")).toBe("payee");
    expect(fieldOf(fields, "Description")).toBe("description");
    expect(fieldOf(fields, "Payment Reference")).toBeNull();
  });

  it("names the Currency column as the reason it stops, not its columns", () => {
    expect(parse(wise).fileFailure).toEqual({
      kind: "posting-column",
      column: "Currency",
      role: "currency",
    });
  });

  it.each([
    ["Date,Payment Reference,Description,Amount", "2026-01-05,Ref,Lunch,-4.50"],
    ["Date,Description,Payment Reference,Amount", "2026-01-05,Lunch,Ref,-4.50"],
    ["Date,Payment Reference,Memo,Amount", "2026-01-05,Ref,Lunch,-4.50"],
    ["Date,Payment Reference,Details,Amount", "2026-01-05,Ref,Lunch,-4.50"],
  ])("reads %s with the other column as the description", (header, cells) => {
    const parsed = parseLines([header, cells]);
    expect(parsed.fileFailure).toBeUndefined();
    expect(read(parsed)).toEqual([
      {
        date: "2026-01-05",
        payee: "",
        description: "Lunch",
        amountInput: "-4.50",
      },
    ]);
  });
});

/**
 * DKB heads who paid `Zahlungspflichtige*r` and who was paid
 * `Zahlungsempfänger*in`, and the account holder fills one of the two on
 * every row. Smart Import knew neither gender-star spelling, so every row of
 * the export came in with no payee (w1/568). The star now reads as the plain
 * name, and a row that moves money in takes its payee from who paid, as
 * `bea import` reads a `payer=` column.
 */
describe("DKB's counterparty columns (w1/568)", () => {
  it("previews each row's counterparty, never the account holder, as its payee", () => {
    const parsed = parse(dkb);
    expect(parsed.fileFailure).toBeUndefined();
    expect(parsed.errorCount).toBe(0);
    expect(
      parsed.rows.map(({ payee, amountInput }) => ({ payee, amountInput })),
    ).toEqual([
      { payee: "Example Grocer", amountInput: "-12,34" },
      { payee: "Example Employer GmbH", amountInput: "1.500,00" },
    ]);
  });

  it.each(["Zahlungsempfänger*in", "Empfänger*innen", "Zahlungsempfänger"])(
    "reads %s as the payee",
    (header) => {
      const parsed = parseLines([
        `Buchungstag;${header};Verwendungszweck;Betrag`,
        "15.01.26;Example Grocer;Card purchase 0001;-12,34",
      ]);
      expect(parsed.errorCount).toBe(0);
      expect(parsed.rows[0].payee).toBe("Example Grocer");
    },
  );

  it.each([
    ["-12,34", "Example Grocer"],
    ["12,34-", "Example Grocer"],
    ["(12,34)", "Example Grocer"],
    ["0,00", "Example Grocer"],
    ["12,34", "Example Employer GmbH"],
    ["+12,34", "Example Employer GmbH"],
  ])("reads the payee of a %s row as %s", (amount, payee) => {
    const parsed = parseLines([
      "Buchungstag;Zahlungspflichtige*r;Zahlungsempfänger*in;Verwendungszweck;Betrag",
      `15.01.26;Example Employer GmbH;Example Grocer;Text;${amount}`,
    ]);
    expect(parsed.errorCount).toBe(0);
    expect(parsed.rows[0].payee).toBe(payee);
  });

  it("leaves a payer column with no payee column beside it unread", () => {
    const parsed = parseLines([
      "Buchungstag;Zahlungspflichtige*r;Verwendungszweck;Betrag",
      "28.01.26;Example Employer GmbH;Salary January;1.500,00",
    ]);
    expect(parsed.errorCount).toBe(0);
    expect(parsed.rows[0]).toMatchObject({ payee: "", payeeOptional: true });
  });
});

/**
 * NatWest, RBS and Ulster Bank head their money `Value` and start every text
 * cell with `'`, the guard that keeps a spreadsheet from reading it as a
 * number or formula. Smart Import refused the export for having no Amount
 * column, and once the amount was mapped every description kept the guard.
 * `Value` now fills the amount only when no other column does, and a text
 * cell is read without one leading `'`, as `bea import` reads them (w1/577,
 * w1/579).
 */
describe("NatWest statements as downloaded (w1/579)", () => {
  it("previews the export: Value as the amount, text without the guard", () => {
    const parsed = parse(natwest);
    expect(parsed.fileFailure).toBeUndefined();
    expect(parsed.errorCount).toBe(0);
    expect(read(parsed)).toEqual([
      {
        date: "2026-01-15",
        payee: "",
        description: "4271 14JAN26 , EXAMPLE STORES 0001 , LONDON GB",
        amountInput: "-12.50",
      },
      {
        date: "2026-01-16",
        payee: "",
        description: "EXAMPLE EMPLOYER LTD , SALARY",
        amountInput: "1500.00",
      },
      {
        date: "2026-01-20",
        payee: "",
        description: "EXAMPLE ENERGY",
        amountInput: "-45.00",
      },
      {
        date: "2026-01-21",
        payee: "",
        description: "4271 20JAN26 , MCDONALD'S 0002 , LONDON GB",
        amountInput: "-6.20",
      },
    ]);
    // `15/01/2026` proves the day comes first.
    expect(parsed.assumedDateOrder).toBeUndefined();
  });

  it.each([
    ["Amount,Value", "-4.50,-9.00"],
    ["Value,Amount", "-9.00,-4.50"],
  ])("maps Amount, not Value, from %s", (amounts, cells) => {
    const header = `Date,Description,${amounts}`;
    const { supported, fields } = detectHeaderRow(header.split(","));
    expect(supported).toBe(true);
    expect(fields.filter((field) => field === "amount")).toHaveLength(1);
    const parsed = parseLines([header, `2026-01-05,Lunch,${cells}`]);
    expect(parsed.fileFailure).toBeUndefined();
    expect(parsed.rows[0].amountInput).toBe("-4.50");
  });

  it("keeps an apostrophe that is no leading guard, in payee, payer and description", () => {
    const parsed = parseLines([
      "Buchungstag;Zahlungspflichtige*r;Zahlungsempfänger*in;Verwendungszweck;Betrag",
      "15.01.26;;'Example Diner;McDonald's;-6,20",
      "16.01.26;'Example Employer;Example Holder;'Salary;1.500,00",
      "17.01.26;;O'Brien Hardware;''Twas Cafe;-9,00",
    ]);
    expect(parsed.errorCount).toBe(0);
    expect(
      parsed.rows.map(({ payee, description }) => ({ payee, description })),
    ).toEqual([
      { payee: "Example Diner", description: "McDonald's" },
      { payee: "Example Employer", description: "Salary" },
      { payee: "O'Brien Hardware", description: "'Twas Cafe" },
    ]);
  });

  it("reads a headerless file's payee and description without the guard", () => {
    const parsed = parseLines(["2026-01-20,'Example Energy,'Gas bill,-45.00"]);
    expect(parsed.errorCount).toBe(0);
    expect(parsed.rows[0]).toMatchObject({
      payee: "Example Energy",
      description: "Gas bill",
    });
  });
});

/**
 * ING (Netherlands) heads the shop or counterparty `Naam / Omschrijving`;
 * its `Mededelingen` holds only a card's sequence number, date and terminal.
 * No alias named the counterparty column, so neither Smart Import nor
 * `bea import` read a payee from it (w1/610).
 */
describe("ING exports as downloaded (w1/610)", () => {
  const [header, ...records] = ing
    .trimEnd()
    .split(/\r?\n/)
    .map((line) => line.split(";").map((cell) => cell.replace(/^"|"$/g, "")));

  it("maps Naam / Omschrijving as the payee and Mededelingen as the description", () => {
    const { supported, fields } = detectHeaderRow(header, records);
    expect(supported).toBe(true);
    expect(
      Object.fromEntries(
        fields.flatMap((field, index) =>
          field ? [[field, header[index]]] : [],
        ),
      ),
    ).toEqual({
      date: "Datum",
      payee: "Naam / Omschrijving",
      amount: "Bedrag (EUR)",
      description: "Mededelingen",
    });
  });
});

/**
 * NAB heads its description `Transaction Details` and fills `Merchant Name`
 * for card purchases only. No alias named the description column, so a
 * salary or a transfer kept no text at all, as `bea import` wrote it
 * (w1/616).
 */
describe("NAB exports as downloaded (w1/616)", () => {
  it("maps Transaction Details as the description beside Merchant Name", () => {
    const header =
      "Date,Amount,Account Number,,Transaction Type,Transaction Details,Balance,Category,Merchant Name".split(
        ",",
      );
    const { supported, fields } = detectHeaderRow(header);
    expect(supported).toBe(true);
    expect(
      Object.fromEntries(
        fields.flatMap((field, index) =>
          field ? [[field, header[index]]] : [],
        ),
      ),
    ).toEqual({
      date: "Date",
      amount: "Amount",
      description: "Transaction Details",
      payee: "Merchant Name",
    });
  });
});

/**
 * Revolut dates a row `Started Date` and `Completed Date`, Westpac heads its
 * description `Narrative`, and Up has only `Time` and `Total (AUD)` for its
 * date and amount. No alias named them, as `bea import` read none of them
 * either (w1/617).
 */
describe("Revolut, Westpac and Up exports as downloaded (w1/617)", () => {
  const mapped = (header: string[]) => {
    const { fields } = detectHeaderRow(header);
    return Object.fromEntries(
      fields.flatMap((field, index) => (field ? [[field, header[index]]] : [])),
    );
  };

  it("maps Revolut's Started Date as the date, over its Completed Date", () => {
    const header =
      "Type,Product,Started Date,Completed Date,Description,Amount,Fee,Currency,State,Balance".split(
        ",",
      );
    expect(detectHeaderRow(header).supported).toBe(true);
    expect(mapped(header)).toEqual({
      date: "Started Date",
      description: "Description",
      amount: "Amount",
    });
    // Its Currency column stops the import, as Wise's does, so a PENDING
    // or REVERTED row is never booked through it.
    expect(
      parseLines([
        header.join(","),
        "CARD_PAYMENT,Current,2026-01-17,,Uber,-8.20,0.00,GBP,PENDING,",
      ]).fileFailure,
    ).toEqual({ kind: "posting-column", column: "Currency", role: "currency" });
  });

  it("maps Westpac's Narrative as the description", () => {
    const header =
      "Bank Account,Date,Narrative,Debit Amount,Credit Amount,Balance,Categories,Serial".split(
        ",",
      );
    // Money out and in stay apart, which Smart Import does not read.
    expect(mapped(header)).toEqual({ date: "Date", description: "Narrative" });
  });

  it("maps Up's Time and Total (AUD) as the date and the amount", () => {
    const header =
      "Time,BSB / Account Number,Transaction Type,Payee,Description,Category,Tags,Subtotal (AUD),Currency,Subtotal (Transaction Currency),Round Up (AUD),Total (AUD),Payment Method,Settled Date".split(
        ",",
      );
    const { supported, amountCurrency } = detectHeaderRow(header);
    expect(supported).toBe(true);
    expect(mapped(header)).toEqual({
      date: "Time",
      payee: "Payee",
      description: "Description",
      amount: "Total (AUD)",
    });
    expect(amountCurrency).toEqual({
      column: "Total (AUD)",
      currencies: ["AUD"],
    });
  });

  it("keeps Monzo's Date as the date beside its Time", () => {
    const header =
      "Transaction ID,Date,Time,Type,Name,Emoji,Category,Amount,Currency,Local amount,Local currency,Notes and #tags,Address,Receipt,Description,Category split,Money Out,Money In".split(
        ",",
      );
    expect(mapped(header)).toMatchObject({ date: "Date", amount: "Amount" });
  });

  it("takes Amount over Total, and refuses Total beside Value rather than pick one", () => {
    expect(mapped(["Date", "Description", "Total", "Amount"])).toEqual({
      date: "Date",
      description: "Description",
      amount: "Amount",
    });
    expect(
      detectHeaderRow(["Date", "Description", "Total", "Value"]).supported,
    ).toBe(false);
  });

  it("reads NAB's two-digit-year dates as bea import does", () => {
    const parsed = parseLines([
      "Date,Amount,Description",
      "15 Jan 26,-12.50,Woolworths",
      "31 Dec 68,-1.00,a",
      "01 Jan 69,-2.00,b",
    ]);
    expect(parsed.errorCount).toBe(0);
    expect(parsed.rows.map(({ date }) => date)).toEqual([
      "2026-01-15",
      "2068-12-31",
      "1969-01-01",
    ]);
  });
});
