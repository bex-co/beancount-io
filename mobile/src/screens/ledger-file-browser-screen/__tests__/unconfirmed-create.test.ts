import { ApolloError } from "@apollo/client";
import { GraphQLError } from "graphql";
import * as refusal from "../../../common/ledger-refusal";
import * as conflict from "../../../common/ledger-conflict";
import {
  decodeLedgerFileContent,
  encodeLedgerFileContent,
} from "../../../common/ledger-file-content";
import * as includes from "../include-new-file";
import * as unconfirmed from "../unconfirmed-create";
import { filesScreen, find, settle, type Node } from "./fixtures/files-screen";

/**
 * w23-routine/551: the answer to New File's create was lost. The file was made,
 * nothing included it, the retry said "already exists", and what was written in
 * it counted nowhere, on a ledger said to be healthy.
 *
 * The real screen, look and include against a made-up ledger service.
 */
const BOOKS = "alice/books";
const MINUTE = 60_000;

type File = { text: string; message: string; at: number };
/** What becomes of a write: answered, or its answer lost once it is made, or lost before it is made (`late` makes it). */
type Fate = "answered" | "lost" | "late";

let ledgers: Record<string, Map<string, File>>;
let fate: { create: Fate; include: Fate };
let late: (() => void)[];
let readable: boolean;
let writes: string[];
let selected: string;
let shown: boolean;
/** The list on screen, as last read: a new object only when it changed. */
let onScreen: { getLedgerDirContent: Entry[] };
let screen: ReturnType<typeof filesScreen>;

type Entry = ReturnType<typeof listing>[number];

const sha = (file: File) => `${file.message}@${file.at}:${file.text.length}`;
const listing = (ledgerId: string, dir = "") => {
  const under = dir ? `${dir}/` : "";
  const names = new Map<string, File>();
  for (const [path, file] of ledgers[ledgerId]!) {
    if (path.startsWith(under)) {
      names.set(path.slice(under.length).split("/")[0]!, file);
    }
  }
  return [...names].map(([name, file]) => {
    const path = under + name;
    const isFile = ledgers[ledgerId]!.has(path);
    return {
      name,
      path,
      type: isFile ? "file" : "dir",
      size: isFile ? file.text.length : 0,
      sha: sha(file),
      lastCommitSha: sha(file),
    };
  });
};
const loaded = (ledgerId: string) => {
  const files = ledgers[ledgerId]!;
  const patterns = [
    ...files.get("main.bean")!.text.matchAll(/include "([^"]*)"/g),
  ].map(([, target]) => new RegExp(`^${target!.replace("*", "[^/]*")}$`));
  return [...files.keys()].filter(
    (path) => path === "main.bean" || patterns.some((line) => line.test(path)),
  );
};

const LOST = () =>
  new ApolloError({ networkError: new TypeError("Network request failed") });
const CONFLICT = (message: string) =>
  new ApolloError({
    graphQLErrors: [
      new GraphQLError(message, { extensions: { code: "CONFLICT" } }),
    ],
  });
/** Does a write as its fate has it. */
const send = (kind: keyof typeof fate, write: () => void) => {
  const now = fate[kind];
  fate[kind] = "answered";
  if (now === "late") late.push(write);
  else {
    try {
      write();
    } catch (refused) {
      if (now === "answered") throw refused;
    }
  }
  if (now !== "answered") throw LOST();
};

