import {
  ApolloClient,
  ApolloLink,
  HttpLink,
  InMemoryCache,
} from "@apollo/client";
import { ApolloProvider } from "@apollo/client/react";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { authErrorLink } from "@/common/apollo/links/auth-error-link";
import { clearDraftSignInRequirement } from "@/common/lib/auth/draft-session";
import { createLocalization } from "@/i18n/init";
import { LocalizationProvider } from "@/i18n/provider";
import {
  DROPPED,
  htmlPage,
  type Instead,
  json,
  ledgerService,
  LOST,
  refusal,
} from "../../shared/__tests__/lost-answer-service";
import UploadFilesPage from "../index";

vi.mock("sonner", () => ({
  toast: {
    error: vi.fn(),
    success: vi.fn(),
    warning: vi.fn(),
    dismiss: vi.fn(),
  },
}));
vi.unmock("@/common/hooks/use-translations");
vi.unmock("react-i18next");
vi.mock("@/common/hooks/use-is-authenticated", () => ({
  useIsAuthenticated: () => true,
}));
vi.mock("@/common/hooks/use-auth-status", () => ({
  useAuthStatus: () => "signed-in",
}));
vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({
    ledgerName: "Books",
    ledgerData: { permissions: { pull: true, push: true } },
  }),
}));

/**
 * The answer to an upload can be lost after the file was written. The page
 * took it for a file that was not uploaded: it stopped there, and stopped
 * again on the next try, because the name exists (w23-routine/558).
 *
 * The real page and the real HTTP link, over a made-up ledger service.
 */
const clients: ApolloClient[] = [];
beforeEach(() => {
  vi.clearAllMocks();
});
afterEach(() => {
  cleanup();
  clearDraftSignInRequirement();
  clients.splice(0).forEach((client) => client.stop());
  vi.restoreAllMocks();
});

// Bytes that are no text in any encoding, a NUL and a lone 0xFF among them.
const SCAN = "\x89PNG\r\n\x1a\n\0\xff\xfe\x80";
const TRIP = '2026-12-26 * "Hotel"\n  Expenses:Food  90 USD\n  Assets:Cash\n';
const file = (name: string, bytes: string) =>
  new File([Uint8Array.from(bytes, (byte) => byte.charCodeAt(0))], name);
const THREE = [
  file("notes.txt", "a\n"),
  file("scan.png", SCAN),
  file("trip.csv", "b\n"),
];
const NAMES = THREE.map(({ name }) => name);

const choose = (files: File[]) =>
  userEvent.upload(
    document.querySelector<HTMLInputElement>('input[type="file"]')!,
    files,
  );
const uploadButton = () => screen.getByRole("button", { name: "Upload Files" });
const upload = () => userEvent.click(uploadButton());
const left = () => screen.findByRole("heading", { name: "Folder" });
const said = async () => (await screen.findByRole("alert")).textContent;
/** The files still on the list. */
const staged = () =>
  screen
    .queryAllByRole("button", { name: /^Remove / })
    .map((button) => button.getAttribute("aria-label")!.slice(7));

const unconfirmed = (name: string) =>
  `${name} may not have been saved. Check the file before saving again.`;
const NOT_INCLUDED = (path: string) =>
  `${path} isn't included by any loaded file. Its entries don't count and were not checked.`;
const EXISTS = "Already exists in this folder";

/** Upload Files on the root folder, with `files` chosen. */
async function staging(files: File[] = THREE) {
  const service = ledgerService();
  const client = new ApolloClient({
    cache: new InMemoryCache(),
    link: ApolloLink.from([
      authErrorLink,
      new HttpLink({
        uri: "http://ledger.test/",
        fetch: service.fetch as typeof fetch,
      }),
    ]),
  });
  clients.push(client);
  const localization = createLocalization();
  await localization.changeLanguage("en");
  const root = createRootRoute({ component: () => <Outlet /> });
  const files_ = "/ledger/$ledgerOwner/$ledgerName/files";
  const router = createRouter({
    routeTree: root.addChildren([
      createRoute({
        getParentRoute: () => root,
        path: `${files_}/upload/$branch/$`,
        component: UploadFilesPage,
      }),
      createRoute({
        getParentRoute: () => root,
        path: `${files_}/tree/$branch/$`,
        component: () => <h1>Folder</h1>,
      }),
      createRoute({
        getParentRoute: () => root,
        path: "/elsewhere",
        component: () => <h1>Elsewhere</h1>,
      }),
    ]),
    history: createMemoryHistory({
      initialEntries: ["/ledger/alice/books/files/upload/main"],
    }),
  });
  await router.load();
  render(
    <LocalizationProvider localization={localization}>
      <ApolloProvider client={client}>
        <RouterProvider router={router} />
      </ApolloProvider>
    </LocalizationProvider>,
  );
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Choose your files" }),
    ).toBeEnabled(),
  );
  await choose(files);
  await waitFor(() => expect(uploadButton()).toBeEnabled());
  return {
    ...service,
    router,
    /** Reads the folder again, as Refresh and any other write do. */
    readFolderAgain: () =>
      act(async () => {
        await client.refetchQueries({ include: ["GetLedgerDirContent"] });
      }),
  };
}

