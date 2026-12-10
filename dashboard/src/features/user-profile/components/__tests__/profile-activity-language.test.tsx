import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { createLocalization } from "@/i18n/init";
import { LocalizationProvider } from "@/i18n/provider";
import type { UserActivityFeedItem } from "@/graphql/definitions";
import { ProfileActivity } from "../profile-activity";

vi.unmock("@/common/hooks/use-translations");
vi.unmock("react-i18next");
vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  Link: ({ children }: { children: React.ReactNode }) => (
    <a href="#ledger">{children}</a>
  ),
}));

function activity(
  id: string,
  type: string,
  content: string,
  repoName: string | null,
): UserActivityFeedItem {
  return {
    __typename: "UserActivityFeedItem",
    id,
    type,
    content,
    createdAt: "2026-11-26T12:00:00Z",
    repoFullName: repoName && `open_ledger/${repoName}`,
    repoName,
  };
}

// The server's English lines, as the profile API returns them.
const activities = [
  activity("1", "commit_repo", "Committed to fedex", "fedex"),
  activity("2", "create_repo", "Created repository rocket-lab", "rocket-lab"),
  activity("3", "star_repo", "Starred h-and-r-block", "h-and-r-block"),
  activity("4", "commit_repo", "Committed to repository", null),
];

async function renderIn(language: string) {
  const localization = createLocalization();
  await localization.changeLanguage(language);
  render(
    <LocalizationProvider localization={localization}>
      <ProfileActivity username="open_ledger" activities={activities} />
    </LocalizationProvider>,
  );
  return screen.getAllByRole("listitem").map((row) => row.querySelector("p")!);
}

describe("ProfileActivity in the reader's language (w5/1223)", () => {
  it("says a commit and a new ledger in German, the ledger name isolated", async () => {
    const [commit, created, starred, unnamed] = await renderIn("de");

    expect(commit).toHaveTextContent(/^Commit in fedex$/);
    expect(commit!.querySelector("bdi")).toHaveTextContent(/^fedex$/);
    expect(created).toHaveTextContent(/^Hauptbuch rocket-lab erstellt$/);
    // Any other activity, or one naming no ledger, keeps the server's line.
    expect(starred).toHaveTextContent(/^Starred h-and-r-block$/);
    expect(unnamed).toHaveTextContent(/^Committed to repository$/);
  });

  it("keeps the ledger name whole in a right-to-left sentence", async () => {
    const [commit] = await renderIn("fa");

    expect(commit).toHaveTextContent(/^تغییر در fedex$/);
    expect(commit!.querySelector("bdi")).toHaveTextContent(/^fedex$/);
  });

  it("reads as before in English", async () => {
    const [commit, created] = await renderIn("en");

    expect(commit).toHaveTextContent(/^Committed to fedex$/);
    expect(created).toHaveTextContent(/^Created ledger rocket-lab$/);
  });

  it("reveals the exact Recent Activity time after a touch tap", async () => {
    const user = userEvent.setup();
    await renderIn("en");
    const time = screen.getAllByRole("listitem")[0]!.querySelector("time")!;
    const exact = new Intl.DateTimeFormat("en", {
      dateStyle: "medium",
      timeStyle: "long",
    }).format(new Date(activities[0]!.createdAt));

    await user.pointer({ keys: "[TouchA]", target: time });

    const tooltip = document.querySelector('[data-slot="tooltip-content"]');
    expect(tooltip).toBeVisible();
    expect(tooltip).toHaveTextContent(exact);
  });
});
