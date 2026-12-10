import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { createLocalization } from "@/i18n/init";
import { LocalizationProvider } from "@/i18n/provider";
import { FeedSource, type GetFeedQuery } from "@/graphql/definitions";
import { FeedCard } from "../feed-card";

vi.unmock("@/common/hooks/use-translations");
vi.unmock("react-i18next");
vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  Link: ({ children }: { children: React.ReactNode }) => (
    <a href="#ledger">{children}</a>
  ),
}));

type FeedItem = GetFeedQuery["getFeed"]["items"][number];

function feedItem(title: string, link: string): FeedItem {
  return {
    __typename: "FeedItem",
    id: title,
    title,
    summary: null,
    link,
    publishedAt: "2026-11-26T12:00:00Z",
    author: "qa",
    authorAvatar: null,
    source: FeedSource.LedgerRss,
  };
}

const commitLink = "/ledger/qa/fedex/commit/0df5296bc0b8b18020082d7b98bc3d5ef";

async function renderIn(language: string, item: FeedItem) {
  const localization = createLocalization();
  await localization.changeLanguage(language);
  render(
    <LocalizationProvider localization={localization}>
      <FeedCard {...item} />
    </LocalizationProvider>,
  );
  return screen.getByRole("article");
}

describe("FeedCard in the reader's language (w5/1223)", () => {
  it("says a commit in German, the ledger name isolated", async () => {
    const card = await renderIn(
      "de",
      feedItem("Committed to fedex", commitLink),
    );

    const subtitle = card.querySelector("p")!;
    expect(subtitle).toHaveTextContent(/^Commit in fedex$/);
    expect(subtitle.querySelector("bdi")).toHaveTextContent(/^fedex$/);
  });

  it("says a new ledger in Persian with no ledger destination", async () => {
    const card = await renderIn(
      "fa",
      feedItem("Created repository rocket-lab", "/somewhere-else"),
    );

    expect(card).toHaveTextContent("دفتر rocket-lab ساخته شد");
    expect(card.querySelector("bdi")).toHaveTextContent(/^rocket-lab$/);
  });

  it("keeps any other title as the server sent it", async () => {
    const card = await renderIn(
      "de",
      feedItem("Pushed tag v1 to fedex", "/ledger/qa/fedex"),
    );

    expect(card.querySelector("p")).toHaveTextContent(
      /^Pushed tag v1 to fedex$/,
    );
    expect(card.querySelector("bdi")).toBeNull();
  });

  it("reads as before in English", async () => {
    const card = await renderIn(
      "en",
      feedItem("Committed to fedex", commitLink),
    );

    expect(card.querySelector("p")).toHaveTextContent(/^Committed to fedex$/);
  });

  it.each(["fa", "en", "de"])(
    "uses the %s date, time and zone for the Activity tooltip",
    async (language) => {
      const item = feedItem("Committed to fedex", commitLink);
      const card = await renderIn(language, item);
      const time = card.querySelector("time")!;
      const instant = new Date(item.publishedAt);

      expect(time).toHaveAttribute("datetime", instant.toISOString());
      const exact = new Intl.DateTimeFormat(language, {
        dateStyle: "medium",
        timeStyle: "long",
      }).format(instant);
      expect(time).toHaveAccessibleName(exact);
      if (language === "fa") expect(exact).not.toMatch(/[0-9]/);
    },
  );

  it("reveals the exact Activity time after a touch tap", async () => {
    const user = userEvent.setup();
    const item = feedItem("Committed to fedex", commitLink);
    const card = await renderIn("en", item);
    const time = card.querySelector("time")!;
    const exact = new Intl.DateTimeFormat("en", {
      dateStyle: "medium",
      timeStyle: "long",
    }).format(new Date(item.publishedAt));

    await user.pointer({ keys: "[TouchA]", target: time });

    const tooltip = document.querySelector('[data-slot="tooltip-content"]');
    expect(tooltip).toBeVisible();
    expect(tooltip).toHaveTextContent(exact);
  });
});
