import { EMAIL_STYLES } from "../../components/email-theme";
import {
  accessAddedEmailSubject,
  renderAccessAddedHtml,
  renderAccessAddedText,
  type AccessAddedParams,
  type AddedAccess,
} from "../access-added.template";

const sshKey: AddedAccess = {
  kind: "ssh-key",
  title: "work laptop",
  fingerprint: "SHA256:public-preview-fingerprint",
};
const params: AccessAddedParams = {
  access: sshKey,
  addedAt: Date.parse("2026-12-21T14:03:00Z"),
  addedWith: "a browser sign-in",
  reviewUrl: "https://books.example.com/settings/ssh-keys",
  apiKeysUrl: "https://books.example.com/settings/api-keys",
  sshKeysUrl: "https://books.example.com/settings/ssh-keys",
  forgotPasswordUrl: "https://books.example.com/auth/forgot-password",
};
const render = (over: Partial<AccessAddedParams> = {}) => {
  const all = { ...params, ...over };
  return {
    html: renderAccessAddedHtml(all),
    text: renderAccessAddedText(all),
  };
};

describe("access added email", () => {
  it("says what was added, when, how and where to remove it, in HTML and text", () => {
    const { html, text } = render();
    for (const body of [html, text]) {
      expect(body).toContain("An SSH key was added");
      expect(body).toContain("work laptop");
      expect(body).toContain("SHA256:public-preview-fingerprint");
      expect(body).toContain(
        "December 21, 2026 at 14:03 UTC, with a browser sign-in",
      );
      expect(body).toContain("If you expected this, there is nothing to do.");
    }
    expect(html).toContain(
      `href="https://books.example.com/settings/ssh-keys" style="${EMAIL_STYLES.primaryAction}">Review or remove SSH keys</a>`,
    );
    expect(text).toContain(
      "Review or remove SSH keys: https://books.example.com/settings/ssh-keys",
    );
  });

  it("tells whoever did not expect it to reset the password and check the keys that survive one", () => {
    const { html, text } = render();
    for (const url of [
      params.forgotPasswordUrl,
      params.apiKeysUrl,
      params.sshKeysUrl,
    ]) {
      expect(html).toContain(`href="${url}"`);
      expect(text).toContain(url);
    }
    expect(text).toContain("keep working after a reset");
  });

  it("says what an API key may do, where and for how long", () => {
    const key: AddedAccess = {
      kind: "api-key",
      name: "nightly import",
      scopes: ["ledger.read", "ledger.write"],
      ledgerId: "alice/books",
      expiresAt: Date.parse("2027-03-21T00:00:00Z"),
    };
    expect(render({ access: key }).text).toContain(`
- Name: nightly import
- Scopes: ledger.read, ledger.write
- Ledger: alice/books
- Expires: March 21, 2027
`);
    expect(
      render({ access: { ...key, ledgerId: undefined, expiresAt: undefined } })
        .text,
    ).toContain("- Ledger: every ledger you can open\n- Expires: never\n");
  });

  it("points at the admin who gave the access, not at the reader's password", () => {
    const { html, text } = render({
      access: {
        kind: "collaborator",
        ledgerId: "alice/books",
        collaborator: "bob",
        permission: "read",
      },
      addedBy: "carol",
    });
    for (const body of [html, text]) {
      expect(body).toContain("by carol, with a browser sign-in");
      expect(body).toContain("carol could add them as an admin of this ledger");
      expect(body).not.toContain("forgot-password");
    }
  });

  it("keeps a name with markup or line breaks to its own line", () => {
    const forged =
      'x</p><img src=x>\r\n\nDidn\'t expect this?\u2028Call "+1 555"\u202Egnp';
    const plain = render();
    for (const access of [
      { ...sshKey, title: forged },
      { ...sshKey, fingerprint: forged },
      { kind: "api-key", name: forged, scopes: ["ledger.read"] },
    ] as AddedAccess[]) {
      const { html, text } = render({ access });
      expect(html).not.toContain("<img");
      expect(html).toContain("x&lt;/p&gt;&lt;img src=x&gt; Didn&#039;t expect");
      expect(text).toContain(
        `: x</p><img src=x> Didn't expect this? Call "+1 555" gnp\n`,
      );
      // The mail's own heading stays the only line that reads like it.
      expect(text.match(/^Didn't expect this\?$/gm)).toHaveLength(1);
      expect(accessAddedEmailSubject(access)).not.toContain("x<");
    }
    const { text } = render({ access: { ...sshKey, title: forged } });
    expect(text.split("\n")).toHaveLength(plain.text.split("\n").length);
  });

  it("keeps the name of whoever gave the access to its own line too", () => {
    const { html, text } = render({
      addedBy: "<b>carol</b>\nDidn't expect this?",
    });
    expect(html).not.toContain("<b>carol");
    expect(html).toContain("&lt;b&gt;carol&lt;/b&gt;");
    expect(text.match(/^Didn't expect this\?/gm)).toHaveLength(1);
  });

  it("refuses a link that is not a safe web address", () => {
    for (const key of [
      "reviewUrl",
      "apiKeysUrl",
      "sshKeysUrl",
      "forgotPasswordUrl",
    ] as const) {
      const unsafe = { [key]: "javascript:alert(1)" };
      expect(() => renderAccessAddedHtml({ ...params, ...unsafe })).toThrow(
        "Dangerous protocol detected",
      );
      expect(() => renderAccessAddedText({ ...params, ...unsafe })).toThrow(
        "Dangerous protocol detected",
      );
    }
  });

  it("keeps the inline light styles for clients that strip <style>", () => {
    const { html } = render();
    expect(html).toContain(`style="${EMAIL_STYLES.callout}"`);
    expect(html).toContain(`style="${EMAIL_STYLES.link}"`);
    expect(html).toContain(
      "<title>An SSH key was added - Beancount.io</title>",
    );
  });
});
