import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, expect, it, vi } from "vitest";
import {
  PreviewDeleteLedgerDocument,
  type GetLedgerQuery,
} from "@/graphql/definitions";
import { DangerZoneSection } from "../danger-zone-section";

/** w31-routine/775: a ledger's banks end with it, and may stop on other ledgers. */
const { client, deleteLedger } = vi.hoisted(() => ({
  client: { mutate: vi.fn(), query: vi.fn() },
  deleteLedger: vi.fn(),
}));
vi.mock("@apollo/client/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@apollo/client/react")>()),
  useApolloClient: () => client,
  useMutation: () => [deleteLedger, { loading: false }],
}));
vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  useHydrated: () => true,
  useNavigate: () => vi.fn(),
}));

beforeAll(() => {
  client.mutate.mockResolvedValue({
    data: {
      deleteLedger: {
        preview: {
          banksElsewhere: [
            { institutionName: "Citi", alsoConnectedTo: ["alice/side"] },
          ],
        },
      },
    },
  });
});

it("the question before a ledger is deleted says where else its banks may stop", async () => {
  const ledger = { name: "books" } as NonNullable<GetLedgerQuery["getLedger"]>;
  render(<DangerZoneSection ledger={ledger} ledgerId="alice/books" />);
  expect(client.mutate).not.toHaveBeenCalled();

  await userEvent.click(screen.getByRole("button", { name: "Delete Ledger" }));

  await waitFor(() =>
    expect(screen.getByRole("dialog")).toHaveAccessibleDescription(
      /all associated data\. Citi is also connected to \u2068alice\/side\u2069\. It may stop there too/,
    ),
  );
  expect(client.mutate).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      mutation: PreviewDeleteLedgerDocument,
      variables: { ledgerId: "alice/books" },
    }),
  );
  expect(deleteLedger).not.toHaveBeenCalled();
});
