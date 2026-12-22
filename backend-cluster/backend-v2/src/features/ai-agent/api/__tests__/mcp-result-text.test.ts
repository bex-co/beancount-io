import { renderToolText } from "../mcp-result-text";
import { BQL_ROW_COUNT } from "../../tools/bql-result-metadata";
import { CUT_AT_RESULT_CEILING } from "../../utils/result-ceiling";
import { countedRows } from "@/shared/page-info";

function bqlResult(text: string, rowCount: unknown) {
  return Object.defineProperty({ ok: true, result: text }, BQL_ROW_COUNT, {
    value: rowCount,
  });
}

/**
 * w2/m28:t001. Before this, a BQL result reached the model as
 * `{"ok":true,"result":"   account   balance\n---"}` — the table's own
 * newlines escaped — and an empty result reached it as `""`.
 */
describe("renderToolText", () => {
  const table = [
    "   account         balance",
    "------------ -------------",
    "Assets:Cash     100.00 USD",
    "Assets:Bank     250.00 USD",
  ].join("\n");

  it("leads a BQL result with the row count and keeps the table readable", () => {
    const text = renderToolText("runBqlQuery", bqlResult(table, 2));
    expect(text.split("\n")[0]).toBe("2 rows");
    expect(text).toContain("Assets:Cash     100.00 USD");
    // The table is the table, not a JSON string of one.
    expect(text).not.toContain("\\n");
  });

  it("states an empty result's count without guessing its cause", () => {
    // LIMIT 0 or a HAVING that drops every group also returns zero rows from
    // postings that did match, so "no postings matched" overclaimed (w6/014).
    expect(renderToolText("runBqlQuery", bqlResult("", 0))).toBe("0 rows");
  });

  it("counts one row in the singular", () => {
    const single = [
      "   account         balance",
      "------------ -------------",
      "Assets:Cash     100.00 USD",
    ].join("\n");
    expect(
      renderToolText("runBqlQuery", bqlResult(single, 1)).split("\n")[0],
    ).toBe("1 row");
  });

  it.each([
    ["multiline cell", "qa_text\n-------\nqa\nline\n", 1],
    ["literal backslash", "qa_text\n--------\nqa\\nline\n", 1],
    ["one-character column", "q\n-\n1\n", 1],
    ["two-character column", "q \n--\n12\n", 1],
    ["blank cell", "q\n-\n \n", 1],
    ["count aggregation", "qa\n--\n34\n", 1],
    [
      "multiline directive cells",
      'entry\n-----\n2026-01-01 * "Fixture"\n  Assets:Cash  1 USD\n  Equity:Opening  -1 USD\n2026-01-02 open Assets:Cash\n',
      2,
    ],
  ] as const)("uses canonical rows for a %s", (_name, payload, rowCount) => {
    const result = bqlResult(payload, rowCount);
    expect(renderToolText("runBqlQuery", result)).toBe(
      `${rowCount} ${rowCount === 1 ? "row" : "rows"}\n${payload.replace(/\n$/, "")}`,
    );
    expect(result.result).toBe(payload);
  });

  it("keeps trailing all-blank row lines so the lines match the claimed count (w23-routine/194)", () => {
    // Three rows of blank payees: the header said 3 rows and `trimEnd()` left none.
    const blanks = "payee\n-----\n     \n     \n     \n";
    const text = renderToolText("runBqlQuery", bqlResult(blanks, 3));
    expect(text).toBe("3 rows\npayee\n-----\n     \n     \n     ");
    expect(text.split("\n").slice(3)).toHaveLength(3);
    // Interior blank rows were already kept; trailing ones now match.
    const mixed = "payee\n-----\n     \nACME \n     \n";
    expect(
      renderToolText("runBqlQuery", bqlResult(mixed, 3)).split("\n").slice(3),
    ).toEqual(["     ", "ACME ", "     "]);
    // A table of nothing but whitespace is still just the count.
    expect(renderToolText("runBqlQuery", bqlResult("  \n", 0))).toBe("0 rows");
  });

  it("keeps the full text result count beyond the structured tool's ceiling", () => {
    const payload =
      [
        "number",
        "------",
        ...Array.from({ length: 1001 }, (_, index) => String(index)),
      ].join("\n") + "\n";
    const result = bqlResult(payload, 1001);
    expect(renderToolText("runBqlQuery", result)).toBe(
      `1001 rows\n${payload.trimEnd()}`,
    );
    expect(result.result).toBe(payload);
  });

  it("keeps text without row metadata readable without guessing its count", () => {
    expect(
      renderToolText("runBqlQuery", {
        ok: true,
        result: "2026-01-01 open Assets:Cash",
      }),
    ).toBe("BQL result — row count unavailable\n2026-01-01 open Assets:Cash");
  });

  it.each([
    ["undefined", undefined],
    ["null", null],
    ["negative", -1],
    ["fractional", 1.5],
    ["NaN", Number.NaN],
    ["infinite", Number.POSITIVE_INFINITY],
    ["string", "2"],
    ["boolean", true],
  ])("does not guess rows when private metadata is %s", (_name, rowCount) => {
    expect(renderToolText("runBqlQuery", bqlResult(table, rowCount))).toBe(
      `BQL result — row count unavailable\n${table}`,
    );
  });

  it.each([undefined, null])(
    "does not announce zero rows for empty text with unknown metadata %s",
    (rowCount) => {
      expect(renderToolText("runBqlQuery", bqlResult("", rowCount))).toBe(
        "BQL result — row count unavailable",
      );
    },
  );

  it("does not use an ordinary public property as canonical private metadata", () => {
    expect(
      renderToolText("runBqlQuery", { ok: true, result: table, rowCount: 2 }),
    ).toBe(`BQL result — row count unavailable\n${table}`);
  });

  it("leads a write result with the summary the write already computed", () => {
    const text = renderToolText("addLedgerEntries", {
      ok: true,
      result: {
        summary: "Added 1 entry to main.bean. No new bean-check errors.",
        wrote: [{ path: "main.bean" }],
      },
    });
    expect(text.split("\n")[0]).toBe(
      "Added 1 entry to main.bean. No new bean-check errors.",
    );
  });

  it("reports the row count and truncation of a typed BQL result", () => {
    expect(
      renderToolText("runBqlQueryStructured", {
        ok: true,
        result: { resultType: "table", rowCount: 1000, truncated: true },
      }).split("\n")[0],
    ).toBe("1000 rows (truncated)");
  });

  /** The text block's last line, parsed: what a text-only client receives. */
  const carried = (text: string): unknown =>
    JSON.parse(text.split("\n").at(-1) ?? "");

  it("counts a long list and still carries every row, for a client that reads only text", () => {
    // A text-only client (claude.ai's connector) used to get "42 items" and
    // nothing else: no transactionId to import, discard or refresh with.
    const staged = Array.from({ length: 42 }, (_, i) => ({
      id: `pbtx_${i}`,
      transactionId: `txn_${i}`,
      date: "2026-11-08",
      name: `PAYEE ${i}`,
      amount: 12.34 + i,
    }));
    const envelope = { ok: true, result: staged };
    const text = renderToolText("listStagedBankTransactions", envelope);
    expect(text.split("\n")[0]).toBe("42 items");
    expect(carried(text)).toEqual(envelope);
    for (const row of staged) expect(text).toContain(row.transactionId);
  });

  it("carries an object payload that has no count to lead with", () => {
    const envelope = {
      ok: true,
      result: {
        connections: [{ id: "pitm_1", institutionName: "First Bank" }],
        accounts: [{ id: "pacc_1", itemId: "pitm_1", mask: "0001" }],
      },
    };
    const text = renderToolText("listBankConnections", envelope);
    expect(text.split("\n")[0]).toBe("listBankConnections: ok");
    expect(carried(text)).toEqual(envelope);
  });

  // w31-routine/638: a read with no count of its own names its cut itself.
  it("leads a cut read with the note it carries, and the rest with ok", () => {
    const payload = { accounts: ["Assets:Cash"], accountCount: 2 };
    const note = "2 open accounts (showing 1–1, cut at 100 KB)";
    const cut = Object.defineProperty({ ...payload }, CUT_AT_RESULT_CEILING, {
      value: note,
    });
    const text = renderToolText("getLedgerContext", { ok: true, result: cut });
    expect(text.split("\n")[0]).toBe(`getLedgerContext: ${note}`);
    expect(carried(text)).toEqual({ ok: true, result: payload });
    expect(
      renderToolText("getLedgerContext", { ok: true, result: payload }).split(
        "\n",
      )[0],
    ).toBe("getLedgerContext: ok");
  });

  it("counts the one collection a payload wraps", () => {
    const envelope = {
      ok: true,
      result: {
        files: Array.from({ length: 12 }, (_, i) => ({
          path: `a-reasonably-long-file-name-${i}.bean`,
        })),
      },
    };
    const text = renderToolText("listLedgerFiles", envelope);
    expect(text.split("\n")[0]).toBe("12 files");
    expect(carried(text)).toEqual(envelope);
  });

  it("carries a multiline string payload past its first line", () => {
    const envelope = { ok: true, result: "first line\nsecond line" };
    const text = renderToolText("someTextTool", envelope);
    expect(text.split("\n")[0]).toBe("first line");
    expect(carried(text)).toEqual(envelope);
  });

  it("says something rather than nothing for a payload it cannot summarize", () => {
    const text = renderToolText("deleteAccount", { ok: true, result: true });
    expect(text).toBe('deleteAccount: true\n{"ok":true,"result":true}');
  });

  it("carries what structuredContent carries beside the result, such as a page signal", () => {
    const result = { ok: true, result: [{ fullName: "alice/a" }] };
    const structured = { ...result, page: { returned: 1, hasMore: true } };
    const text = renderToolText("listLedgers", result, structured);
    expect(text.split("\n")[0]).toBe("1 item");
    expect(carried(text)).toEqual(structured);
  });

  // w31-routine/470: `checkLedger: ok` led a clean ledger and one with 1,000
  // errors alike.
  describe("checkLedger's error count", () => {
    const error = (lineno: number) => ({
      message: "Account Expenses:Food was never opened",
      source: { filename: "main.bean", lineno },
    });
    const lead = (
      errorCount: number,
      errors: unknown[],
      page?: Record<string, unknown>,
      cut = false,
    ) => {
      const check = {
        errorCount,
        errors,
        entriesCount: [],
        latestCommit: null,
      };
      if (cut) {
        Object.defineProperty(check, CUT_AT_RESULT_CEILING, { value: true });
      }
      const result = { ok: true, result: check };
      const text = renderToolText(
        "checkLedger",
        result,
        page ? { ...result, page } : result,
      );
      expect(carried(text)).toEqual(page ? { ...result, page } : result);
      return text.split("\n")[0];
    };

    it("says a clean ledger has none", () => {
      expect(lead(0, [], { offset: 0 })).toBe("No bean-check errors.");
    });

    it("names the first error of a whole list", () => {
      expect(lead(2, [error(4), error(9)])).toBe(
        "2 bean-check errors: Account Expenses:Food was never opened (main.bean:4)",
      );
      expect(lead(1, [{ message: "no source" }])).toBe(
        "1 bean-check error: no source",
      );
    });

    it("says which errors a page shows", () => {
      expect(lead(300, [error(40), error(44)], { offset: 100 })).toBe(
        "300 bean-check errors (showing 101–102): Account Expenses:Food was never opened (main.bean:40)",
      );
      expect(lead(300, [], { offset: 300 })).toBe(
        "300 bean-check errors (none at offset 300)",
      );
      // A page that fits names no next offset, as it did before the ceiling.
      expect(
        lead(300, [error(40)], { offset: 0, hasMore: true, nextOffset: 1 }),
      ).toBe(
        "300 bean-check errors (showing 1–1): Account Expenses:Food was never opened (main.bean:40)",
      );
    });

    // w31-routine/635: a page cut at 100 KB read like one cut at `limit`.
    it("says the ceiling cut the page and where the next starts", () => {
      expect(
        lead(
          1002,
          [error(12), error(16)],
          { offset: 430, hasMore: true, nextOffset: 432 },
          true,
        ),
      ).toBe(
        "1002 bean-check errors (showing 431–432, cut at 100 KB; next offset 432): Account Expenses:Food was never opened (main.bean:12)",
      );
    });
  });

  // w31-routine/628: `listLedgerEntries: ok` led 20 entries and a page cut at
  // 100 KB alike.
  describe("listLedgerEntries' entry count", () => {
    const lead = (
      total: number,
      returned: number,
      page?: Record<string, unknown>,
      cut = false,
    ) => {
      const journal = {
        total,
        data: Array.from({ length: returned }, (_, i) => ({ entry_hash: i })),
        is_empty: total === 0,
      };
      if (cut) {
        Object.defineProperty(journal, CUT_AT_RESULT_CEILING, { value: true });
      }
      const result = { ok: true, result: journal };
      const structured = page ? { ...result, page } : result;
      const text = renderToolText("listLedgerEntries", result, structured);
      expect(carried(text)).toEqual(structured);
      return text.split("\n")[0];
    };

    it("counts a whole result", () => {
      expect(lead(0, 0, { offset: 0, hasMore: false })).toBe("0 entries");
      expect(lead(1, 1)).toBe("1 entry");
      expect(lead(20, 20, { offset: 0, hasMore: false })).toBe("20 entries");
    });

    it("says which entries a page shows and where the next starts", () => {
      expect(
        lead(2053, 200, { offset: 200, hasMore: true, nextOffset: 400 }),
      ).toBe("2053 entries (showing 201–400; next offset 400)");
      expect(lead(2053, 53, { offset: 2000, hasMore: false })).toBe(
        "2053 entries (showing 2001–2053)",
      );
      expect(lead(2053, 0, { offset: 3000, hasMore: false })).toBe(
        "2053 entries (none at offset 3000)",
      );
    });

    it("says the ceiling cut the page", () => {
      expect(
        lead(1044, 150, { offset: 0, hasMore: true, nextOffset: 150 }, true),
      ).toBe("1044 entries (showing 1–150, cut at 100 KB; next offset 150)");
    });
  });

  // w31-routine/637: a directory listing cut at 100 KB led `277 items`, the
  // entries it kept, with nothing saying the folder held more.
  describe("listLedgerFiles' item count", () => {
    const lead = (
      total: number,
      returned: number,
      page: Record<string, unknown>,
      cut = false,
    ) => {
      const rows = Array.from({ length: returned }, (_, i) => ({ path: i }));
      if (cut)
        Object.defineProperty(rows, CUT_AT_RESULT_CEILING, { value: true });
      const result = { ok: true, result: countedRows(rows, total) };
      const structured = { ...result, page };
      const text = renderToolText("listLedgerFiles", result, structured);
      expect(carried(text)).toEqual(structured);
      return text.split("\n")[0];
    };

    it("counts a folder that fits as it did", () => {
      expect(lead(2, 2, { offset: 0, hasMore: false })).toBe("2 items");
      expect(lead(0, 0, { offset: 0, hasMore: false })).toBe("0 items");
    });

    it("says the ceiling cut the listing and where the next page starts", () => {
      expect(
        lead(400, 277, { offset: 0, hasMore: true, nextOffset: 277 }, true),
      ).toBe("400 items (showing 1–277, cut at 100 KB; next offset 277)");
      expect(lead(400, 123, { offset: 277, hasMore: false })).toBe(
        "400 items (showing 278–400)",
      );
      expect(lead(400, 0, { offset: 500, hasMore: false })).toBe(
        "400 items (none at offset 500)",
      );
    });
  });
});
