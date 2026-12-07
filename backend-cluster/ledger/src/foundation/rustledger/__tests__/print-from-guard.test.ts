import { printFromError } from "../print-from-guard";

function refusal(message: string) {
  return {
    columns: [],
    rows: [],
    errors: [
      {
        phase: "query",
        severity: "error",
        message: expect.stringContaining(message),
      },
    ],
  };
}

describe("PRINT FROM predicates", () => {
  it.each([
    "PRINT FROM payee ~ 'BLUE'",
    "print\nfrom\t(year = 2026 AND month = 8);",
    "PRINT FROM date >= 2026-08-01",
    "PRINT FROM OPEN ON 2026-01-01 month = 8",
    "PRINT FROM OPEN ON 2026-1-1 CLOSE ON 2027-1-1 month = 8",
    "PRINT FROM CLOSE 2027-01-01 TRUE",
    "PRINT FROM 'CLOSE ON 2027-01-01'",
  ])("refuses %p and returns no directives", (query) => {
    expect(printFromError(query)).toMatchObject(
      refusal("SELECT … FROM entries WHERE …"),
    );
  });

  // w31-routine/322: the engine ignored the window and printed the whole ledger.
  it.each([
    ["PRINT FROM OPEN ON 2026-01-01", "PRINT FROM OPEN ON:"],
    ["PRINT FROM CLOSE ON 2027-01-01", "PRINT FROM CLOSE ON:"],
    ["print from close on 2027-1-1;", "PRINT FROM CLOSE ON:"],
    ["PRINT FROM CLOSE 2027-1-1", "PRINT FROM CLOSE:"],
    ["PRINT FROM CLOSE", "PRINT FROM CLOSE:"],
    [
      "PRINT FROM OPEN ON 2026-01-01 CLOSE ON 2027-01-01",
      "PRINT FROM OPEN ON … CLOSE ON:",
    ],
    [
      "PRINT FROM OPEN ON 2026-01-01 CLOSE ON 2027-01-01 CLEAR;",
      "PRINT FROM OPEN ON … CLOSE ON:",
    ],
  ])("refuses the window of %p, naming it", (query, clause) => {
    const refused = printFromError(query);
    expect(refused).toMatchObject(refusal(clause));
    expect(refused?.errors[0]?.hint).toMatch(
      /^Use plain PRINT for the complete ledger in Beancount syntax, or SELECT … FROM entries WHERE date …/,
    );
  });

  it.each([
    "PRINT",
    "PRINT;",
    "PRINT FROM CLEAR",
    "SELECT payee FROM entries WHERE narration = 'PRINT FROM year = 2026'",
    "BALANCES FROM year = 2026",
  ])("leaves %p to its existing execution path", (query) => {
    expect(printFromError(query)).toBeUndefined();
  });
});
