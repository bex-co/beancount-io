import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type * as Monaco from "monaco-editor";
import { FileErrorsStrip } from "../file-errors-strip";
import { beancountErrorsToMarkers } from "../text-editor-utils";

// The ledger's error and fix for w5/1380's line 95, and one error the ledger
// sends no hint with.
const TYPO = {
  filename: "main.bean",
  lineno: 95,
  message:
    'Unknown plugin "beancount.plugins.auto_acounts": Beancount.io can\'t run this plugin',
  hint: 'Did you mean "beancount.plugins.auto_accounts"?',
};
const NO_HINT = {
  filename: "main.bean",
  lineno: 3,
  message: "Included file not found: ./prices.bean",
  hint: null,
};

const monaco = {
  MarkerSeverity: { Error: 8 },
} as unknown as typeof Monaco;

describe("the file editor shows the ledger's fix with an error (w5/1380)", () => {
  it("puts the hint on the marker's second line, for the hover and View Problem", () => {
    const [typo, plain] = beancountErrorsToMarkers([TYPO, NO_HINT], monaco);

    expect(typo!.message).toBe(`${TYPO.message}\n${TYPO.hint}`);
    expect(typo!.startLineNumber).toBe(95);
    // An error without a hint is marked as before.
    expect(plain!.message).toBe(NO_HINT.message);
  });

  it("shows the hint under its error in the strip above the editor", () => {
    render(<FileErrorsStrip errors={[TYPO, NO_HINT]} onGoToLine={vi.fn()} />);

    expect(screen.getByText(TYPO.hint)).toBeVisible();
    expect(
      screen.getByRole("button", { name: /^Line 95 Unknown plugin/ }),
    ).toHaveAccessibleName(`Line 95 ${TYPO.message} ${TYPO.hint}`);
    expect(
      screen.getByRole("button", { name: /^Line 3 / }),
    ).toHaveAccessibleName(`Line 3 ${NO_HINT.message}`);
  });
});
