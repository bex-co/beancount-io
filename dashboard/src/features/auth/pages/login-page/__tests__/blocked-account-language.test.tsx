import {
  ApolloClient,
  ApolloLink,
  InMemoryCache,
  Observable,
} from "@apollo/client";
import { ApolloProvider } from "@apollo/client/react";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { createLocalization } from "@/i18n/init";
import { LocalizationProvider } from "@/i18n/provider";
import LoginPage from "..";

/**
 * A blocked account reads why in the reader's own language (w5/1604). The
 * real catalogs render here; the server's English refusal never does.
 */
vi.unmock("react-i18next");
vi.unmock("@/common/hooks/use-translations");
vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => vi.fn(),
  useSearch: () => ({}),
  useLocation: () => ({ href: window.location.href }),
  Link: ({ to, children }: { to: string; children: ReactNode }) => (
    <a href={to}>{children}</a>
  ),
}));
vi.mock("@/common/lib/navigation/hard-navigate", () => ({
  hardNavigate: vi.fn(),
}));

function signInRefusedAsBlocked(selfHost: boolean) {
  return new ApolloClient({
    cache: new InMemoryCache(),
    link: new ApolloLink(
      (operation) =>
        new Observable((observer) => {
          observer.next(
            operation.operationName === "DeploymentInfo"
              ? {
                  data: {
                    deploymentInfo: {
                      __typename: "DeploymentInfoResponse",
                      selfHost,
                      signUpOpen: true,
                      oidcProviderName: null,
                    },
                  },
                }
              : {
                  errors: [
                    {
                      message:
                        "User is banned. If you need help, please contact the server.",
                      extensions: { code: "FORBIDDEN" },
                    },
                  ],
                },
          );
          observer.complete();
        }),
    ),
  });
}

describe("a blocked account in German", () => {
  it.each([
    [
      false,
      "Dieses Konto wurde gesperrt. Wenn Sie glauben, dass es sich um einen Fehler handelt, wenden Sie sich an den Beancount.io-Support. Support kontaktieren",
    ],
    [
      true,
      "Dieses Konto wurde gesperrt. Wenn Sie glauben, dass es sich um einen Fehler handelt, wenden Sie sich an die Person, die diesen Server betreibt.",
    ],
  ])(
    "says the account is blocked and who helps (self-hosted: %s)",
    async (selfHost, message) => {
      const localization = createLocalization();
      await localization.changeLanguage("de");
      const client = signInRefusedAsBlocked(selfHost);
      render(
        <LocalizationProvider localization={localization}>
          <ApolloProvider client={client}>
            <LoginPage />
          </ApolloProvider>
        </LocalizationProvider>,
      );
      const user = userEvent.setup();
      await waitFor(() =>
        expect(screen.getByRole("button", { name: "Anmelden" })).toBeEnabled(),
      );
      await user.type(
        screen.getByLabelText("E-Mail-Adresse"),
        "synthetic-owner@example.com",
      );
      const password = screen.getByLabelText("Passwort", { exact: true });
      await user.type(password, "synthetic-private-password");
      await user.keyboard("{Enter}");

      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent(message, { normalizeWhitespace: true });
      expect(alert).not.toHaveTextContent("banned");
      const support = within(alert).queryByRole("link");
      if (selfHost) expect(support).toBeNull();
      else expect(support).toHaveAttribute("href", "https://beancount.io/tg");
      expect(password).toHaveFocus();
      client.stop();
    },
  );
});