describe.each(LOST)("Upload answered by %s", (_, instead) => {
  it("counts a file that was written, and sends the rest in the same click", async () => {
    const { files, commits, sent, lose } = await staging();
    lose("CreateLedgerFile", instead, undefined, "scan.png");
    await upload();

    await left();
    expect(commits).toEqual(NAMES);
    expect(files.get("scan.png")).toBe(SCAN);
    expect(sent("CreateLedgerFile")).toBe(3);
  });

  it("stops at a file that is not there yet, and settles it on the next try", async () => {
    const { files, commits, lose, land, readFolderAgain } = await staging();
    lose("CreateLedgerFile", instead, "later", "scan.png");
    await upload();

    expect(await said()).toBe(
      `${unconfirmed("scan.png")}Uploaded and removed from the list: notes.txt`,
    );
    expect(staged()).toEqual(["scan.png", "trip.csv"]);

    // It lands after the look, and the folder lists it by the next try.
    land();
    await readFolderAgain();
    expect(screen.queryByText(EXISTS)).toBeNull();
    expect(uploadButton()).toBeEnabled();
    await upload();

    await left();
    expect(commits).toEqual(NAMES);
    expect(files.get("scan.png")).toBe(SCAN);
  });
});

describe("the next try after an upload nobody confirmed", () => {
  /** An upload that stops at `scan.png`; it lands when the test says so. */
  async function openScan() {
    const page = await staging();
    page.lose("CreateLedgerFile", DROPPED, "later", "scan.png");
    await upload();
    expect(await said()).toContain(unconfirmed("scan.png"));
    return page;
  }

  it("uploads the file when the first try never arrived", async () => {
    const { files, commits } = await openScan();
    await upload();

    await left();
    expect(commits).toEqual(NAMES);
    expect(files.get("scan.png")).toBe(SCAN);
  });

  it("does not take over a file somebody else made in the meantime", async () => {
    const { files, commits, readFolderAgain } = await openScan();
    files.set("scan.png", "not from this page");
    await readFolderAgain();
    await upload();

    await waitFor(async () =>
      expect(await said()).toBe(`scan.png wasn't uploaded: ${EXISTS}`),
    );
    expect(files.get("scan.png")).toBe("not from this page");
    expect(commits).toEqual(["notes.txt"]);
    // The name is known to be taken now, as any other in the folder.
    expect(screen.getByText(EXISTS)).toBeVisible();
    expect(uploadButton()).toBeDisabled();
  });

  it("does not replace the file that landed with another one picked since", async () => {
    const { files, commits, land, sent } = await openScan();
    land();
    await choose([file("scan.png", "a second scan")]);
    await upload();

    await waitFor(async () =>
      expect(await said()).toBe(`scan.png wasn't uploaded: ${EXISTS}`),
    );
    expect(files.get("scan.png")).toBe(SCAN);
    expect(commits).toEqual(["notes.txt", "scan.png"]);
    expect(sent("UpdateLedgerFile")).toBe(0);
  });

  it.each([
    ["its twin in another letter case", "Scan.png", `${EXISTS} as Scan.png`],
    ["another chosen file", "trip.csv", EXISTS],
  ])("still says that %s is taken", async (_, name, words) => {
    const { files, readFolderAgain } = await openScan();
    files.set(name, "not from this page");
    await readFolderAgain();

    expect(await screen.findByText(words)).toBeVisible();
    expect(uploadButton()).toBeDisabled();
  });

  it("knows the name is taken once the file is settled", async () => {
    const { commits, land, lose } = await openScan();
    land();
    lose(
      "CreateLedgerFile",
      () => json(refusal("RATE_LIMITED")),
      "never",
      "trip.csv",
    );
    await upload();
    await waitFor(() => expect(staged()).toEqual(["trip.csv"]));
    await waitFor(() => expect(uploadButton()).toBeEnabled());

    await choose([file("scan.png", SCAN)]);
    expect(await screen.findByText(EXISTS)).toBeVisible();
    expect(uploadButton()).toBeDisabled();
    expect(commits).toEqual(["notes.txt", "scan.png"]);
  });

  it("stays unconfirmed while the look fails", async () => {
    const { commits, lose, land } = await openScan();
    land();
    lose("GetLedgerFile", DROPPED);
    await upload();
    await waitFor(async () =>
      expect(await said()).toBe(unconfirmed("scan.png")),
    );

    await upload();
    await left();
    expect(commits).toEqual(NAMES);
  });

  it("keeps the words of a refusal, and the try after it still settles", async () => {
    const { commits, lose, land } = await openScan();
    lose("CreateLedgerFile", () => json(refusal("RATE_LIMITED")), "never");
    await upload();
    await waitFor(async () =>
      expect(await said()).toBe(
        "scan.png wasn't uploaded: Too many requests. Please wait a moment and try again.",
      ),
    );

    land();
    await upload();
    await left();
    expect(commits).toEqual(NAMES);
  });
});

