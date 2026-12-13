// utils/globalFnFactory.ts

// Generic type for callback functions - more type-safe than 'Function'
type CallbackFunction = (...args: never[]) => unknown;

const globalFnStore = new Map<string, CallbackFunction>();

function createGlobalFn<T extends CallbackFunction>(
  key: string,
  initialFn?: T,
) {
  if (initialFn) {
    globalFnStore.set(key, initialFn);
  }

  return {
    setFn: (fn: T) => {
      globalFnStore.set(key, fn);
    },
    getFn: (): T | undefined => {
      return globalFnStore.get(key) as T | undefined;
    },
    deleteFn: () => {
      globalFnStore.delete(key);
    },
    hasFn: () => {
      return globalFnStore.has(key);
    },
  };
}

export const getGlobalFn = <T extends CallbackFunction>(key: string) => {
  return globalFnStore.get(key) as T | undefined;
};

/**
 * The account picker's one callback slot.
 *
 * Was five keys — `SelectedAssets`, `SelectedExpenses`, `SelectedPostingAccount`,
 * `SelectedFilterAccount`, `SelectedBudgetAccount` — one per caller type, on the
 * theory that separate names prevent one screen's stale callback firing for
 * another's pick. They don't: two screens that share a key are equally
 * mountable at once, which is why `SelectedAssets` needed a comment explaining
 * that add-transaction and quick-add both use it. What actually prevents a
 * stale fire is the picker capturing this into a ref on mount and releasing it
 * on unmount, plus registering immediately before the push — which
 * `pushAccountPicker` is now the only way to do.
 */
export const SelectedAccount =
  createGlobalFn<(value: string) => void>("SelectedAccount");

/**
 * The account picker's create-flow return slot: who receives an account opened
 * via the picker's "Create" row. Registered only by `pushOpenAccount`, so the
 * registration and the push cannot be mismatched — the same argument as
 * `SelectedAccount` above.
 */
export const AccountCreated =
  createGlobalFn<(account: string) => void>("AccountCreated");

/**
 * Deliver a newly opened account to whatever registered for it, then drop the
 * registration — one-shot. A plain Accounts-tab open has nothing registered,
 * making this a no-op, so the open-account screen needs no origin flag.
 */
export const runAccountCreatedCallback = (
  account: string,
  /**
   * The callback taken when the create started. The screen discards the
   * registration when it unmounts, so a Back during "Saving…" left nothing to
   * find here, and the picker's posting stayed unfilled (w21/581).
   */
  captured: ((account: string) => void) | undefined = AccountCreated.getFn(),
): void => {
  if (!captured) {
    return;
  }
  AccountCreated.deleteFn();
  captured(account);
};

export const SelectedCurrency =
  createGlobalFn<(value: string) => void>("SelectedCurrency");

export const SelectedPayee =
  createGlobalFn<(value: string) => void>("SelectedPayee");

export const SelectedNarration =
  createGlobalFn<(value: string) => void>("SelectedNarration");
