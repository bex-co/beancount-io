/**
 * The write may have landed: the server was still writing it after every
 * retry. The caller shows `common.errors.entryMaybeSaved` and the journal is
 * refreshed, so the user can see whether it is there before saving again.
 */
export class EntryWriteMaybeSavedError extends Error {
  constructor() {
    super("The entry write was still in progress after every retry");
    this.name = "EntryWriteMaybeSavedError";
  }
}
