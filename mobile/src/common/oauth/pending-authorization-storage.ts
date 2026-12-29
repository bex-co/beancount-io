import * as SecureStore from "expo-secure-store";
import { bindGuestAuthorization } from "../guest/guest-state";
import {
  deserializePendingAuthorization,
  type PendingOAuthAuthorization,
} from "./authorization-result";

const PENDING_AUTHORIZATION_KEY = "oauth-pending-authorization";

export async function savePendingAuthorization(
  pending: PendingOAuthAuthorization,
): Promise<void> {
  bindGuestAuthorization(pending.serverUrl, pending.state);
  await SecureStore.setItemAsync(
    PENDING_AUTHORIZATION_KEY,
    JSON.stringify(pending),
    // As the session is stored: a backup does not move it to another device.
    { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY },
  );
}

export async function loadPendingAuthorization(): Promise<PendingOAuthAuthorization | null> {
  const value = await SecureStore.getItemAsync(PENDING_AUTHORIZATION_KEY);
  return value === null ? null : deserializePendingAuthorization(value);
}

export async function clearPendingAuthorization(): Promise<void> {
  await SecureStore.deleteItemAsync(PENDING_AUTHORIZATION_KEY);
}
