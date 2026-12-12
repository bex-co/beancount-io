import fs from "fs";
import path from "path";
import { selectCanWrite, selectUnknownAccess } from "../ledger-access";

/**
 * w21/151: a refetch that failed offline kept its data but set `error`, and
 * any error read as "no write permission", so returning to the app offline
 * turned a dirty editor read-only.
 */
const writable = {
  getLedger: { id: "alice/books", permissions: { push: true, admin: false } },
};
const read = (error: unknown) =>
  selectCanWrite({
    guest: false,
    ledgerId: "alice/books",
    data: writable,
    error,
  });
const graphQL = (code: string) => ({
  graphQLErrors: [{ extensions: { code } }],
});

describe("selectCanWrite", () => {
  it("keeps cached write access through a failed refetch", () => {
    expect(read(undefined)).toBe(true);
    expect(read(new Error("Network request failed"))).toBe(true);
    expect(read(graphQL("INTERNAL_SERVER_ERROR"))).toBe(true);
  });

  it("reads as read-only once access is answered gone", () => {
    expect(read(graphQL("FORBIDDEN"))).toBe(false);
    expect(read(graphQL("NOT_FOUND"))).toBe(false);
    expect(read(graphQL("UNAUTHENTICATED"))).toBe(false);
  });

  it("still refuses guests, other ledgers and read-only grants", () => {
    expect(
      selectCanWrite({
        guest: true,
        ledgerId: "alice/books",
        data: writable,
        error: undefined,
      }),
    ).toBe(false);
    expect(
      selectCanWrite({
        guest: false,
        ledgerId: "bob/other",
        data: writable,
        error: undefined,
      }),
    ).toBe(false);
    expect(
      selectCanWrite({
        guest: false,
        ledgerId: "alice/books",
        data: {
          getLedger: {
            id: "alice/books",
            permissions: { push: false, admin: false },
          },
        },
        error: undefined,
      }),
    ).toBe(false);
    expect(
      selectCanWrite({
        guest: false,
        ledgerId: "alice/books",
        data: undefined,
        error: undefined,
      }),
    ).toBe(false);
  });

  it("is what useLedgerAccess answers with", () => {
    const hook = fs.readFileSync(
      path.join(__dirname, "..", "hooks", "use-ledger-access.ts"),
      "utf8",
    );
    expect(
      hook.includes(
        "canWrite: selectCanWrite({ guest: !!guest, ledgerId, data, error }),",
      ),
    ).toBe(true);
  });
});

/**
 * w23-routine/363: a permission read that got no answer is not a refusal, so
 * the file editor must not call the ledger read-only.
 */
describe("selectUnknownAccess", () => {
  const unknown = (read: {
    data?: typeof writable;
    error?: unknown;
    loading?: boolean;
    guest?: boolean;
    ledgerId?: string;
  }) =>
    selectUnknownAccess({
      guest: read.guest ?? false,
      ledgerId: read.ledgerId ?? "alice/books",
      data: read.data,
      error: read.error,
      loading: read.loading ?? false,
    });

  it("is loading while the first read is on its way", () => {
    expect(unknown({ loading: true })).toBe("loading");
    expect(
      unknown({ data: writable, ledgerId: "bob/other", loading: true }),
    ).toBe("loading");
  });

  it("failed when the read got no answer about access", () => {
    expect(unknown({ error: new Error("Network request failed") })).toBe(
      "failed",
    );
    expect(unknown({ error: graphQL("INTERNAL_SERVER_ERROR") })).toBe("failed");
    expect(
      unknown({ error: new Error("Network request failed"), loading: true }),
    ).toBe("failed");
  });

  it("is known once permissions are read, access is refused, or for a guest", () => {
    expect(unknown({ data: writable })).toBe(null);
    expect(
      unknown({ data: writable, error: new Error("Network request failed") }),
    ).toBe(null);
    expect(unknown({ error: graphQL("FORBIDDEN") })).toBe(null);
    expect(unknown({ error: graphQL("NOT_FOUND") })).toBe(null);
    expect(unknown({ error: graphQL("UNAUTHENTICATED") })).toBe(null);
    expect(
      unknown({ guest: true, error: new Error("Network request failed") }),
    ).toBe(null);
  });

  it("is what useLedgerAccess answers with", () => {
    const hook = fs
      .readFileSync(
        path.join(__dirname, "..", "hooks", "use-ledger-access.ts"),
        "utf8",
      )
      .replace(/\s+/g, " ");
    expect(
      hook.includes(
        "unknownAccess: selectUnknownAccess({ guest: !!guest, ledgerId, data, error, loading, }),",
      ),
    ).toBe(true);
  });
});
