import type { BeancountError } from "@rustledger/wasm";
import { locateRepeatedOpenCloseErrors } from "../repeated-opens-closes";

/**
 * w31-routine/374: the engine flags a second `open` or `close` on the copy it loads
 * later; bean-check 3.2.3 on the copy with the higher line, whatever its file
 * (`entry_sortkey`). The engine's errors are scripted here (WASM-free); the
 * expected places are stock's on the same text.
 */
const engineError = (
  message: string,
  file: string,
  line: number,
  code = "E1002",
): BeancountError => ({
  message,
  code,
  phase: "validate",
  hint: null,
  file,
  line,
  column: 1,
  end_line: null,
  end_column: null,
  severity: "error",
});
const OPEN = "Account Assets:Dup is already open (opened on 2026-01-01)";
const CLOSED = "Account Assets:Dup already closed";
const placed = (errors: BeancountError[]) =>
  errors.map((error) => `${error.file}:${error.line} ${error.message}`);

/** The note's layout: the included file's copy sits on a lower line. */
const FILES = {
  "main.bean": [
    'option "operating_currency" "USD"',
    'include "dup.bean"',
    "",
    "2020-01-01 open Assets:Old",
    "",
    "2026-01-01 open Assets:Dup",
    "2026-02-01 close Assets:Old",
    "",
  ].join("\n"),
  "dup.bean": [
    "; included",
    "2026-01-01 open Assets:Dup",
    "2026-02-01 close Assets:Old",
    "",
  ].join("\n"),
};

describe("locateRepeatedOpenCloseErrors", () => {
  it("moves a second open and close to the copy with the higher line", () => {
    const errors = [
      engineError(OPEN, "dup.bean", 2),
      engineError("Account Assets:Old already closed", "dup.bean", 3, "E1003"),
    ];
    expect(
      placed(locateRepeatedOpenCloseErrors(errors, FILES, "main.bean")),
    ).toEqual([
      `main.bean:6 ${OPEN}`,
      "main.bean:7 Account Assets:Old already closed",
    ]);
  });

  it("points to the first open while keeping the existing error locations", () => {
    const files = {
      "main.bean": 'include "dup.bean"\n2026-01-01 open Assets:Dup\n',
      "dup.bean": "; one\n; two\n2026-01-01 open Assets:Dup\n",
    };
    const errors = [
      engineError(OPEN, "dup.bean", 3),
      engineError("Account Assets:Other was never opened", "main.bean", 2),
    ];
    expect(locateRepeatedOpenCloseErrors(errors, files, "main.bean")).toEqual([
      {
        ...errors[0],
        hint: 'Delete the duplicate open for Assets:Dup. The first is on line 2 of "main.bean".',
      },
      errors[1],
    ]);
  });

  it("keeps the first of three copies by line, whatever its file", () => {
    const files = {
      "main.bean": [
        'include "a.bean"',
        'include "b.bean"',
        "; padding",
        "; padding",
        "2026-01-01 close Assets:Dup",
      ].join("\n"),
      "a.bean": "; a\n; a\n2026-01-01 close Assets:Dup\n",
      "b.bean": "2026-01-01 close Assets:Dup\n",
    };
    // The engine kept main.bean's, the first it loads.
    const errors = [
      engineError(CLOSED, "a.bean", 3, "E1003"),
      engineError(CLOSED, "b.bean", 1, "E1003"),
    ];
    expect(
      placed(locateRepeatedOpenCloseErrors(errors, files, "main.bean")).sort(),
    ).toEqual([`a.bean:3 ${CLOSED}`, `main.bean:5 ${CLOSED}`]);
  });

  it("breaks a tie on one line by stock's load order, breadth first", () => {
    // main loads a and b, a loads c: stock reads main, a, b, c, so of the
    // copies on line 2 of b and c, c's is the later.
    const files = {
      "main.bean": 'include "a.bean"\ninclude "b.bean"\n',
      "a.bean": 'include "c.bean"\n',
      "b.bean": "; b\n2026-01-01 open Assets:Dup\n",
      "c.bean": "; c\n2026-01-01 open Assets:Dup\n",
    };
    expect(
      placed(
        locateRepeatedOpenCloseErrors(
          [engineError(OPEN, "b.bean", 2)],
          files,
          "main.bean",
        ),
      ),
    ).toEqual([`c.bean:2 ${OPEN}`]);
  });

  it("leaves copies on two days, where the later day is the one flagged", () => {
    const files = {
      "main.bean": 'include "dup.bean"\n\n\n2026-01-01 open Assets:Dup\n',
      "dup.bean": "2026-03-01 open Assets:Dup\n",
    };
    const errors = [engineError(OPEN, "dup.bean", 1)];
    expect(locateRepeatedOpenCloseErrors(errors, files, "main.bean")).toEqual([
      {
        ...errors[0],
        hint: 'Delete the duplicate open for Assets:Dup. The first is on line 4 of "main.bean".',
      },
    ]);
  });

  it("leaves errors it cannot pair with the written copies", () => {
    // Two errors for two copies: the engine read a copy the source does not
    // write, so which one stock keeps is not known here.
    const errors = [
      engineError(OPEN, "dup.bean", 2),
      engineError(OPEN, "main.bean", 6),
    ];
    expect(locateRepeatedOpenCloseErrors(errors, FILES, "main.bean")).toEqual(
      errors,
    );
  });
});
