/**
 * An earlier save of this entry got no answer, and the ledger may hold it, so
 * that nothing was saved now. `time` is the days of that earlier save, as the
 * Journal's Time filter takes them.
 */
export class EarlierSaveError extends Error {
  readonly time: string;

  constructor(time: string) {
    super("An earlier save of this entry may be in the ledger");
    this.name = "EarlierSaveError";
    this.time = time;
  }
}