it("uploads every file once when no answer arrives at all", async () => {
  const { files, commits, lose } = await staging();
  for (const name of NAMES) {
    lose("CreateLedgerFile", () => htmlPage(504), undefined, name);
  }
  await upload();

  await left();
  expect(commits).toEqual(NAMES);
  expect(files.get("scan.png")).toBe(SCAN);
});

it("counts a file whose upload the browser sent twice", async () => {
  const { files, commits, resend } = await staging();
  resend("CreateLedgerFile", "scan.png");
  await upload();

  await left();
  expect(commits).toEqual(NAMES);
  expect(files.get("scan.png")).toBe(SCAN);
});

it.each([
  ["an empty file", ""],
  ["a file at the size limit", "\xff\0".repeat(512 * 1024)],
  ["UTF-16 text", "\xff\xfea\0;\0"],
])("recognizes %s by its bytes", async (_, bytes) => {
  const { files, commits, lose } = await staging([
    file("one.dat", bytes),
    file("two.txt", "2"),
  ]);
  lose("CreateLedgerFile", () => htmlPage(504));
  await upload();

  await left();
  expect(commits).toEqual(["one.dat", "two.txt"]);
  expect(files.get("one.dat") === bytes).toBe(true);
});

describe("an upload that was refused", () => {
  const CONFLICT =
    "This change conflicts with the current state. Please refresh and try again.";

  it.each([
    ["other bytes", "somebody else's scan"],
    // Made before this upload, so its commit is not this page's.
    ["the same bytes", SCAN],
  ])("stops at a name taken by a file with %s", async (_, bytes) => {
    const { files, commits, sent } = await staging();
    // Made since the folder was read, so only the server knows.
    files.set("scan.png", bytes);
    await upload();

    expect(await said()).toBe(
      `scan.png wasn't uploaded: ${CONFLICT}Uploaded and removed from the list: notes.txt`,
    );
    expect(files.get("scan.png")).toBe(bytes);
    expect(commits).toEqual(["notes.txt"]);
    expect(sent("CreateLedgerFile", "trip.csv")).toBe(0);
    // The folder was read again after notes.txt, and lists it now.
    expect(await screen.findByText(EXISTS)).toBeVisible();
    expect(uploadButton()).toBeDisabled();
  });

  it("says a name is taken when the answer that said so was lost", async () => {
    const { files, lose } = await staging();
    files.set("scan.png", "somebody else's scan");
    lose("CreateLedgerFile", () => htmlPage(504), undefined, "scan.png");
    await upload();

    expect(await said()).toContain(`scan.png wasn't uploaded: ${EXISTS}`);
    expect(files.get("scan.png")).toBe("somebody else's scan");
  });

  it.each<[string, Instead, RegExp]>([
    [
      "a plan's limit",
      () =>
        json(
          refusal("RESOURCE_LIMIT_REACHED", "limit", {
            limitOwner: "LEDGER_OWNER",
          }),
        ),
      /limit/i,
    ],
    [
      "a name the server refuses",
      () =>
        json(
          refusal(
            "BAD_USER_INPUT",
            'File path "scan.png" uses the Windows device name "scan"',
          ),
        ),
      /Avoid .* names like con or nul/,
    ],
    [
      "write access that was taken away",
      () => json(refusal("FORBIDDEN")),
      /permission/,
    ],
    [
      "a feature that is not set up, which is a 503",
      () =>
        json(
          {
            ok: false,
            error: {
              code: "CONFIGURATION_ERROR",
              message: "Storage is not configured",
              metadata: { hint: "Set STORAGE_URL" },
            },
          },
          503,
        ),
      /Set STORAGE_URL/,
    ],
  ])("keeps the words of %s and does not look", async (_, instead, words) => {
    const { commits, sent, lose } = await staging();
    lose("CreateLedgerFile", instead, "never", "scan.png");
    await upload();

    const alert = await said();
    expect(alert).toMatch(/^scan\.png wasn't uploaded: /);
    expect(alert).toMatch(words);
    expect(sent("GetLedgerFile")).toBe(0);
    expect(commits).toEqual(["notes.txt"]);
    expect(staged()).toEqual(["scan.png", "trip.csv"]);
  });
});

describe("the warning that came with the lost answer", () => {
  const LEDGER_FILE = [file("trip.bean", TRIP), file("notes.txt", "a\n")];

  it("is still shown for a ledger file nothing includes", async () => {
    const { commits, lose } = await staging(LEDGER_FILE);
    lose("CreateLedgerFile", () => htmlPage(504));
    await upload();

    expect(await said()).toBe(NOT_INCLUDED("trip.bean"));
    await waitFor(() => expect(commits).toEqual(["trip.bean", "notes.txt"]));
    expect(staged()).toEqual([]);
  });

  it("is not shown for one that is included", async () => {
    const { files, lose } = await staging(LEDGER_FILE);
    files.set("main.bean", 'include "trip.bean"\n');
    lose("CreateLedgerFile", () => htmlPage(504));
    await upload();
    await left();
  });

  it("claims nothing when the page cannot find out", async () => {
    const { lose } = await staging(LEDGER_FILE);
    lose("CreateLedgerFile", () => htmlPage(504));
    lose("GetLedgerSourceFiles", DROPPED);
    await upload();
    await left();
  });

  it("is not asked for files that are never included", async () => {
    const { sent, lose } = await staging();
    lose("CreateLedgerFile", () => htmlPage(504), undefined, "scan.png");
    await upload();
    await left();
    expect(sent("GetLedgerSourceFiles")).toBe(0);
  });
});

describe("leaving in the middle of an upload whose answer is lost", () => {
  /** Leaves while the answer for `scan.png` is on its way, then loses it. */
  async function leaveAtScan(runs?: "never") {
    const page = await staging();
    let answer = () => {};
    const held = new Promise<Response>((resolve) => {
      answer = () => resolve(htmlPage(504));
    });
    page.lose("CreateLedgerFile", () => held, runs, "scan.png");
    await upload();
    await waitFor(() =>
      expect(page.sent("CreateLedgerFile", "scan.png")).toBe(1),
    );
    await act(() => page.router.history.push("/elsewhere"));
    await screen.findByRole("heading", { name: "Elsewhere" });
    await act(async () => answer());
    return page;
  }

  it("uploads the rest, and stays where the reader went", async () => {
    const { commits } = await leaveAtScan();
    await waitFor(() => expect(commits).toEqual(NAMES));
    expect(screen.getByRole("heading", { name: "Elsewhere" })).toBeVisible();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("says so there when the file may not have been saved", async () => {
    const { commits } = await leaveAtScan("never");
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(unconfirmed("scan.png")),
    );
    expect(commits).toEqual(["notes.txt"]);
  });
});

it("keeps the files when the session ends before the look, and settles them after sign-in", async () => {
  const { commits, lose } = await staging();
  lose("CreateLedgerFile", () => htmlPage(504), undefined, "scan.png");
  lose("GetLedgerFile", () => json(refusal("UNAUTHENTICATED")));
  await upload();

  expect(await screen.findByText(unconfirmed("scan.png"))).toBeVisible();
  expect(screen.getByText(/signed out/)).toBeVisible();
  await waitFor(() => expect(uploadButton()).toBeEnabled());
  expect(staged()).toEqual(["scan.png", "trip.csv"]);

  // Upload is refused as well while signed out, and that is no failure.
  lose("CreateLedgerFile", () => json(refusal("UNAUTHENTICATED")), "never");
  lose("GetLedgerFile", () => json(refusal("UNAUTHENTICATED")));
  await upload();
  await waitFor(() => expect(uploadButton()).toBeEnabled());
  expect(screen.queryByText(/wasn't uploaded/)).toBeNull();
  expect(staged()).toEqual(["scan.png", "trip.csv"]);

  await upload();
  await left();
  expect(commits).toEqual(NAMES);
});
