/**
 * A page with a draft asks before a reload throws it away. It must not ask
 * whoever has signed in since, who would see the draft behind the question and
 * could keep it there (w31-routine/720). The real guard and browser history run
 * here.
 */
import { ApolloClient, ApolloLink, InMemoryCache } from "@apollo/client";
import { ApolloProvider } from "@apollo/client/react";
import { act, screen } from "@testing-library/react";
import { expect, it, onTestFinished, vi } from "vitest";
import { leavePage } from "@/common/apollo/signed-in-user";
import { PageDraftGuard } from "@/common/components/page-draft-guard";
import { reloadPage } from "@/common/lib/navigation/hard-navigate";
import { createLocalization } from "@/i18n/init";
import { LocalizationProvider } from "@/i18n/provider";
import {
  reloadIsWarned,
  renderAfterJournal,
} from "@/test/render-after-journal";
import { RootProvider } from "../root-provider";

vi.mock("@/common/lib/navigation/hard-navigate", () => ({
  reloadPage: vi.fn(),
}));

it("empties the page before it loads anew, so that a draft does not ask", async () => {
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  onTestFinished(() => void vi.unstubAllGlobals());
  const client = new ApolloClient({
    cache: new InMemoryCache(),
    link: ApolloLink.empty(),
  });
  await renderAfterJournal(
    {
      path: "/draft",
      component: () => (
        <RootProvider>
          <PageDraftGuard dirty />
          <textarea defaultValue="half typed" />
        </RootProvider>
      ),
    },
    "/draft",
    (children) => (
      <LocalizationProvider localization={createLocalization()}>
        <ApolloProvider client={client}>{children}</ApolloProvider>
      </LocalizationProvider>
    ),
  );
  expect(screen.getByRole("textbox")).toBeVisible();
  expect(reloadIsWarned()).toBe(true);

  const atReload = vi.fn();
  vi.mocked(reloadPage).mockImplementation(() =>
    atReload(reloadIsWarned(), document.querySelector("textarea")),
  );
  act(() => leavePage(client));
  await vi.waitFor(() => expect(atReload).toHaveBeenCalled());
  expect(atReload).toHaveBeenCalledExactlyOnceWith(false, null);
  client.stop();
});