const client = {
  query: async ({ query, variables }: any) => {
    const { ledgerId, dirPath, path } = variables;
    if (!readable) throw LOST();
    const files = ledgers[ledgerId as string]!;
    switch (query.definitions[0].name.value) {
      case "getLedgerDirContent":
        return { data: { getLedgerDirContent: listing(ledgerId, dirPath) } };
      case "getCommitDetails": {
        const [message, rest] = variables.sha.split("@");
        const date = new Date(Number(rest.split(":")[0])).toISOString();
        const author = { name: "alice", date };
        // As a repository keeps it, ending in a line break.
        const details = { message: `${message}\n`, author };
        return { data: { getCommitDetails: details } };
      }
      case "LedgerSourceFiles":
        return { data: { getLedgerSourceFiles: loaded(ledgerId) } };
      default: {
        const file = files.get(path)!;
        const content = encodeLedgerFileContent(file.text);
        const size = file.text.length;
        return {
          data: {
            getLedgerFile: {
              content,
              encoding: "base64",
              sha: sha(file),
              size,
            },
          },
        };
      }
    }
  },
  mutate: async ({ variables }: any) => {
    const files = ledgers[variables.ledgerId]!;
    send("include", () => {
      if (sha(files.get(variables.path)!) !== variables.sha) {
        throw CONFLICT("sha does not match");
      }
      writes.push(variables.message);
      files.set(variables.path, {
        text: decodeLedgerFileContent(variables.content, "base64"),
        message: variables.message,
        at: Date.now(),
      });
    });
  },
};

const modules = {
  "@apollo/client": { useApolloClient: () => client },
  "@/common/ledger-refusal": refusal,
  "@/common/ledger-conflict": conflict,
  "@/common/apollo/unconfirmed-writes": { MAY_LAND_FOR_MS: 90_000 },
  "@/generated-graphql/graphql": {
    useGetLedgerDirContentQuery: () => ({ data: onScreen, loading: false }),
    useCreateLedgerFileMutation: () => [
      async ({ variables: { ledgerId, path, message } }: any) => {
        const files = ledgers[ledgerId as string]!;
        send("create", () => {
          if (files.has(path)) throw CONFLICT(`${path} already exists`);
          writes.push(message);
          files.set(path, { text: "", message, at: Date.now() });
        });
        return { data: { createLedgerFile: { path } } };
      },
    ],
    useDeleteLedgerFileMutation: () => [],
  },
  "./include-new-file": includes,
  "./unconfirmed-create": unconfirmed,
};

beforeEach(() => {
  const main = () => ({ text: 'option "title" "x"\n', message: "x", at: 0 });
  ledgers = {
    [BOOKS]: new Map([["main.bean", main()]]),
    "bob/taxes": new Map([["main.bean", main()]]),
  };
  fate = { create: "answered", include: "answered" };
  late = [];
  readable = true;
  writes = [];
  selected = BOOKS;
  shown = true;
  onScreen = { getLedgerDirContent: listing(BOOKS) };
  screen = filesScreen({
    ledger: () => selected,
    focused: () => shown,
    modules,
  });
});

/** Lets the requests end and the screen draw what came of them. */
const rest = async () => {
  for (let i = 0; i < 4; i += 1) {
    await settle();
    screen.render();
  }
};
/** The app reads the list again, as it does after an unconfirmed write. */
const reread = async () => {
  onScreen = { getLedgerDirContent: listing(selected) };
  screen.render();
  await rest();
};
const create = async (name: string, { include = true } = {}) => {
  const dialog = screen.openDialog();
  if (!include) dialog.toggle.onValueChange(false);
  screen.render().dialog.onConfirm(name);
  await rest();
};
const land = () => late.splice(0).forEach((write) => write());
const main = (ledgerId = BOOKS) => ledgers[ledgerId]!.get("main.bean")!.text;
/** Another device writes a file. */
const outside = (path: string, text: string, message: string, at: number) =>
  ledgers[BOOKS]!.set(path, { text, message, at });

const INCLUDED = 'option "title" "x"\ninclude "trip.bean"\n';
const UNTOUCHED = 'option "title" "x"\n';

