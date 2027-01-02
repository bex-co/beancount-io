import { describe, expect, it } from "vitest";
import type { FileRoutesByFullPath } from "@/routeTree.gen";
import { classifyDashboardPath } from "../../../../../scripts/search-console-report-core";
import {
  applyContentSecurityPolicy,
  contentSecurityPolicy,
  CSP_REPORT_PATH,
} from "../content-security-policy";
import { denyFramingHeaders } from "../frame-headers";

const NONCE = "c3ludGhldGljLW5vbmNl";

function directives(policy: string): Map<string, string[]> {
  return new Map(
    policy.split(";").map((directive) => {
      const [name, ...values] = directive.trim().split(/\s+/);
      return [name, values];
    }),
  );
}

const html = (headers: Record<string, string> = {}) =>
  new Response("<!DOCTYPE html><html></html>", {
    headers: { "Content-Type": "text/html; charset=utf-8", ...headers },
  });

describe("contentSecurityPolicy", () => {
  const policy = directives(contentSecurityPolicy(NONCE));

  it("runs only scripts that carry the page's nonce, and what they load", () => {
    expect(policy.get("script-src")).toEqual([
      `'nonce-${NONCE}'`,
      "'strict-dynamic'",
      "https:",
    ]);
    // No allowance would let an attribute handler or injected inline script
    // run beside the nonce.
    expect(policy.get("script-src")).not.toContain("'unsafe-inline'");
    expect(policy.get("script-src")).not.toContain("'unsafe-eval'");
  });

  it("blocks plugins and a <base> pointing elsewhere", () => {
    expect(policy.get("object-src")).toEqual(["'none'"]);
    expect(policy.get("base-uri")).toEqual(["'self'"]);
  });

  it("allows the frames payments, bank linking, PDF previews and analytics open", () => {
    expect(policy.get("frame-src")).toEqual(
      expect.arrayContaining([
        "'self'",
        "blob:",
        "https://js.stripe.com",
        "https://*.js.stripe.com",
        "https://hooks.stripe.com",
        "https://link.com",
        "https://*.link.com",
        "https://cdn.plaid.com",
        "https://www.googletagmanager.com",
      ]),
    );
    expect(policy.get("worker-src")).toEqual(["'self'", "blob:"]);
  });

  it("leaves framing, styles and connections alone", () => {
    // Public ledgers are embedded on their owners' sites; chart tooltips set
    // inline styles; uploads go to each deployment's own storage host.
    for (const name of [
      "frame-ancestors",
      "style-src",
      "connect-src",
      "default-src",
    ]) {
      expect(policy.has(name), name).toBe(false);
    }
  });

  it("reports violations to the dashboard's report endpoint", () => {
    expect(policy.get("report-uri")).toEqual([CSP_REPORT_PATH]);
    // report-to would take its place in Chromium, which sends report-to
    // reports only to an HTTPS endpoint: a plain-HTTP self-host would get none.
    expect(policy.has("report-to")).toBe(false);
  });

  it("sends the reports to a route that beancount.io gives the dashboard", () => {
    const route: keyof FileRoutesByFullPath = CSP_REPORT_PATH;
    expect(classifyDashboardPath(route)).toBe("dashboard");
  });
});

describe("applyContentSecurityPolicy", () => {
  it("adds the policy to a page as Report-Only", () => {
    const response = applyContentSecurityPolicy(html(), NONCE);
    expect(response.headers.get("Content-Security-Policy-Report-Only")).toBe(
      contentSecurityPolicy(NONCE),
    );
    // Report-Only blocks nothing yet.
    expect(response.headers.has("Content-Security-Policy")).toBe(false);
  });

  it("keeps a consent page's own framing policy in force", () => {
    const response = applyContentSecurityPolicy(
      html(denyFramingHeaders()),
      NONCE,
    );
    expect(response.headers.get("Content-Security-Policy")).toBe(
      "frame-ancestors 'none'",
    );
    expect(response.headers.get("Content-Security-Policy-Report-Only")).toBe(
      contentSecurityPolicy(NONCE),
    );
  });

  it.each([
    ["JSON", Response.json({ data: null })],
    ["a file", new Response("x", { headers: { "Content-Type": "text/css" } })],
    [
      "a redirect",
      new Response(null, { status: 302, headers: { Location: "/auth/login" } }),
    ],
  ])("leaves %s unchanged", (_, response) => {
    const result = applyContentSecurityPolicy(response, NONCE);
    expect(result.headers.has("Content-Security-Policy-Report-Only")).toBe(
      false,
    );
  });
});
