import { EMAIL_STYLES } from "../../components/email-theme";
import {
  renderPasswordChangedHtml,
  renderPasswordChangedText,
  type PasswordChangedParams,
} from "../password-changed.template";

const params: PasswordChangedParams = {
  changedAt: "December 21, 2026 at 14:03 UTC",
  apiKeys: {
    keys: [
      {
        name: "nightly import",
        createdAt: "October 17, 2026",
        lastUsedAt: "December 20, 2026",
      },
      { name: "spare", createdAt: "November 2, 2026" },
    ],
    truncated: false,
  },
  sshKeys: {
    keys: [
      {
        title: "work laptop",
        fingerprint: "SHA256:public-preview-fingerprint",
        createdAt: "September 1, 2026",
      },
    ],
    truncated: false,
  },
  collaborators: { ledgers: [], unlisted: 0 },
  apiKeysUrl: "https://books.example.com/settings/api-keys",
  sshKeysUrl: "https://books.example.com/settings/ssh-keys",
  forgotPasswordUrl: "https://books.example.com/auth/forgot-password",
};

describe("password changed email", () => {
  it("says when the password changed and lists each key, in HTML and text", () => {
    const html = renderPasswordChangedHtml(params);
    const text = renderPasswordChangedText(params);
    for (const body of [html, text]) {
      expect(body).toContain("Your password was changed");
      expect(body).toContain("December 21, 2026 at 14:03 UTC");
      expect(body).toContain("has been signed out");
      expect(body).toContain("API keys and SSH keys keep working");
      expect(body).toContain("nightly import");
      expect(body).toContain(
        "created October 17, 2026, last used December 20, 2026",
      );
      expect(body).toContain("created November 2, 2026, never used");
      expect(body).toContain("work laptop");
      expect(body).toContain(
        "SHA256:public-preview-fingerprint, added September 1, 2026",
      );
      expect(body).toContain("Didn't change your password?");
      expect(body).toContain("revoke any API key or SSH key");
    }
  });

  it("links to the pages where keys are revoked and a new reset starts", () => {
    const html = renderPasswordChangedHtml(params);
    const text = renderPasswordChangedText(params);
    expect(html).toContain(
      'href="https://books.example.com/settings/api-keys"',
    );
    expect(html).toContain(
      'href="https://books.example.com/settings/ssh-keys"',
    );
    expect(html).toContain(
      'href="https://books.example.com/auth/forgot-password"',
    );
    expect(html).toContain("Reset your password");
    expect(text).toContain(
      "Review or revoke API keys: https://books.example.com/settings/api-keys",
    );
    expect(text).toContain(
      "Review or remove SSH keys: https://books.example.com/settings/ssh-keys",
    );
    expect(text).toContain("https://books.example.com/auth/forgot-password");
  });

  it("says so when there are no keys of a kind", () => {
    const text = renderPasswordChangedText({
      ...params,
      apiKeys: { keys: [], truncated: false },
      sshKeys: { keys: [], truncated: false },
    });
    expect(text).toContain("You have no active API keys.");
    expect(text).toContain("You have no active SSH keys.");
  });

  it("still links a page whose keys could not be listed", () => {
    const failed = { ...params, apiKeys: null, sshKeys: null };
    const html = renderPasswordChangedHtml(failed);
    const text = renderPasswordChangedText(failed);
    for (const body of [html, text]) {
      expect(body).toContain("/settings/api-keys");
      expect(body).toContain("/settings/ssh-keys");
      expect(body).not.toContain("nightly import");
      expect(body).not.toContain("You have no active");
    }
    expect(html).toContain("We couldn&#039;t list your API keys just now.");
    expect(text).toContain("We couldn't list your API keys just now.");
    expect(text).toContain("We couldn't list your SSH keys just now.");
  });

  it("says when a list is cut short", () => {
    const text = renderPasswordChangedText({
      ...params,
      sshKeys: { ...params.sshKeys!, truncated: true },
    });
    expect(text).toContain(
      "Showing the first 1. See them all on the page below.",
    );
  });

  it("escapes key names and titles it puts into HTML", () => {
    const html = renderPasswordChangedHtml({
      ...params,
      apiKeys: {
        keys: [{ name: '<img src=x onerror="alert(1)">', createdAt: "today" }],
        truncated: false,
      },
      sshKeys: {
        keys: [{ title: "<script>x</script>", fingerprint: "SHA256:a&b" }],
        truncated: false,
      },
    });
    expect(html).not.toContain("<img src=x");
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
    expect(html).toContain("SHA256:a&amp;b");
  });

  it("keeps a key name with line breaks to its own line", () => {
    const text = renderPasswordChangedText({
      ...params,
      apiKeys: {
        keys: [
          {
            name: "x\n\nSSH keys\nYou have no active SSH keys.",
            createdAt: "today",
          },
        ],
        truncated: false,
      },
    });
    expect(text).toContain(
      "- x SSH keys You have no active SSH keys.: created today, never used",
    );
    expect(text.match(/^SSH keys$/gm)).toHaveLength(1);
  });

  const books = {
    ledgerId: "alice/books",
    collaborators: [
      { username: "bob", permission: "admin" },
      { username: "carol" },
    ],
    settingsUrl: "https://books.example.com/ledger/alice/books/settings",
  };

  it("lists who else can open the reader's ledgers, and links to where each is removed", () => {
    const shared = {
      ...params,
      collaborators: { ledgers: [books], unlisted: 0 },
    };
    const html = renderPasswordChangedHtml(shared);
    const text = renderPasswordChangedText(shared);
    expect(html).toContain(`href="${books.settingsUrl}"`);
    expect(html).toContain("alice/books</strong></a>: bob (admin), carol");
    expect(text).toContain(`Collaborators
- alice/books: bob (admin), carol
  ${books.settingsUrl}
Open a ledger to review or remove its collaborators.`);
    for (const body of [html, text]) {
      expect(body).toContain("the people you share ledgers with keep their");
      expect(body).toContain("remove any API key, SSH key or collaborator");
    }
  });

  it("says how many collaborators a long list leaves out", () => {
    const text = renderPasswordChangedText({
      ...params,
      collaborators: { ledgers: [books], unlisted: 13 },
    });
    expect(text).toContain("13 more not shown.");
  });

  it("leaves the section out when nobody shares a ledger, or the list could not be read", () => {
    const without = renderPasswordChangedText(params);
    expect(without).not.toMatch(/collaborator|share/i);
    const unread = renderPasswordChangedText({
      ...params,
      collaborators: null,
    });
    expect(unread).not.toContain("Collaborators");
    expect(unread).toContain(
      "People you share a ledger with keep their access too",
    );
  });

  it("refuses a link that is not a safe web address", () => {
    for (const key of [
      "apiKeysUrl",
      "sshKeysUrl",
      "forgotPasswordUrl",
    ] as const) {
      expect(() =>
        renderPasswordChangedHtml({ ...params, [key]: "javascript:alert(1)" }),
      ).toThrow("Dangerous protocol detected");
      expect(() =>
        renderPasswordChangedText({ ...params, [key]: "javascript:alert(1)" }),
      ).toThrow("Dangerous protocol detected");
    }
  });

  it("keeps the inline light styles for clients that strip <style>", () => {
    const html = renderPasswordChangedHtml(params);
    expect(html).toContain(`style="${EMAIL_STYLES.callout}"`);
    expect(html).toContain(`style="${EMAIL_STYLES.primaryAction}"`);
    expect(html).toContain(`style="${EMAIL_STYLES.link}"`);
    expect(html).toContain(
      "<title>Your password was changed - Beancount.io</title>",
    );
  });
});
