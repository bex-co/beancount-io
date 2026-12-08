import {
  ApolloClient,
  ApolloLink,
  InMemoryCache,
  Observable,
} from "@apollo/client";
import { ApolloProvider } from "@apollo/client/react";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createInstance } from "i18next";
import { I18nextProvider } from "react-i18next";
import { toast } from "sonner";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { GetCurrentUserQuery } from "@/graphql/definitions";
import { de, en } from "@/i18n/locales";
import { UserProfileSection } from "../user-profile-section";

vi.unmock("@/common/hooks/use-translations");
vi.unmock("react-i18next");
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const PROFILE = {
  __typename: "UserProfileResponse",
  id: "user-1",
  email: "owner@example.test",
  username: "owner",
  firstName: null,
  lastName: null,
  locale: "en",
  emailReportStatus: null,
} as const;

/** A client whose profile writes all land, echoing what was sent. */
function profileClient() {
  return new ApolloClient({
    cache: new InMemoryCache(),
    link: new ApolloLink(
      (operation) =>
        new Observable((observer) => {
          const name = operation.operationName;
          const written = { ...PROFILE, ...operation.variables };
          observer.next({
            data:
              name === "UpdateProfile"
                ? { updateProfile: written }
                : name === "UpdateUsername"
                  ? { updateUsername: written }
                  : name === "ListLedgers"
                    ? { listLedgers: [] }
                    : { userProfile: null },
          });
          observer.complete();
        }),
    ),
  });
}

/**
 * A saved name is reported as a name, in the reader's language, and never as
 * the dashboard's ledger edit (w5/1274).
 */
describe.each([
  ["en", en],
  ["de", de],
] as const)("UserProfileSection save toasts in %s", (language, catalog) => {
  let i18n = createInstance();

  beforeEach(async () => {
    vi.clearAllMocks();
    i18n = createInstance();
    await i18n.init({
      lng: language,
      fallbackLng: "en",
      resources: { en: { translation: en }, de: { translation: de } },
      interpolation: { escapeValue: false, prefix: "{", suffix: "}" },
    });
  });

  async function saveFrom(row: 0 | 1, label: string, typed: string) {
    const user = userEvent.setup();
    render(
      <I18nextProvider i18n={i18n}>
        <ApolloProvider client={profileClient()}>
          <UserProfileSection
            userData={{ userProfile: PROFILE } as GetCurrentUserQuery}
          />
        </ApolloProvider>
      </I18nextProvider>,
    );
    await user.click(
      screen.getAllByRole("button", { name: catalog["common.edit"] })[row],
    );
    const dialog = await screen.findByRole("dialog");
    const input = within(dialog).getByLabelText(label);
    await user.clear(input);
    await user.type(input, typed);
    await user.click(
      within(dialog).getByRole("button", { name: catalog["common.save"] }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  }

  it("names the name, not a ledger, once a Change Name save lands", async () => {
    await saveFrom(0, catalog["userSettings.firstName"], "qa-20261128-name");

    expect(toast.success).toHaveBeenCalledTimes(1);
    expect(toast.success).toHaveBeenCalledWith(
      catalog["userSettings.nameUpdatedSuccess"],
    );
    expect(toast.success).not.toHaveBeenCalledWith(
      catalog["page.dashboard.ledgerUpdatedSuccess"],
    );
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("keeps the username's own message once a Change Username save lands", async () => {
    await saveFrom(1, catalog["auth.username"], "grace");

    expect(toast.success).toHaveBeenCalledTimes(1);
    expect(toast.success).toHaveBeenCalledWith(
      catalog["userSettings.usernameUpdatedSuccess"],
    );
    expect(toast.error).not.toHaveBeenCalled();
  });
});
