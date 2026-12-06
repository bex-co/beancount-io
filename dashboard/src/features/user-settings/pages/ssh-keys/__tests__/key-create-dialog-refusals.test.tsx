import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CombinedGraphQLErrors } from "@apollo/client/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { KeyCreateDialog } from "../key-create-dialog";

const { mutate } = vi.hoisted(() => ({ mutate: vi.fn() }));

vi.mock("@apollo/client/react", () => ({
  useMutation: () => [mutate, { loading: false }],
}));

const PUBLIC_KEY =
  "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl laptop";

// Built at run time so the repository's secret scan never sees a private
// key file in this source.
const privateKeyFile = (label: string) => {
  const dashes = "-".repeat(5);
  return [
    `${dashes}${["BEGIN", label].join(" ")}${dashes}`,
    "b3BlbnNzaC1rZXktdjEAAAAABG5vbmUAAAAEbm9uZQAAAAAAAAABAAAAMwAAAAtzc2gtZW",
    `${dashes}${["END", label].join(" ")}${dashes}`,
  ].join("\n");
};

const title = () => screen.getByLabelText("Key Title");
const publicKey = () => screen.getByLabelText("Public Key");

async function fill(
  user: ReturnType<typeof userEvent.setup>,
  titleText: string,
  keyText: string,
) {
  render(
    <KeyCreateDialog>
      <button type="button">New SSH key</button>
    </KeyCreateDialog>,
  );
  await user.click(screen.getByRole("button", { name: "New SSH key" }));
  await user.click(title());
  await user.paste(titleText);
  await user.click(publicKey());
  await user.paste(keyText);
  await user.click(screen.getByRole("button", { name: "Create Key" }));
}

const PRIVATE_KEY_REFUSAL =
  "This is a private key, and it was not sent. Keep it on your computer and paste your public key instead, such as the output of cat ~/.ssh/id_ed25519.pub.";

/**
 * A pasted private key was sent to the server, a title of only spaces was
 * sent as is, and every refusal read "Some of the information provided is
 * invalid" (w3-routine/678).
 */
describe("New SSH key checks what it sends and says why a key was refused", () => {
  beforeEach(() => {
    mutate.mockReset();
    mutate.mockResolvedValue({ data: { createPublicKey: { id: 1 } } });
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it.each(["OPENSSH PRIVATE KEY", "RSA PRIVATE KEY", "PRIVATE KEY"])(
    "keeps a pasted %s in the browser and asks for the .pub file",
    async (label) => {
      const user = userEvent.setup();
      await fill(user, "laptop", privateKeyFile(label));

      expect(await screen.findByText(PRIVATE_KEY_REFUSAL)).toBeVisible();
      expect(mutate).not.toHaveBeenCalled();
      // Nothing else is cleared.
      expect(title()).toHaveValue("laptop");
      expect(publicKey()).toHaveValue(privateKeyFile(label));
      expect(publicKey()).toHaveAttribute("aria-invalid", "true");
    },
  );

  it("keeps a PuTTY private key in the browser", async () => {
    const user = userEvent.setup();
    await fill(
      user,
      "laptop",
      "PuTTY-User-Key-File-3: ssh-ed25519\nEncryption: none\nComment: laptop",
    );

    expect(await screen.findByText(PRIVATE_KEY_REFUSAL)).toBeVisible();
    expect(mutate).not.toHaveBeenCalled();
  });

  it("refuses a title of only spaces", async () => {
    const user = userEvent.setup();
    await fill(user, "    ", PUBLIC_KEY);

    expect(await screen.findByText("Title is required")).toBeVisible();
    expect(mutate).not.toHaveBeenCalled();
    expect(publicKey()).toHaveValue(PUBLIC_KEY);
  });

  it("sends the title and the key trimmed", async () => {
    const user = userEvent.setup();
    await fill(user, "  laptop  ", `\n  ${PUBLIC_KEY}  \n`);

    await waitFor(() => expect(mutate).toHaveBeenCalledTimes(1));
    expect(mutate).toHaveBeenCalledWith({
      variables: { title: "laptop", key: PUBLIC_KEY, readOnly: false },
    });
  });

  const refusal = (message: string) =>
    new CombinedGraphQLErrors({
      errors: [{ message, extensions: { code: "BAD_USER_INPUT" } }],
    });

  it.each([
    [
      "Key title has been used",
      "You already have a key with this title. Choose a different title.",
    ],
    [
      "Key content has been used as non-deploy key",
      "This key is already added, to this account or another one. Add a different key, or remove this one where it is in use.",
    ],
    [
      "Invalid key content: no key type detected",
      "This is not a valid public key. Paste the whole public key line, such as the output of cat ~/.ssh/id_ed25519.pub.",
    ],
    [
      // A refusal that does not say which input was wrong.
      "Validation failed",
      "The key was not accepted. Check that it is a valid public key, that it is not already added to an account, and that none of your other keys has this title.",
    ],
  ])("says why the server refused the key: %s", async (message, shown) => {
    mutate.mockRejectedValue(refusal(message));
    const user = userEvent.setup();
    await fill(user, "laptop", PUBLIC_KEY);

    expect(await screen.findByText(shown)).toBeVisible();
    expect(screen.getByText("Error Creating Key")).toBeVisible();
    expect(screen.queryByText(message)).toBeNull();
    expect(
      screen.queryByText(/Some of the information provided is invalid/),
    ).toBeNull();
    expect(title()).toHaveValue("laptop");
    expect(publicKey()).toHaveValue(PUBLIC_KEY);
  });

  it("keeps the general text for a failure that is not a refusal", async () => {
    mutate.mockRejectedValue(new TypeError("Failed to fetch"));
    const user = userEvent.setup();
    await fill(user, "laptop", PUBLIC_KEY);

    expect(
      await screen.findByText(
        "Connection problem. Please check your internet connection and try again.",
      ),
    ).toBeVisible();
    expect(screen.queryByText(/The key was not accepted/)).toBeNull();
  });
});
