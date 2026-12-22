import { refusalWithin, writeResultWithin } from "../mcp-result-ceiling";
import { renderErrorText } from "../mcp-errors";
import { renderToolText } from "../mcp-result-text";

/**
 * w31-routine/633: the cuts the MCP boundary makes to a write result and to
 * its refusal, on shapes the parity suites do not reach (several files,
 * renameAccount's changed lines, a long verdict). The parity suites prove the
 * same through the real adapters.
 */
const verdict = {
  errorsBefore: 0,
  errorsAfter: 0,
  newErrors: [] as unknown[],
  valid: true,
};
const write = (
  result: Record<string, unknown>,
): { ok: boolean; result: Record<string, unknown> } => ({
  ok: true,
  result: {
    summary: "Would add 3 entries. No new bean-check errors.",
    ...result,
    wrote: [],
    entryHashes: [],
    validation: verdict,
  },
});
/** The text block as the MCP boundary sends it, in bytes. */
const sent = (envelope: unknown) =>
  Buffer.byteLength(renderToolText("anyWrite", envelope));
const line = (i: number, width = 60) =>
  `${String(i).padStart(5, "0")} ${"x".repeat(width)}\n`;
const lines = (count: number, width?: number) =>
  Array.from({ length: count }, (_, i) => line(i, width)).join("");

describe("writeResultWithin", () => {
  it("returns a result that fits, and a payload that is not a write, as it is", () => {
    const small = write({ preview: [{ path: "a.bean", text: lines(100) }] });
    expect(writeResultWithin(small)).toBe(small);
    const read = { ok: true, result: { rows: [lines(5_000)] } };
    expect(writeResultWithin(read)).toBe(read);
  });

  it("keeps earlier files whole and later ones to a marker", () => {
    const files = [
      { path: "a.bean", text: lines(100) },
      { path: "b.bean", text: lines(3_000) },
      { path: "c.bean", text: lines(40) },
    ];
    const envelope = write({ preview: files });
    const fitted = writeResultWithin(envelope);
    expect(sent(fitted)).toBeLessThanOrEqual(100_000);
    const { preview, summary, validation } = fitted.result as {
      preview: { path: string; text: string }[];
      summary: string;
      validation: unknown;
    };
    expect(validation).toEqual(verdict);
    expect(preview.map(({ path }) => path)).toEqual([
      "a.bean",
      "b.bean",
      "c.bean",
    ]);
    expect(preview[0]).toEqual(files[0]);
    const [, shown] =
      /@@ cut at 100 KB: (\d+) of 3000 lines shown @@$/.exec(preview[1].text) ??
      [];
    expect(Number(shown)).toBeGreaterThan(1000);
    expect(preview[1].text).toBe(
      `${lines(Number(shown))}@@ cut at 100 KB: ${shown} of 3000 lines shown @@`,
    );
    expect(preview[2].text).toBe("@@ cut at 100 KB: 0 of 40 lines shown @@");
    expect(summary).toBe(
      `Would add 3 entries. No new bean-check errors. Result cut at 100 KB: preview shows ${100 + Number(shown)} of 3140 lines.`,
    );
    // The input is left as it was.
    expect(envelope.result.preview).toBe(files);
  });

  it("cuts renameAccount's changed lines after its errors", () => {
    const changes = Array.from({ length: 2_000 }, (_, i) => ({
      line: i + 1,
      before: `  Liabilities:US:Chase:Slate  -${i}.00 USD ${"x".repeat(20)}`,
      after: `  Liabilities:US:Chase:Freedom  -${i}.00 USD ${"x".repeat(20)}`,
    }));
    const fitted = writeResultWithin(
      write({
        summary: "Would rename Liabilities:US:Chase:Slate.",
        files: [
          { path: "a.bean", changes: changes.slice(0, 300) },
          { path: "b.bean", changes: changes.slice(300) },
        ],
        documents: [],
      }),
    );
    expect(sent(fitted)).toBeLessThanOrEqual(100_000);
    const { files, summary } = fitted.result as {
      files: { path: string; changes: unknown[] }[];
      summary: string;
    };
    expect(files[0].changes).toEqual(changes.slice(0, 300));
    const shown = files[1].changes.length;
    expect(shown).toBeGreaterThan(0);
    expect(files[1].changes).toEqual(changes.slice(300, 300 + shown));
    expect(summary).toBe(
      `Would rename Liabilities:US:Chase:Slate. Result cut at 100 KB: files list ${300 + shown} of 2000 changed lines.`,
    );
  });

  it("leads with the note however long the verdict before it", () => {
    const detail = "Balance failed for 'Assets:Bank': ".padEnd(300, "x");
    const fitted = writeResultWithin({
      ok: true,
      result: {
        summary: `Would add 1 entry. 1 new bean-check error: ${detail}\nsecond line`,
        diff: [{ path: "a.bean", diff: lines(3_000) }],
        wrote: [],
        entryHashes: [],
        validation: { ...verdict, newErrors: [{ message: detail }] },
      },
    });
    const [lead] = renderToolText("updateLedgerFiles", fitted).split("\n");
    expect(lead).toMatch(
      /^Would add 1 entry\. 1 new bean-check error: Balance failed .{100,}\.\.\. Result cut at 100 KB: diff shows \d+ of 3000 lines\.$/,
    );
  });

  it("leaves a result over the ceiling on its whole fields alone", () => {
    const envelope = write({
      operations: Array.from({ length: 2_000 }, (_, i) => ({
        operation: "update",
        path: `${"d/".repeat(30)}${i}.bean`,
      })),
    });
    expect(sent(envelope)).toBeGreaterThan(100_000);
    expect(writeResultWithin(envelope)).toBe(envelope);
  });
});

