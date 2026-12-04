/**
 * Compose rollups + detection + overrides into the Merchants directory sections:
 * a pinned Recurring block and the general list (with a recurring badge flag).
 *
 * Free of `@/` value imports so the jest-lite runner can require it.
 */

import {
  comparePayeeNames,
  filterMerchants,
  sortMerchants,
  type MerchantAggregate,
  type MerchantSort,
} from "./aggregate-payees";
import type { RecurrenceVerdict } from "./detect-recurrence";
import {
  endedBeforeSeriesWindow,
  resolveRecurringVerdict,
  type RecurringOverride,
  type ResolvedCadence,
  type ResolvedRecurring,
} from "./resolve-recurring";
import { merchantKey } from "../../../common/merchant-key";

type MerchantSectionKey = "recurring" | "all";

export interface MerchantListItem {
  merchant: MerchantAggregate;
  resolved: ResolvedRecurring;
  /** True when this row sits in the pinned Recurring section. */
  inRecurringSection: boolean;
}

export interface MerchantSection {
  key: MerchantSectionKey;
  /** Translation key for the section header; null = no header chrome. */
  titleKey: "merchantsRecurringSection" | "merchantsAllSection" | null;
  data: MerchantListItem[];
}

export type OverrideLookup = (payee: string) => RecurringOverride | null;

/**
 * Build directory sections. Search filters both; sort applies only inside the
 * general section — the Recurring pin keeps detection/override order
 * (next-expected ascending, overdue first, lapsed series last).
 */
export function buildMerchantSections(
  merchants: readonly MerchantAggregate[],
  detections: ReadonlyMap<string, RecurrenceVerdict | null>,
  /** Payees whose series had enough dates to analyse (`hasEnoughHistory`). */
  enoughHistory: ReadonlySet<string>,
  overrideForPayee: OverrideLookup,
  searchQuery: string,
  sort: MerchantSort,
  today?: string,
): MerchantSection[] {
  const filtered = filterMerchants([...merchants], searchQuery);

  const items: MerchantListItem[] = filtered.map((merchant) => {
    const key = merchantKey(merchant.payee);
    const detection = detections.get(key) ?? null;
    const resolved = resolveRecurringVerdict(
      detection,
      overrideForPayee(merchant.payee),
      enoughHistory.has(key),
      today !== undefined && endedBeforeSeriesWindow(merchant.lastDate, today),
    );
    return {
      merchant,
      resolved,
      inRecurringSection: resolved.isRecurring,
    };
  });

  const recurring = items
    .filter((item) => item.inRecurringSection)
    .map((item) => ({ ...item, inRecurringSection: true }));
  recurring.sort(compareRecurring);

  const itemsByPayee = new Map(
    items.map((item) => [item.merchant.payee, item] as const),
  );

  const general = sortMerchants(
    items.map((item) => item.merchant),
    sort,
  ).map((merchant) => {
    const item = itemsByPayee.get(merchant.payee)!;
    return { ...item, inRecurringSection: false };
  });

  const sections: MerchantSection[] = [];
  if (recurring.length > 0) {
    sections.push({
      key: "recurring",
      titleKey: "merchantsRecurringSection",
      data: recurring,
    });
  }
  if (general.length > 0) {
    sections.push({
      key: "all",
      // Untitled on its own; under a Recurring section it needs a heading, or
      // every merchant reads as recurring (w21/020).
      titleKey: recurring.length > 0 ? "merchantsAllSection" : null,
      data: general,
    });
  }
  return sections;
}

function compareRecurring(a: MerchantListItem, b: MerchantListItem): number {
  // A stopped series sorts below every live one, whatever its stale date.
  const aLapsed = a.resolved.detection?.isLapsed ? 1 : 0;
  const bLapsed = b.resolved.detection?.isLapsed ? 1 : 0;
  if (aLapsed !== bLapsed) {
    return aLapsed - bLapsed;
  }
  const aOver = a.resolved.detection?.isOverdue ? 0 : 1;
  const bOver = b.resolved.detection?.isOverdue ? 0 : 1;
  if (aOver !== bOver) {
    return aOver - bOver;
  }
  const aNext = a.resolved.detection?.nextExpected ?? "9999-99-99";
  const bNext = b.resolved.detection?.nextExpected ?? "9999-99-99";
  const byNext = aNext.localeCompare(bNext);
  if (byNext !== 0) {
    return byNext;
  }
  return comparePayeeNames(a.merchant.payee, b.merchant.payee);
}

/** Cadence label translation key for a resolved cadence. */
export function cadenceLabelKey(
  cadence: ResolvedCadence | null,
): string | null {
  if (!cadence) {
    return null;
  }
  switch (cadence) {
    case "weekly":
      return "merchantsCadenceWeekly";
    case "biweekly":
      return "merchantsCadenceBiweekly";
    case "semimonthly":
      return "merchantsCadenceSemimonthly";
    case "monthly":
      return "merchantsCadenceMonthly";
    case "bimonthly":
      return "merchantsCadenceBimonthly";
    case "quarterly":
      return "merchantsCadenceQuarterly";
    case "semiannual":
      return "merchantsCadenceSemiannual";
    case "yearly":
      return "merchantsCadenceYearly";
    case "irregular":
      return "merchantsCadenceIrregular";
    case "unknown":
      return "merchantsCadenceUnknown";
    case "inactive":
      return "merchantsCadenceInactive";
    default:
      return null;
  }
}
