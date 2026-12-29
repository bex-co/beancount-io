import { accountUsageVar, flushAccountUsage } from "./account-usage";
import { flushLedger, ledgerVar } from "./ledger";
import {
  flushMerchantRecurringOverrides,
  merchantRecurringOverridesVar,
} from "./merchant-recurring-overrides";

/**
 * Forget what this device keeps for one account outside its session and cache.
 * The values are empty as soon as this is called; it settles once they are
 * stored.
 */
export async function forgetAccountVars(): Promise<void> {
  ledgerVar(null);
  accountUsageVar({});
  merchantRecurringOverridesVar({});
  await Promise.all([
    flushLedger(),
    flushAccountUsage(),
    flushMerchantRecurringOverrides(),
  ]);
}
