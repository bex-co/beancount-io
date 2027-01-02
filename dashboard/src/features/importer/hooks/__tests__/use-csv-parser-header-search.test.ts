import { describe, expect, it } from "vitest";
import { parseCSVContent } from "../use-csv-parser";
import type { CSVParseResult } from "../../types";

/**
 * Bank exports as banks give them: lines above the header (w5/1530) and
 * column names in the reader's language (w5/1561). Each file is its source
 * note's own fixture. Before the header search, the first two files read
 * every row's running balance as its amount.
 */
const parse = (lines: string[], order: "mdy" | "dmy" = "mdy") =>
  parseCSVContent(lines.join("\n"), order);

const amounts = (parsed: CSVParseResult) =>
  parsed.rows.map((row) => row.amountInput);

const cells = (parsed: CSVParseResult) =>
  parsed.rows.flatMap((row) => [
    row.date,
    row.payee,
    row.description,
    row.amountInput,
  ]);

describe("a header below the first line (w5/1530)", () => {
  it("reads the rows under an account preamble by name, never the balance", () => {
    const parsed = parse([
      "Account: Checking ****1234",
      "",
      "Date,Description,Amount,Balance",
      "2026-08-01,Coffee,-4.50,995.50",
      "2026-08-02,Salary,1234.56,2230.06",
    ]);
    expect(parsed.validCount).toBe(2);
    expect(parsed.errorCount).toBe(0);
    expect(amounts(parsed)).toEqual(["-4.50", "1234.56"]);
    expect(parsed.rows.map((row) => row.amount)).toEqual([-4.5, 1234.56]);
    expect(parsed.rows.map((row) => row.description)).toEqual([
      "Coffee",
      "Salary",
    ]);
    // Neither the header nor the balance is a row or a cell anywhere.
    expect(cells(parsed)).not.toContain("Date");
    expect(cells(parsed)).not.toContain("995.50");
    expect(cells(parsed)).not.toContain("2230.06");
    expect(parsed.skippedLines).toBe(1);
  });

  it("skips three preamble lines and a blank line above a full header", () => {
    const parsed = parse([
      "Statement for Checking",
      "Account,****1234",
      "Period,2026-08-01 to 2026-08-31",
      "",
      "Date,Payee,Description,Amount",
      "2026-08-01,Acme,Coffee,-4.50",
      "2026-08-02,Employer,Salary,1234.56",
    ]);
    expect(parsed.validCount).toBe(2);
    expect(parsed.errorCount).toBe(0);
    expect(parsed.rows.map((row) => row.payee)).toEqual(["Acme", "Employer"]);
    expect(amounts(parsed)).toEqual(["-4.50", "1234.56"]);
    expect(parsed.skippedLines).toBe(3);
  });

  it("takes the delimiter from Excel's sep= line and skips it", () => {
    const parsed = parse([
      "sep=;",
      "Date;Payee;Description;Amount",
      "2026-08-01;Acme;Coffee;-12,50",
    ]);
    expect(parsed.validCount).toBe(1);
    expect(parsed.errorCount).toBe(0);
    expect(parsed.rows[0].amount).toBe(-12.5);
    expect(parsed.fileFailure).toBeUndefined();
    // Read for free: the rows go to Preview, not to the AI offer.
    expect(parsed.blockLlmFallback).toBe("recognized-layout");
    expect(parsed.skippedLines).toBe(1);
  });

  it("reads a headerless file after a sep= line by position", () => {
    const parsed = parse(["sep=;", "2026-08-01;Acme;Coffee;-12,50"]);
    expect(parsed.validCount).toBe(1);
    expect(parsed.rows[0].payee).toBe("Acme");
    expect(parsed.skippedLines).toBeUndefined();
  });

  it("takes the delimiter from a Sparkasse header under a quoted ; preamble", () => {
    const parsed = parse(
      [
        '"Umsätze Girokonto";"DE00 1234 5678 9012 3456 78"',
        '""',
        '"Buchungstag";"Valutadatum";"Auftraggeber/Empfänger";"Verwendungszweck";"Betrag";"Saldo"',
        '"01.08.2026";"01.08.2026";"Bäckerei";"Brötchen";"-4,50";"995,50"',
        '"02.08.2026";"02.08.2026";"Arbeitgeber GmbH";"Gehalt August";"1.234,56";"2.230,06"',
      ],
      "dmy",
    );
    expect(parsed.fileFailure).toBeUndefined();
    expect(parsed.validCount).toBe(2);
    expect(parsed.rows.map((row) => row.date)).toEqual([
      "2026-08-01",
      "2026-08-02",
    ]);
    expect(parsed.rows.map((row) => row.payee)).toEqual([
      "Bäckerei",
      "Arbeitgeber GmbH",
    ]);
    expect(parsed.rows.map((row) => row.description)).toEqual([
      "Brötchen",
      "Gehalt August",
    ]);
    expect(parsed.rows.map((row) => row.amount)).toEqual([-4.5, 1234.56]);
    expect(parsed.skippedLines).toBe(1);
  });

  it("names the header's line when it is recognized but cannot be used", () => {
    const parsed = parse([
      "Account: Checking",
      "Date,Description,Amount,Amount",
      "2026-08-01,Coffee,-4.50,-4.50",
    ]);
    expect(parsed.validCount).toBe(0);
    expect(parsed.fileFailure).toEqual({ kind: "columns", line: 2 });
  });

  it("numbers a broken record from the file's top", () => {
    const parsed = parse([
      "Account: Checking",
      "Date,Payee,Description,Amount",
      "2026-08-01,Acme,Coffee,-4.50",
      '2026-08-02,"Acme"x,Coffee,-4.50',
    ]);
    expect(parsed.fileFailure).toEqual({ kind: "malformed", record: 4 });
  });

  it("still reads a headerless four-column file by position", () => {
    const parsed = parse(["2026-08-01,Acme,Coffee,-4.50"]);
    expect(parsed.validCount).toBe(1);
    expect(parsed.rows[0]).toMatchObject({
      date: "2026-08-01",
      payee: "Acme",
      description: "Coffee",
      amount: -4.5,
    });
    expect(parsed.skippedLines).toBeUndefined();
  });

  it("still reads a first-line English header as before", () => {
    const parsed = parse([
      "Date,Payee,Description,Amount",
      "2026-08-01,Acme,Coffee,-4.50",
      "2026-08-02,Employer,Salary,1234.56",
    ]);
    expect(parsed.validCount).toBe(2);
    expect(parsed.rows.map((row) => row.payee)).toEqual(["Acme", "Employer"]);
    expect(amounts(parsed)).toEqual(["-4.50", "1234.56"]);
    expect(parsed.skippedLines).toBeUndefined();
  });
});

