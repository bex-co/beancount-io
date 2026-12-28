import * as SecureStore from "expo-secure-store";
import AsyncStorage from "@react-native-async-storage/async-storage";
import type { PersistentStorage } from "./persistent-var";

// Bearer credentials must live in the OS keychain/keystore — AsyncStorage is
// plaintext on disk. Reads fall back to the legacy AsyncStorage entry once,
// migrating it into secure storage. The plaintext copy is deleted as soon as
// secure storage is known to hold a value, and never before: until then it may
// be the only copy of the session.

/** What the session var writes for "signed out". */
const SIGNED_OUT = "null";

/**
 * Keep the entry on this device: iOS leaves it out of what a backup restores to
 * another one. Android ignores the option. It applies when an entry is created,
 * so one from an earlier version keeps its old class until the next sign-out.
 */
const writeSecureValue = (key: string, value: string): Promise<void> =>
  SecureStore.setItemAsync(key, value, {
    keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  });

/**
 * Best effort: a failed removal is retried by the next read or write.
 * Returns whether the legacy entry is gone.
 */
async function removeLegacyValue(key: string): Promise<boolean> {
  try {
    await AsyncStorage.removeItem(key);
    return true;
  } catch (error) {
    console.warn(`Failed to remove legacy ${key} from AsyncStorage:`, error);
    return false;
  }
}

/**
 * Sign-out: overwrite the entry, then delete it so the next sign-in creates a
 * new one. The overwrite comes first because iOS does not report a failed
 * delete; whatever stays behind then reads as signed out. While a legacy entry
 * remains, the overwritten one has to stay too, or the next launch would
 * migrate the legacy session back.
 */
async function clearSecureValue(key: string): Promise<void> {
  let overwriteError: unknown;
  const overwritten = await writeSecureValue(key, SIGNED_OUT).then(
    () => true,
    (error: unknown) => {
      overwriteError = error;
      return false;
    },
  );
  if (!(await removeLegacyValue(key))) {
    if (!overwritten) throw overwriteError;
    return;
  }
  try {
    await SecureStore.deleteItemAsync(key);
  } catch (error) {
    if (!overwritten) throw error;
    console.warn(`Failed to delete ${key} from secure storage:`, error);
  }
}

// One write at a time: clearing takes several steps, and a sign-in that starts
// meanwhile must not have its new entry deleted by the last of them.
let lastWrite: Promise<void> = Promise.resolve();

export const secureSessionStorage: PersistentStorage = {
  async getItem(key: string): Promise<string | null> {
    const secureValue = await SecureStore.getItemAsync(key);
    if (secureValue !== null) {
      await removeLegacyValue(key);
      return secureValue;
    }
    const legacyValue = await AsyncStorage.getItem(key);
    if (legacyValue !== null) {
      await writeSecureValue(key, legacyValue);
      await removeLegacyValue(key);
    }
    return legacyValue;
  },
  setItem(key: string, value: string): Promise<void> {
    const write = lastWrite.then(async () => {
      if (value === SIGNED_OUT) return clearSecureValue(key);
      await writeSecureValue(key, value);
      await removeLegacyValue(key);
    });
    lastWrite = write.catch(() => undefined);
    return write;
  },
};
