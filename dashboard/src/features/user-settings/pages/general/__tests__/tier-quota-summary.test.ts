import { describe, expect, it } from "vitest";
import { formatLedgerSize } from "@/common/lib/format/format-ledger-size";
import { describeTierQuota, ledgerSizeLine } from "../tier-quota-summary";
import { MOCK_TIER_QUOTAS } from "./subscription-test-utils";

const t = (key: string, params?: Record<string, string | number>) =>
  params ? `${key}(${JSON.stringify(params)})` : key;
const formatCount = (value: number) => value.toLocaleString("en-US");
const formatSize = (bytes: number) => formatLedgerSize(bytes, "en");
const quota = (tier: string) => MOCK_TIER_QUOTAS.find((q) => q.tier === tier)!;

describe("describeTierQuota", () => {
  it("names every unlimited allowance instead of printing -1", () => {
    expect(
      describeTierQuota(quota("ENTERPRISE"), t, formatCount, formatSize),
    ).toBe(
      [
        "userSettings.unlimitedAiTokens",
        "userSettings.unlimitedLedgers",
        "userSettings.unlimitedDirectives",
        "userSettings.unlimitedLedgerSize",
        "userSettings.unlimitedCollaborators",
      ].join(" · "),
    );
  });

  it("counts a limited plan's allowances", () => {
    const premium = describeTierQuota(
      quota("PREMIUM"),
      t,
      formatCount,
      formatSize,
    );

    expect(premium).toContain(
      'userSettings.aiTokensPerMonth({"count":"500,000"})',
    );
    expect(premium).toContain(
      'userSettings.ledgerSizePerLedger({"size":"1 GB"})',
    );
  });
});

describe("ledgerSizeLine", () => {
  it.each([
    ["FREE", "100 MB"],
    ["PREMIUM", "1 GB"],
    ["GROWTH", "5 GB"],
    ["ORGANIZATION", "20 GB"],
  ])("states %s's limit as the plans do: %s per ledger", (tier, size) => {
    expect(ledgerSizeLine(quota(tier).maxRepoSizeKb, t, formatSize)).toBe(
      `userSettings.ledgerSizePerLedger({"size":"${size}"})`,
    );
  });

  it("reads -1 as unlimited", () => {
    expect(ledgerSizeLine(-1, t, formatSize)).toBe(
      "userSettings.unlimitedLedgerSize",
    );
  });
});