describe("column names in the reader's language (w5/1561)", () => {
  it("reads the German hint's names and ignores Saldo", () => {
    const parsed = parse(
      [
        "Datum;Beschreibung;Betrag;Saldo",
        "01.08.2026;Bäckerei Brötchen;-4,50;995,50",
        "02.08.2026;Gehalt August;1.234,56;2.230,06",
      ],
      "dmy",
    );
    expect(parsed.validCount).toBe(2);
    expect(parsed.errorCount).toBe(0);
    expect(parsed.rows.map((row) => row.payee)).toEqual(["", ""]);
    expect(parsed.rows.map((row) => row.description)).toEqual([
      "Bäckerei Brötchen",
      "Gehalt August",
    ]);
    expect(parsed.rows.map((row) => row.amount)).toEqual([-4.5, 1234.56]);
    expect(cells(parsed)).not.toContain("995,50");
    expect(cells(parsed)).not.toContain("2.230,06");
  });

  it("reads the German hint's three names on the free path", () => {
    const parsed = parse(
      [
        "Datum;Beschreibung;Betrag",
        "01.08.2026;Bäckerei Brötchen;-4,50",
        "02.08.2026;Gehalt August;1.234,56",
      ],
      "dmy",
    );
    expect(parsed.validCount).toBe(2);
    expect(parsed.rows.map((row) => row.amount)).toEqual([-4.5, 1234.56]);
  });

  it("never reads a Spanish Saldo as the amount", () => {
    const parsed = parse(
      [
        "Fecha,Concepto,Importe,Saldo",
        "01/08/2026,Cafetería,-4.50,995.50",
        "02/08/2026,Nómina,1234.56,2230.06",
      ],
      "dmy",
    );
    expect(parsed.validCount).toBe(2);
    expect(parsed.rows.map((row) => row.amount)).toEqual([-4.5, 1234.56]);
    expect(parsed.rows.map((row) => row.description)).toEqual([
      "Cafetería",
      "Nómina",
    ]);
    expect(cells(parsed)).not.toContain("995.50");
    expect(cells(parsed)).not.toContain("2230.06");
  });

  it("reads a Japanese header with a payee and a balance", () => {
    const parsed = parse([
      "日付,支払先,説明,金額,残高",
      "2026/08/01,カフェ,コーヒー,-450,9550",
      "2026/08/02,勤務先,給与,123456,133006",
    ]);
    expect(parsed.validCount).toBe(2);
    expect(parsed.rows.map((row) => row.payee)).toEqual(["カフェ", "勤務先"]);
    expect(parsed.rows.map((row) => row.amount)).toEqual([-450, 123456]);
  });

  it.each([
    ["de", "Datum,Zahlungsempfänger,Beschreibung,Betrag"],
    ["es", "Fecha,Beneficiario,Descripción,Importe"],
    ["es (Preview)", "Fecha,Beneficiario,Descripción,Monto"],
    ["fr", "Date,Bénéficiaire,Description,Montant"],
    ["ja", "日付,支払先,説明,金額"],
    ["zh", "日期,收款人,描述,金额"],
    ["ko", "날짜,수취인,설명,금액"],
    ["nl", "Datum,Begunstigde,Omschrijving,Bedrag"],
    ["nl (Preview)", "Datum,Begunstigde,Beschrijving,Bedrag"],
    ["pt", "Data,Beneficiário,Descrição,Valor"],
    ["ca", "Data,Beneficiari,Descripció,Import"],
    ["sk", "Dátum,Príjemca,Popis,Suma"],
    ["ru", "Дата,Получатель,Описание,Сумма"],
    ["uk", "Дата,Отримувач,Опис,Сума"],
    ["uk (Preview)", "Дата,Одержувач,Опис,Сума"],
    ["bg", "Дата,Получател,Описание,Сума"],
    ["fa", "تاریخ,دریافت‌کننده,شرح,مبلغ"],
    ["fa (Preview)", "تاریخ,دریافت‌کننده,توضیحات,مبلغ"],
    ["unaccented", "Fecha,Beneficiario,Descripcion,Importe"],
  ])("reads %s column names by name", (_, header) => {
    // The columns in another order than the headerless one, so a
    // positional reading would put the description in the amount.
    const [date, payee, description, amount] = header.split(",");
    const parsed = parse([
      [amount, description, payee, date].join(","),
      "-4.50,Coffee,Acme,2026-08-01",
    ]);
    expect(parsed.validCount).toBe(1);
    expect(parsed.rows[0]).toMatchObject({
      date: "2026-08-01",
      payee: "Acme",
      description: "Coffee",
      amount: -4.5,
    });
  });

  it("refuses a translated currency column next to a translated amount", () => {
    const parsed = parse(
      [
        "Buchungstag;Verwendungszweck;Betrag;Währung",
        "01.08.2026;Brötchen;-4,50;EUR",
      ],
      "dmy",
    );
    expect(parsed.validCount).toBe(0);
    expect(parsed.fileFailure).toEqual({
      kind: "posting-column",
      column: "Währung",
      role: "currency",
    });
  });

  it("refuses a header in words it does not know, naming them, instead of reading by position", () => {
    const parsed = parse([
      "Data,Opis,Kwota,Saldo",
      "2026-08-01,Kawa,-4.50,995.50",
      "2026-08-02,Pensja,1234.56,2230.06",
    ]);
    expect(parsed.validCount).toBe(0);
    expect(parsed.rows).toHaveLength(1);
    expect(cells(parsed)).not.toContain("995.50");
    // `Data` is Portuguese for date, but `Kwota` is no amount Smart Import knows.
    expect(parsed.fileFailure).toEqual({
      kind: "unknown-header",
      line: 1,
      columns: ["Data", "Opis", "Kwota", "Saldo"],
    });
  });

  it("names an unknown header's line under a preamble", () => {
    const parsed = parse([
      "Konto: Girokonto",
      "Tag;Text;Wert;Stand",
      "2026-08-01;Kaffee;-4,50;995,50",
    ]);
    expect(parsed.fileFailure).toEqual({
      kind: "unknown-header",
      line: 2,
      columns: ["Tag", "Text", "Wert", "Stand"],
    });
  });

  it("names an unknown header under a preamble that holds a date-like number", () => {
    // `20260801` reads as a compact date, so the preamble record used to
    // pass for the first data record and hide the header under it: the
    // file was read by position and the balance booked as the amount.
    const parsed = parse([
      "Kundennummer;20260801",
      "Tag;Text;Wert;Stand",
      "2026-08-01;Kaffee;-4,50;995,50",
    ]);
    expect(parsed.validCount).toBe(0);
    expect(parsed.fileFailure).toEqual({
      kind: "unknown-header",
      line: 2,
      columns: ["Tag", "Text", "Wert", "Stand"],
    });
  });

  it("names an unknown header under a preamble that holds the export date", () => {
    for (const above of [
      ["Erstellt am;01.09.2026"],
      ["Zeitraum;01.08.2026;31.08.2026", ""],
    ]) {
      const parsed = parse([
        ...above,
        "Tag;Text;Wert;Stand",
        "2026-08-01;Kaffee;-4,50;995,50",
      ]);
      expect(parsed.validCount).toBe(0);
      expect(parsed.fileFailure).toEqual({
        kind: "unknown-header",
        line: above.length + 1,
        columns: ["Tag", "Text", "Wert", "Stand"],
      });
    }
  });

  it("does not take a row of words among the transactions for a header", () => {
    const parsed = parse([
      "2026-08-01,Acme,Coffee,-4.50",
      "pending,Acme,Lunch,unknown",
      "2026-08-02,Acme,Tea,-3.00",
    ]);
    expect(parsed.fileFailure).toBeUndefined();
    expect(parsed.validCount).toBe(2);
    expect(parsed.errorCount).toBe(1);
  });

  it("does not take a mistyped first data row for a header", () => {
    const parsed = parse([
      "2026-13-01,Acme,Coffee,-4.50",
      "2026-08-02,Acme,Tea,-3.20",
    ]);
    expect(parsed.fileFailure).toBeUndefined();
    expect(parsed.validCount).toBe(1);
    expect(parsed.errorCount).toBe(1);
  });

  it("does not infer a balance column as the description", () => {
    const parsed = parse([
      "Datum,Empfänger,Betrag,Saldo",
      "2026-08-01,Acme,-4.50,995.50",
    ]);
    expect(parsed.validCount).toBe(0);
    expect(parsed.fileFailure).toEqual({ kind: "columns" });
  });
});

describe("every catalog's Preview column names read for free (w5/1561)", () => {
  // The upload hint tells the reader to name the columns as Preview does in
  // their language; a renamed column must still be one the parser reads.
  const catalogs = import.meta.glob<{
    default: Record<string, { message: string }>;
  }>("../../locales/*.ts", { eager: true });

  it.each(Object.entries(catalogs))("%s", (_, catalog) => {
    const name = (key: string) =>
      catalog.default[`importer.preview.${key}`].message;
    const header = [
      name("amount"),
      name("description_column"),
      name("payee"),
      name("date"),
    ].join(";");
    const parsed = parseCSVContent(
      [header, "-4,50;Coffee;Acme;2026-08-01"].join("\n"),
      "mdy",
    );
    expect(parsed.validCount).toBe(1);
    expect(parsed.rows[0]).toMatchObject({
      date: "2026-08-01",
      payee: "Acme",
      description: "Coffee",
      amount: -4.5,
    });
  });
});