describe("New File when the answer to the create is lost", () => {
  it("says Saving… until the file and its include are done", async () => {
    screen.openDialog().onConfirm("trip");
    const [saving] = screen.toasts();
    expect(saving!.message).toBe("saving");
    // Stays up until it is dismissed (`toastDuration`).
    expect([saving!.type, saving!.duration]).toEqual(["loading", undefined]);
    await rest();
    expect(screen.messages()).toEqual(["ledgerCreateFileSuccess"]);
  });

  it("goes on as after an answer: one include, and the editor", async () => {
    fate.create = "lost";
    await create("trip");
    expect(main()).toBe(INCLUDED);
    expect(screen.messages()).toEqual(["ledgerCreateFileSuccess"]);
    expect(screen.opened).toEqual(["trip.bean"]);
    await reread();
    expect(writes).toEqual(["create trip.bean", "include trip.bean"]);
  });

  it("includes a file that is made later, once the list has it", async () => {
    fate.create = "late";
    await create("trip");
    expect(screen.messages()).toEqual(["ledgerWriteUnconfirmed"]);
    await reread();
    expect(writes).toEqual([]);
    land();
    await reread();
    expect(main()).toBe(INCLUDED);
    expect(screen.messages()).toEqual([
      "ledgerWriteUnconfirmed",
      "ledgerCreateFileSuccess",
    ]);
    // The user is no longer waiting for it.
    expect(screen.opened).toEqual([]);
    await reread();
    expect(writes).toEqual(["create trip.bean", "include trip.bean"]);
  });

  it("does so for a file in a folder the list does not show", async () => {
    fate.create = "late";
    await create("trips/rome");
    land();
    await reread();
    expect(main()).toBe('option "title" "x"\ninclude "trips/rome.bean"\n');
  });

  it("includes it when the same name is sent again", async () => {
    fate.create = "lost";
    readable = false;
    await create("trip");
    expect(main()).toBe(UNTOUCHED);
    readable = true;
    await create("trip");
    expect(main()).toBe(INCLUDED);
    expect(screen.messages()).toEqual([
      "ledgerWriteUnconfirmed",
      "ledgerCreateFileSuccess",
    ]);
    expect(screen.opened).toEqual(["trip.bean"]);
  });

  it("writes nothing until Files shows that ledger again", async () => {
    fate.create = "late";
    await create("trip");
    land();
    // The editor of main.bean, say.
    shown = false;
    await reread();
    shown = true;
    selected = "bob/taxes";
    await reread();
    expect(writes).toEqual(["create trip.bean"]);
    selected = BOOKS;
    await reread();
    expect(main()).toBe(INCLUDED);
    expect(main("bob/taxes")).toBe(UNTOUCHED);
  });

  it("does so once, however often the list is read meanwhile", async () => {
    fate.create = "late";
    await create("trip");
    land();
    for (let reads = 0; reads < 3; reads += 1) {
      onScreen = { getLedgerDirContent: listing(BOOKS) };
      screen.render();
    }
    await rest();
    expect(writes).toEqual(["create trip.bean", "include trip.bean"]);
    expect(screen.messages()).toEqual([
      "ledgerWriteUnconfirmed",
      "ledgerCreateFileSuccess",
    ]);
  });

  it("writes nothing when the user leaves Files during the look", async () => {
    fate.create = "late";
    await create("trip");
    land();
    onScreen = { getLedgerDirContent: listing(BOOKS) };
    screen.render();
    shown = false;
    await rest();
    expect(writes).toEqual(["create trip.bean"]);
    shown = true;
    await rest();
    expect(main()).toBe(INCLUDED);
  });

  it("does not add a file that a pattern loads", async () => {
    const text = 'include "tr*.bean"\n';
    outside("main.bean", text, "x", 0);
    fate.create = "lost";
    await create("trip");
    expect(main()).toBe(text);
    expect(screen.messages()).toEqual(["ledgerCreateFileSuccess"]);
  });

  it("keeps the new file from being deleted while it is included", async () => {
    fate.create = "late";
    await create("trip");
    land();
    let answer!: () => void;
    const held = new Promise<void>((resolve) => (answer = resolve));
    const { mutate } = client;
    client.mutate = async (options) => {
      await held;
      return mutate(options);
    };
    const canDelete = () => {
      const { renderItem, data } = find(
        screen.render().tree,
        "FlatList",
      )!.props;
      return data.map((item: Entry, index: number) => {
        const row = renderItem({ item, index }) as Node;
        return !(row.children[0] as Node).props.deleting;
      });
    };
    await reread();
    // main.bean, trip.bean
    expect(canDelete()).toEqual([true, false]);
    answer();
    await rest();
    client.mutate = mutate;
    expect(canDelete()).toEqual([true, true]);
  });
});

