import type { PlaidItem } from "../data/plaid-item-model/types";
import { decryptToken } from "./encryption";
import { BankLinkUnreadableError } from "./plaid-error";

/**
 * A bank's Plaid access token, decrypted.
 * @throws BankLinkUnreadableError when the stored token cannot be read
 */
export function readBankToken(item: Pick<PlaidItem, "accessToken">): string {
  try {
    return decryptToken(item.accessToken);
  } catch (error) {
    throw new BankLinkUnreadableError(error);
  }
}
