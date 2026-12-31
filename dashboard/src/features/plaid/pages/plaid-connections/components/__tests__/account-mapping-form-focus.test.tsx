import {
  ApolloClient,
  ApolloLink,
  InMemoryCache,
  Observable,
} from "@apollo/client";
import { ApolloProvider } from "@apollo/client/react";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { GraphQLError } from "graphql";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AccountMappingForm } from "../account-mapping-form";

/**
 * w31-routine/701, with the real fields and hooks on a stand-in server. The
 * button that opens or closes an editor goes away with it, and nothing took the
 * focus: each account started again from the top of the page.
 */

vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

const account = (accountName: string, ledgerAccount: string | null) => ({
  __typename: "PlaidAccountType",
  id: `pacc_${accountName}`,
  accountName,
  accountType: "depository",
  mask: null,
  ledgerAccount,
  currency: "USD",
  enabled: true,
});

/** Requests under way that wait for `settle`. */
let waiting: { name: string; answer: (refused?: "refused") => void }[];
/** The requests that wait; the others are answered at once. */
let held: string[];
let client: ApolloClient;
let user: ReturnType<typeof userEvent.setup>;

const settle = async (name: string, refused?: "refused") => {
  await waitFor(() =>
    expect(waiting.map((request) => request.name)).toContain(name),
  );
  const [request] = waiting.splice(
    waiting.findIndex((request) => request.name === name),
    1,
  );
  await act(async () => request.answer(refused));
};

beforeEach(() => {
  waiting = [];
  held = [];
  user = userEvent.setup();
  const answers: Record<string, object> = {
    GetPlaidAccounts: {
      getPlaidAccounts: [
        account("Checking", "Assets:Checking"),
        account("Savings", "Assets:Savings"),
        account("Travel", null),
      ],
    },
    SuggestPlaidAccountMapping: {
      suggestPlaidAccountMapping: [
        {
          __typename: "PlaidAccountMappingSuggestionType",
          accountId: "pacc_Travel",
          suggestedAccount: "Assets:Trip",
          confidence: 0.9,
          reasoning: null,
        },
      ],
    },
    // One that the suggestion's text finds, and is not the suggestion.
    GetLedgerAccounts: {
      getLedgerAccounts: ["Assets:Checking", "Assets:Trips"],
    },
    GetLedgerOperatingCurrencies: {
      getLedger: {
        __typename: "Ledger",
        id: "owner/ledger",
        options: { __typename: "LedgerOptions", operatingCurrency: ["USD"] },
      },
    },
    UpdatePlaidAccountMapping: { updatePlaidAccountMapping: true },
  };
  client = new ApolloClient({
    cache: new InMemoryCache(),
    link: new ApolloLink(
      ({ operationName }) =>
        new Observable((observer) => {
          const answer = (refused?: "refused") => {
            observer.next(
              refused
                ? { data: null, errors: [new GraphQLError("no")] }
                : { data: answers[operationName!] },
            );
            observer.complete();
          };
          if (held.includes(operationName!))
            waiting.push({ name: operationName!, answer });
          else answer();
        }),
    ),
  });
});
afterEach(() => {
  client.stop();
  vi.unstubAllGlobals();
});

const openForm = async () => {
  render(
    <ApolloProvider client={client}>
      <AccountMappingForm itemId="pitem_1" ledgerId="owner/ledger" />
      <button>Elsewhere</button>
    </ApolloProvider>,
  );
  await screen.findByText(/^AI suggests/);
};

const row = (accountName: string) =>
  within(screen.getByText(accountName).closest<HTMLElement>(".py-4")!);
const editButton = (accountName: string) =>
  row(accountName).getByRole("button", { name: /^(Edit|Set Mapping)$/ });
const editor = (accountName: string) =>
  screen.getByRole("group", { name: accountName });
const fields = (accountName: string) =>
  row(accountName).getAllByRole("combobox");
const firstField = (accountName: string) => fields(accountName)[0];
/** Presses a button the way a keyboard does. */
const press = async (button: HTMLElement) => {
  button.focus();
  await user.keyboard("{Enter}");
};
const pressIn = (accountName: string, name: string) =>
  press(row(accountName).getByRole("button", { name }));
const edit = (accountName: string) => press(editButton(accountName));
const retype = async (accountName: string, value: string) => {
  await user.clear(firstField(accountName));
  await user.type(firstField(accountName), `${value}{Escape}`);
};
/** Starts to save another account for Checking; the answer waits. */
const saveChecking = async () => {
  held = ["UpdatePlaidAccountMapping"];
  await edit("Checking");
  await retype("Checking", "Assets:Joint");
  await pressIn("Checking", "Save");
};
const settleSave = (refused?: "refused") =>
  settle("UpdatePlaidAccountMapping", refused);

