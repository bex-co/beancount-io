import type { ReactNode } from "react";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { RegisterForm } from "@/features/auth/components/register-form";
import { DangerZoneSection } from "@/features/ledger-data/settings/danger-zone-section";
import { RemoveCollaboratorDialog } from "@/features/ledger-data/settings/collaborators-section/remove-collaborator-dialog";
import type { GetLedgerQuery } from "@/graphql/definitions";
import type { SupportedLanguage } from "@/i18n/config";
import { createLocalization } from "@/i18n/init";
import { LocalizationProvider } from "@/i18n/provider";

vi.unmock("react-i18next");
vi.unmock("@/common/hooks/use-translations");
vi.unmock("@/i18n");

const { deleteLedger } = vi.hoisted(() => ({ deleteLedger: vi.fn() }));

vi.mock("@apollo/client/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@apollo/client/react")>()),
  useApolloClient: () => ({ query: vi.fn() }),
  useMutation: () => [deleteLedger, { loading: false }],
}));

vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  useHydrated: () => true,
  useNavigate: () => vi.fn(),
}));

async function renderIn(language: SupportedLanguage, children: ReactNode) {
  const localization = createLocalization();
  await localization.changeLanguage(language);
  render(
    <LocalizationProvider localization={localization}>
      {children}
    </LocalizationProvider>,
  );
  return localization.i18n;
}

const name = 'Q&A "本店"';

describe("localized consent and confirmation copy", () => {
  it.each([
    [
      "ja",
      "「アカウントを作成」をクリックすると、beancount.io の利用規約およびプライバシーポリシーに同意したことになります。",
    ],
    [
      "de",
      "Durch Klicken auf „Konto erstellen“ stimme ich den Nutzungsbedingungen und der Datenschutzrichtlinie von beancount.io zu.",
    ],
  ] as const)(
    "writes the complete %s sign-up consent",
    async (language, expected) => {
      const t = await renderIn(
        language,
        <RegisterForm
          onSubmit={vi.fn()}
          isLoading={false}
          serverError=""
          showSignInLink={false}
        />,
      );
      const terms = screen.getByRole("link", { name: t.t("auth.termsOfUse") });
      const privacy = screen.getByRole("link", {
        name: t.t("auth.privacyPolicy"),
      });
      const consent = terms.closest("p");
      const button = screen.getByRole("button", {
        name: t.t("auth.createAccount"),
      });

      expect(consent?.textContent).toBe(expected);
      expect(consent).toHaveTextContent(button.textContent!);
      expect(consent).toContainElement(privacy);
      expect(terms).toHaveAttribute(
        "href",
        `https://beancount.io/${language}/terms-of-service`,
      );
      expect(privacy).toHaveAttribute(
        "href",
        `https://beancount.io/${language}/privacy-policy`,
      );
    },
  );

  it("places the ledger name in the Japanese warning and input label", async () => {
    const ledger = { name } as NonNullable<GetLedgerQuery["getLedger"]>;
    const t = await renderIn(
      "ja",
      <DangerZoneSection ledger={ledger} ledgerId="fixture/books" />,
    );
    const user = userEvent.setup();
    await user.click(
      screen.getByRole("button", { name: t.t("page.dashboard.deleteLedger") }),
    );
    const dialog = within(screen.getByRole("dialog"));
    const warning = dialog.getByRole("alert");

    expect(warning).toHaveTextContent(
      `「${name}」とそのすべてのデータが完全に削除されます。`,
    );
    expect(warning.querySelector("strong > bdi")).toHaveTextContent(name);
    const confirmation = dialog.getByRole("textbox", {
      name: `確認するには「${name}」と入力してください`,
    });
    expect(confirmation).toHaveAttribute("placeholder", name);
    expect(
      dialog.getByRole("button", { name: t.t("page.dashboard.deleteLedger") }),
    ).toBeDisabled();
    expect(deleteLedger).not.toHaveBeenCalled();
  });

  it("places the collaborator's name in the Japanese removal question", async () => {
    const confirm = vi.fn();
    await renderIn(
      "ja",
      <RemoveCollaboratorDialog
        name={name}
        onConfirm={confirm}
        onClose={vi.fn()}
        onRestoreFocus={vi.fn()}
      />,
    );
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveAccessibleDescription(
      `この台帳から「${name}」を削除しますか？この操作は元に戻せません。`,
    );
    expect(dialog.querySelector("strong > bdi")).toHaveTextContent(name);
    expect(confirm).not.toHaveBeenCalled();
  });
});
