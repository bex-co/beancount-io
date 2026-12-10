import type { ReactNode } from "react";
import { renderHook } from "@testing-library/react";
import { useQuery } from "@apollo/client/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { RecordedPlacesProvider } from "../recorded-places";
import { useRecordedPlaces } from "../recorded-places-context";
import { recordedPlacesOf } from "@/common/lib/beancount/recorded-places";

vi.mock("@apollo/client/react", () => ({ useQuery: vi.fn() }));

/** The places a statement page under `conversion` gives its contents. */
function placesUnder(conversion: string | undefined) {
  return renderHook(() => useRecordedPlaces(), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <RecordedPlacesProvider ledgerId="qa/books" conversion={conversion}>
        {children}
      </RecordedPlacesProvider>
    ),
  }).result.current;
}

/**
 * A conversion that names a unit is shown at no fewer places than the ledger
 * records that unit with (w5/1579): one read per ledger, made only for such a
 * conversion.
 */
describe("the places a ledger records each unit with (w5/1579)", () => {
  beforeEach(() => {
    vi.mocked(useQuery).mockReturnValue({
      data: {
        queryShell: {
          table: {
            rows: [
              ["QAETHX", 18],
              ["USD", 2],
              ["BTC", "8"],
            ],
          },
        },
      },
    } as never);
  });

  it("reads them for a conversion to a unit without ISO minor units", () => {
    expect(placesUnder("QAETHX")).toEqual(
      new Map([
        ["QAETHX", 18],
        ["USD", 2],
        ["BTC", 8],
      ]),
    );
    expect(vi.mocked(useQuery).mock.calls.at(-1)?.[1]).toMatchObject({
      variables: { ledgerId: "qa/books" },
      skip: false,
    });
  });

  it.each(["at_cost", "at_value", "units", "USD", undefined])(
    "makes no read under %s",
    (conversion) => {
      expect(placesUnder(conversion)).toEqual(new Map());
      expect(vi.mocked(useQuery).mock.calls.at(-1)?.[1]).toMatchObject({
        skip: true,
      });
    },
  );

  it("leaves out a row it cannot read", () => {
    expect(
      recordedPlacesOf([
        ["QAETHX", 18],
        ["", 4],
        ["ETH", null],
        ["VTI", 0],
        [null, 3],
      ]),
    ).toEqual(new Map([["QAETHX", 18]]));
    expect(recordedPlacesOf(undefined)).toEqual(new Map());
  });
});