describe("refusalWithin", () => {
  const errors = (count: number) =>
    Array.from(
      { length: count },
      (_, i) =>
        `Invalid reference to unknown account 'Expenses:Uncategorized:${"Imported:".repeat(4)}${i}' (main.bean:${i + 1})`,
    );
  const refusal = (count: number) => ({
    code: "VALIDATION_FAILED",
    message: `Validation failed for files: this file change would introduce ${count} new bean-check errors: ${errors(count).join("; ")}`,
    hint: "The change is valid Beancount but would break the ledger — the message names each new error.",
    newLedgerErrors: errors(count).join("; "),
  });
  const bytes = (envelope: ReturnType<typeof refusal>) =>
    Buffer.byteLength(renderErrorText(envelope)) +
    1 +
    Buffer.byteLength(JSON.stringify({ ok: false, error: envelope }));

  it("returns a refusal that fits, or one with no error list, as it is", () => {
    const small = refusal(10);
    expect(refusalWithin(small)).toBe(small);
    const other = {
      code: "BAD_USER_INPUT",
      message: "x".repeat(200_000),
      hint: "Fix it.",
    };
    expect(refusalWithin(other)).toBe(other);
  });

  it("names the leading errors and says how many of how many", () => {
    const whole = refusal(2_000);
    const bounded = refusalWithin(whole);
    expect(bytes(bounded as typeof whole)).toBeLessThanOrEqual(100_000);
    const named = bounded.newLedgerErrors?.split("; ") ?? [];
    expect(named).toEqual(errors(2_000).slice(0, named.length));
    expect(bounded.hint).toBe(
      `${whole.hint} Result cut at 100 KB: newLedgerErrors names the first ${named.length} of 2000 new errors.`,
    );
    expect(bounded.message).toMatch(
      /^Validation failed for files: this file change would introduce 2000 new bean-check errors: Invalid reference .*; …$/,
    );
    expect(Buffer.byteLength(bounded.message)).toBeLessThanOrEqual(1_000);
  });
});