describe("Edit", () => {
  it("moves focus to the editor's first field, without opening its list", async () => {
    await openForm();
    await edit("Checking");
    expect(firstField("Checking")).toHaveFocus();
    expect(screen.queryByRole("listbox")).toBeNull();
    // What a screen reader says about where the reader is now.
    expect(editor("Checking")).toContainElement(firstField("Checking"));
    expect(firstField("Checking")).toHaveAccessibleName("Beancount Account");
  });

  it("leaves a suggestion as it is when Tab goes on from it", async () => {
    await openForm();
    await edit("Travel");
    expect(firstField("Travel")).toHaveFocus();
    await user.tab();
    expect(fields("Travel")[1]).toHaveFocus();
    expect(fields("Travel")[1]).toHaveAccessibleName("Currency");
    expect(firstField("Travel")).toHaveValue("Assets:Trip");
  });

  it("waits in the editor for a field that is not there yet", async () => {
    held = ["GetLedgerAccounts"];
    await openForm();
    await edit("Checking");
    expect(editor("Checking")).toHaveFocus();
    await settle("GetLedgerAccounts");
    expect(firstField("Checking")).toHaveFocus();
  });

  it("leaves focus alone when the reader went on before the field came", async () => {
    held = ["GetLedgerAccounts"];
    await openForm();
    await edit("Checking");
    screen.getByRole("button", { name: "Elsewhere" }).focus();
    await settle("GetLedgerAccounts");
    expect(firstField("Checking")).toBeVisible();
    expect(screen.getByRole("button", { name: "Elsewhere" })).toHaveFocus();
  });

  it("moves focus on after the draft of another account was discarded", async () => {
    await openForm();
    await edit("Checking");
    await retype("Checking", "Assets:Half-Typed");
    await edit("Savings");
    await press(await screen.findByRole("button", { name: "Discard" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(firstField("Savings")).toHaveFocus();
  });

  it("raises no keyboard on a touch screen", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query === "(pointer: coarse)",
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    await openForm();
    await edit("Checking");
    expect(editor("Checking")).toHaveFocus();
  });
});

describe("focus returns to the account's Edit button", () => {
  beforeEach(openForm);

  it("after Cancel", async () => {
    await edit("Savings");
    await pressIn("Savings", "Cancel");
    expect(editButton("Savings")).toHaveFocus();
    expect(editButton("Savings")).toHaveAccessibleDescription("Savings");
  });

  it("after a Save that had nothing to send", async () => {
    await edit("Savings");
    await pressIn("Savings", "Save");
    expect(editButton("Savings")).toHaveFocus();
  });

  it("after a save, and waits in the editor meanwhile", async () => {
    await saveChecking();
    expect(editor("Checking")).toHaveFocus();
    await settleSave();
    expect(editButton("Checking")).toHaveFocus();
  });

  it("when Accept all closes the editor it is in", async () => {
    held = ["UpdatePlaidAccountMapping"];
    await press(screen.getByRole("button", { name: /^Accept all/i }));
    await edit("Travel");
    expect(firstField("Travel")).toHaveFocus();
    await settleSave();
    expect(editButton("Travel")).toHaveFocus();
  });
});

describe("a save that finishes", () => {
  beforeEach(openForm);

  it("returns focus to Save when it was refused", async () => {
    await saveChecking();
    await settleSave("refused");
    expect(row("Checking").getByRole("button", { name: "Save" })).toHaveFocus();
  });

  it.each([[undefined], ["refused" as const]])(
    "leaves focus in the editor of another account (%s)",
    async (refused) => {
      await saveChecking();
      await edit("Savings");
      // Its fields are locked until the save has finished.
      expect(editor("Savings")).toHaveFocus();
      await settleSave(refused);
      expect(firstField("Savings")).toHaveFocus();
    },
  );

  it("leaves focus where the reader has moved it", async () => {
    await saveChecking();
    screen.getByRole("button", { name: "Elsewhere" }).focus();
    await settleSave();
    expect(editButton("Checking")).toBeVisible();
    expect(screen.getByRole("button", { name: "Elsewhere" })).toHaveFocus();
  });
});

/** w31-routine/715: the button goes away with the last suggestion. */
describe("Accept all", () => {
  const button = () => screen.getByRole("button", { name: /^Accept/ });
  const form = () => screen.getByRole("group", { name: "Accounts" });
  beforeEach(async () => {
    await openForm();
    // The list read after the save would still offer the suggestion here.
    held = ["UpdatePlaidAccountMapping", "GetPlaidAccounts"];
    await press(button());
  });

  it("leads to the form's heading, and waits in the form meanwhile", async () => {
    expect(form()).toHaveFocus();
    await settleSave();
    expect(screen.queryByRole("button", { name: /^Accept/ })).toBeNull();
    expect(screen.getByRole("heading", { name: "Accounts" })).toHaveFocus();
    await user.tab();
    expect(editButton("Checking")).toHaveFocus();
  });

  it("gets focus back when it was refused", async () => {
    await settleSave("refused");
    expect(button()).toHaveFocus();
  });

  it.each([[undefined], ["refused" as const]])(
    "leaves focus where the reader has moved it (%s)",
    async (refused) => {
      screen.getByRole("button", { name: "Elsewhere" }).focus();
      await settleSave(refused);
      expect(screen.getByRole("button", { name: "Elsewhere" })).toHaveFocus();
    },
  );
});
