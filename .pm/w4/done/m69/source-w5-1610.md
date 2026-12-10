# On a phone, the Journal's page buttons run past the card from page 3 or 4 on, so **Next** and the last page disappear, and an account page loses **Previous** and page 1 the same way: on page 10 of 19 at 390px the row is 444px wide in a 358px card, and Next can't be tapped

**Severity:** major on phones. The Journal and every account register page 60 and 20 entries at a time, and Next/Previous are the controls a reader on a phone reaches for. From page 4 to page 16 of `open_ledger/example`'s 19-page Journal at 390px, Next and "19" are outside the card, and the card clips them; a tap cannot reach them and a Tab lands on them out of sight. The reader can still jump by tapping a visible number. **Owner:** `dashboard` (`features/journal/components/journal-pagination.tsx`, shared by the Journal and the account page; no API change, no new copy). **Estimate:** 30–45 minutes including a browser width check. **A2:** a reader paging back through last year's spending on a phone gets stuck on page 4 with no way forward except guessing at a page number.

**Found by:** `/qa-find-bugs-dashboard` (`dashboard-qa` routine) on 2026-12-09. Production `https://beancount.io` (`main-DsQ1_c9E.js`) and a local production build of HEAD `99864b00a` (`main-excBH8E2.js`) served against the production API behave the same. QA-owned headless Chromium (Chrome/153), en-US, signed in, read-only on the public `open_ledger/example` ledger, 320–430px wide.

## Repro

1. At 390×800, open `/ledger/open_ledger/example/journal?offset=540` (page 10 of 19) and scroll to the bottom of the Journal card.
2. The row reads `‹ 1 … 8 9 10 11 12 ·`. The page list (`ul`) is 444px wide (x 29–473) inside the card at x 16–374. "19" sits at x 393–429 and **Go to next page** at x 433–473, both past the card's clipped edge. A Playwright click on Next times out, because the button is outside the viewport and nothing can scroll it in (the card is `overflow-clip`). Tab from "12" moves focus to "19" at x 393 and then to Next at x 433, both off screen.
3. Page by page at 390px: pages 1–2 fit; page 3 clips half of Next; pages 4 to 16 hide Next, and from page 5 "19" too; page 17 clips Next again. At 360px Next is hidden on pages 3 to 17. At 430px (a large phone) page 10 still hides Next and "19".
4. Account page: at 390×800 open `/ledger/open_ledger/example/account/Assets:US:BofA:Checking?offset=200` (page 11 of 16). Its footer is `justify-end`, so the row overflows to the left instead: **Go to previous page** (x −83 to −43) and "1" (x −39 to −3) are off screen, and "…" is half cut. Previous is hidden from page 4 on at 390px.

**Expected:** at every width from 320px up, and on every page, each page control lies inside the card and can be tapped and seen when focused. Previous, Next, the current page and a way to reach the first and last pages stay visible.

## Cause

- `journal-pagination.tsx:125-126` shows the current page ±2, and `:131-179` adds page 1, the last page and up to two ellipses. With Previous and Next that is up to 11 items of 36–40px, about 444px, whatever the width.
- `PaginationContent` (`common/components/ui/pagination.tsx:32`) is a non-wrapping `flex flex-row` row. Below `sm`, Previous and Next already hide their words (`:87`, `:104`), but the number window is not reduced.
- The Journal puts the pager in a `flex-wrap justify-between` footer (`features/journal/pages/journal-page.tsx:462`) inside the `overflow-clip` card (`:388`), so it overflows to the right. The account page puts it in a `relative flex justify-end` footer (`features/reports/account/index.tsx:422`), so it overflows to the left.

## Fix

Below the `sm` breakpoint, render a narrower window: Previous, the current page with at most one neighbour on each side, the first and last pages, and no more than one ellipsis per side, so the row fits 288px (a 320px phone's card). Alternatively, show Previous, "Page 10 of 19" and Next. Keep the desktop window as it is. Keep w3-routine/491's focus handling (focus stays on the pressed control, or moves to the current page) and w5/1319's scroll to the first new row.

## Acceptance

- At 320, 360, 390 and 430px, on pages 1, 3, 4, 10, 16 and 19 of `/ledger/open_ledger/example/journal`, every pagination control lies inside the Journal card, and a real click on Next (and Previous) changes the page.
- The same holds on `/ledger/open_ledger/example/account/Assets:US:BofA:Checking` on pages 1, 4, 11 and 16.
- Tabbing through the pager never focuses a control outside the viewport.
- At 1440px both pagers look as they do today.
- `yarn format:check`, `yarn lint`, `yarn test` and `yarn build` pass in `dashboard/`.

## Blast radius

`JournalPagination` is the only user of the `ui/pagination` primitives and has two callers, the Journal page and the account page, both covered above. RTL languages mirror the overflow direction (not measured). The Query, Commits, Gallery and profile lists page with "Show more" or "Load older", not this pager. Control: at 1440px, and on pages 1–2 and the last page at 390px, the row fits.

## Dedupe

Searched `.pm/**`, including `done/` and `blocked/`, for pagination, page buttons, page numbers, "Go to next page", Next, Previous, ellipsis and "More pages", together with phone, narrow, 320/360/390, clip, cut and overflow.
- w3-routine/done/491 (focus after paging) and w5/done/1319 (scroll to the new rows) changed what happens after a page change, not the row's width.
- w4/done/1000 and w4/done/1037 cover Journal read retries and account selections.
- w5/done/1196 fixed the account page's conversion toolbar overflow, not its pager.
- `git log` on `journal-pagination.tsx` and `ui/pagination.tsx` shows no width change since the pager was written. No open note covers this.

**Unverified:** right-to-left languages, tablet widths between 431px and the `sm` breakpoint, and the mobile app (another package).
