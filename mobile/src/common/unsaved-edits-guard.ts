/**
 * A screen holding unsaved edits that something other than its own Back could
 * throw away. An app link to another ledger switches `ledgerVar` before it
 * navigates, which remounts the file editor clean, so its `beforeRemove`
 * guard never saw the draft it discarded (w21/090). And Expo Router's own
 * navigation to an incoming link reaches the screen's navigator as new nested
 * params, which skip `beforeRemove` altogether, so any ledger link dropped a
 * dirty form unasked (w23-routine/446). A dirty screen registers a check here;
 * the link asks it first.
 *
 * Free of `@/` value imports so the jest-lite runner can require it.
 */
type UnsavedEditsCheck = () => Promise<boolean>;

// Every dirty screen in the stack, the newest last: a form pushed over another
// (Open Account over New Transaction) left the screen below with nothing
// registered once the top one went, and a link then switched ledgers under its
// draft without asking (w21/923).
const active: UnsavedEditsCheck[] = [];

/**
 * Register `check`, which asks the user and resolves true to discard the
 * edits and go on, false to stay. Returns the unregister function, which
 * removes this check and no other.
 */
export function registerUnsavedEditsGuard(
  check: UnsavedEditsCheck,
): () => void {
  active.push(check);
  return () => {
    const at = active.lastIndexOf(check);
    if (at >= 0) active.splice(at, 1);
  };
}

/**
 * Whether it is fine to throw away every screen's unsaved edits: each is asked,
 * the newest first, and one that says stay stops the rest.
 */
export async function confirmDiscardUnsavedEdits(): Promise<boolean> {
  for (const check of [...active].reverse()) {
    if (!(await check())) return false;
  }
  return true;
}

/** Whether any screen has registered unsaved edits. */
export function hasUnsavedEdits(): boolean {
  return active.length > 0;
}

let discarding = 0;

/**
 * Run a navigation the user has already agreed to through
 * `confirmDiscardUnsavedEdits`. While it runs, the screens' own Back guards
 * let it remove them instead of asking a second time.
 */
export async function navigateDiscardingUnsavedEdits(
  navigate: () => Promise<void>,
): Promise<void> {
  discarding += 1;
  try {
    await navigate();
  } finally {
    discarding -= 1;
  }
}

/** Whether a navigation from `navigateDiscardingUnsavedEdits` is running. */
export function discardingUnsavedEdits(): boolean {
  return discarding > 0;
}