describe("a name that is there and not of this create", () => {
  const mine = "create trip.bean";
  const cases: [string, [string, string, number], string][] = [
    ["has something in it", ["x", mine, 0], "ledgerFileNameExists"],
    ["was made another way", ["", "Add trip", 0], "ledgerFileNameExists"],
    [
      "is an older file of this app",
      ["", mine, -10 * MINUTE],
      "ledgerCreateFileIncludeFailed",
    ],
  ];
  for (const [what, [text, message, ago], said] of cases) {
    it(`is not included when it ${what}`, async () => {
      // The list on screen is from before it.
      outside("trip.bean", text, message, Date.now() + ago);
      fate.create = "lost";
      await create("trip");
      await reread();
      expect(screen.messages()).toEqual([said]);
      expect(writes).toEqual([]);
    });
  }

  it("says that it exists, without a lost answer before", async () => {
    outside("trip.bean", "", mine, Date.now());
    await create("trip");
    expect(screen.messages()).toEqual(["ledgerFileNameExists"]);
    await reread();
    expect(writes).toEqual([]);
  });

  it("is reported when it was written to before Files could look", async () => {
    fate.create = "late";
    await create("trip");
    outside("trip.bean", "2026-12-25 * ...", "edit", Date.now());
    await reread();
    expect(writes).toEqual([]);
    expect(screen.messages()).toEqual([
      "ledgerWriteUnconfirmed",
      "ledgerCreateFileIncludeFailed",
    ]);
  });

  it("is not included when it was made long after, with Files not shown", async () => {
    fate.create = "late";
    await create("trip");
    shown = false;
    screen.render();
    outside("trip.bean", "", mine, Date.now() + 20 * MINUTE);
    shown = true;
    await reread();
    expect(writes).toEqual([]);
    expect(screen.messages()).toEqual([
      "ledgerWriteUnconfirmed",
      "ledgerCreateFileIncludeFailed",
    ]);
  });

  it("is left alone once the create can no longer land", async () => {
    const realNow = Date.now;
    fate.create = "late";
    await create("trip");
    try {
      Date.now = () => realNow() + 2 * MINUTE;
      await reread();
      outside("trip.bean", "", mine, Date.now());
      await reread();
    } finally {
      Date.now = realNow;
    }
    expect(writes).toEqual([]);
    expect(screen.messages()).toEqual(["ledgerWriteUnconfirmed"]);
  });
});

describe("New File with the switch off", () => {
  it("adds no include, at once, later or on the next try", async () => {
    fate.create = "lost";
    await create("trip", { include: false });
    await reread();
    expect(screen.messages()).toEqual(["ledgerWriteUnconfirmed"]);
    onScreen = { getLedgerDirContent: [] };
    await create("trip", { include: false });
    await reread();
    expect(screen.messages()).toEqual([
      "ledgerWriteUnconfirmed",
      "ledgerFileNameExists",
    ]);
    expect(writes).toEqual(["create trip.bean"]);
  });

  it("goes by the switch of the last try", async () => {
    fate.create = "lost";
    readable = false;
    await create("trip");
    readable = true;
    await create("trip", { include: false });
    await reread();
    expect(main()).toBe(UNTOUCHED);
    onScreen = { getLedgerDirContent: [] };
    await create("trip");
    expect(main()).toBe(INCLUDED);
  });
});

describe("New File when the include loses its answer", () => {
  it("knows that the include was written", async () => {
    fate.include = "lost";
    await create("trip");
    expect(main()).toBe(INCLUDED);
    expect(screen.messages()).toEqual(["ledgerCreateFileSuccess"]);
  });

  it("says so when it was not, and never leaves two", async () => {
    fate = { create: "lost", include: "late" };
    await create("trip");
    expect(screen.messages()).toEqual(["ledgerCreateFileIncludeFailed"]);
    land();
    await reread();
    expect(main()).toBe(INCLUDED);
    expect(
      await includes.includeInEntryPoint(client as never, BOOKS, "trip.bean"),
    ).toBe(true);
    expect(main()).toBe(INCLUDED);
  });
});
