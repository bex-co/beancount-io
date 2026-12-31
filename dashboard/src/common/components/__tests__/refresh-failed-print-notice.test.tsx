import { act, cleanup, render, screen } from "@testing-library/react";
import { toast } from "sonner";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Toaster } from "@/common/components/ui/sonner";
import { useRefreshFailedToast } from "@/common/hooks/use-refresh-failed-toast";
import { compileAppCss, parseRules } from "@/test/tailwind";
import { RefreshFailedPrintNotice } from "../refresh-failed-print-notice";

/**
 * w31-routine/711. A printed ledger page had the "could not refresh" message
 * over its figures. The message stays off paper, and a line at the top says
 * that the figures may be old. jsdom prints nothing, so these cases read the
 * CSS that the classes compile to.
 */

function Figures({ error, stay }: { error?: Error; stay?: boolean }) {
  useRefreshFailedToast(error, () => {}, { stay });
  return null;
}
const page = (...views: { error?: Error; stay?: boolean }[]) => (
  <>
    <RefreshFailedPrintNotice />
    {views.map((view, index) => (
      <Figures key={index} {...view} />
    ))}
    <Toaster />
  </>
);
const failure = new TypeError("Failed to fetch");

const settle = () =>
  act(() => new Promise((resolve) => setTimeout(resolve, 50)));
const rulesOf = async (element: Element) =>
  parseRules(await compileAppCss([...element.classList]));
const line = () => screen.getByText(/^This printout may be out of date/);
const isPrinted = () => line().matches("[data-refresh-failed] *");

beforeEach(() => {
  // sonner follows the system colour scheme through matchMedia.
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({ matches: false, addEventListener: vi.fn() })),
  );
});
afterEach(async () => {
  act(() => void toast.dismiss());
  cleanup();
  await settle();
  vi.unstubAllGlobals();
});

it("keeps messages off paper", async () => {
  const { rerender } = render(page({}));
  rerender(page({ error: failure }));
  const message = await screen.findByRole("button", { name: "Try Again" });
  const toaster = message.closest("[data-sonner-toaster]")!;
  expect((await rulesOf(toaster)).get("print:hidden")).toMatch(
    /@media print\s*\{\s*display: none;/,
  );
});

it("shows the line on paper only, and only on a page marked as old", async () => {
  render(page());
  const rules = await rulesOf(line());
  expect(rules.get("hidden")).toMatch(/display: none;/);
  const shown = [...line().classList]
    .map((name) => rules.get(name) ?? "")
    .filter((rule) => rule.includes("display: block"));
  expect(shown).toEqual([
    expect.stringMatching(
      /\[data-refresh-failed\][^{]*\{\s*@media print\s*\{\s*display: block;/,
    ),
  ]);
});

it("marks the page until its figures are read again, also when the message was closed", async () => {
  const { rerender } = render(page({ error: failure }, { error: failure }));
  await settle();
  expect(isPrinted()).toBe(true);

  act(() => void toast.dismiss());
  await settle();
  expect(isPrinted()).toBe(true);

  rerender(page({}, { error: failure }));
  await settle();
  expect(isPrinted()).toBe(true);
  rerender(page({}, {}));
  await settle();
  expect(isPrinted()).toBe(false);
});

it("does not mark the page for a read around it, or for the page before", async () => {
  const { rerender } = render(page({ error: failure, stay: false }));
  await settle();
  expect(isPrinted()).toBe(false);

  rerender(page({ error: failure }));
  await settle();
  expect(isPrinted()).toBe(true);
  rerender(page());
  await settle();
  expect(isPrinted()).toBe(false);
});
