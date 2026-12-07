import { buildInstructions } from "../mcp-context";
import {
  CLASS_BUDGETS,
  OP_BUDGETS,
  MCP_TRANSPORT_OP_ID,
  MCP_HANDSHAKE_OP_ID,
} from "@/server/api/rate-limit";
import { PLAN_WORDING, STEERING_WORDING } from "./directory-wording";
import type { Identity } from "@/server/api/identity";

const base: Identity = {
  userId: "user-123",
  method: "oauth",
  scopes: new Set(["ledger.read", "ledger.write"]),
};

describe("buildInstructions", () => {
  it("states the pin for a pinned credential", () => {
    const text = buildInstructions({ ...base, ledgerScope: "alice/personal" });
    expect(text).toContain("alice/personal");
    expect(text).not.toMatch(/unpinned/i);
  });

  it("states the selection rule for an unpinned credential", () => {
    const text = buildInstructions(base);
    expect(text).toContain("ledger: owner/name");
    expect(text).toContain("listLedgers");
  });

  it("mentions validation, the URI grammar, and the BQL posting-row caveat", () => {
    for (const identity of [base, { ...base, ledgerScope: "alice/personal" }]) {
      const text = buildInstructions(identity);
      expect(text).toMatch(/checkLedger|validation/);
      expect(text).toContain("beancount://");
      expect(text).toMatch(/postings|LIMIT/);
    }
  });

  it("states that structured, text and entry-source writes refuse new bean-check errors unless allowInvalid", () => {
    // Every entry write refuses a write that would break the ledger (w0/m2,
    // w21/m1); a session that only read "results include newErrors" would
    // expect a committed write to repair afterwards.
    for (const identity of [base, { ...base, ledgerScope: "alice/personal" }]) {
      const text = buildInstructions(identity);
      expect(text).toMatch(
        /`addLedgerEntries`, `appendLedgerText` and the entry-source edits and deletes refuse writes that add bean-check errors unless `allowInvalid: true`/,
      );
    }
  });

  // 1,650 since w31-routine/339 stated whose date the relative `time` words and BQL
  // `today()` read: measured at 1,626 characters unpinned (+152; the text sat
  // 26 under 1,500). No read takes the caller's date or zone (w21/857), so
  // this line is the one place every session learns that `day` can be the
  // user's tomorrow, before a period it names comes back empty.
  it("stays under 1,650 characters; it is paid on every session", () => {
    expect(buildInstructions(base).length).toBeLessThan(1650);
    expect(
      buildInstructions({ ...base, ledgerScope: "alice/personal" }).length,
    ).toBeLessThan(1650);
  });

  it("says relative time words and BQL today() resolve on the server's UTC date (w31-routine/339)", () => {
    for (const identity of [base, { ...base, ledgerScope: "alice/personal" }]) {
      const text = buildInstructions(identity);
      expect(text).toContain(
        "Relative `time` words (day, month, year…) and BQL `today()` resolve on the server's UTC date, not the user's; explicit dates such as 2026-12-04 are fixed.",
      );
    }
  });

  it("describes per-operation user and credential budgets and separate metered transport", () => {
    for (const identity of [base, { ...base, ledgerScope: "alice/personal" }]) {
      const text = buildInstructions(identity);
      expect(text).toMatch(/per-operation defaults\/min/i);
      expect(text).toContain(`${CLASS_BUDGETS.read.max} read`);
      expect(text).toContain(`${CLASS_BUDGETS.write.max} write`);
      expect(text).toContain(`${CLASS_BUDGETS.admin.max} admin`);
      expect(text).toMatch(/overrides apply/i);
      expect(text).toMatch(/user and credential quotas both apply/i);
      expect(text).toMatch(/shared across protocols/i);
      expect(text).toContain(`${OP_BUDGETS[MCP_TRANSPORT_OP_ID].max} requests`);
      expect(text).toContain(
        `${OP_BUDGETS[MCP_HANDSHAKE_OP_ID].max} handshakes separately`,
      );
      expect(text).not.toMatch(/handshake is free/i);
      expect(text).toMatch(/RATE_LIMITED.*retryAfter/);
    }
  });

  it("describes the server and never directs the model or mentions plans", () => {
    // Both connector directories reject text that steers the model or
    // promotes upgrades (ADR 019, 2026-10-09 amendment).
    for (const identity of [base, { ...base, ledgerScope: "alice/personal" }]) {
      const text = buildInstructions(identity);
      expect(text).not.toMatch(STEERING_WORDING);
      expect(text).not.toMatch(PLAN_WORDING);
    }
  });
});
