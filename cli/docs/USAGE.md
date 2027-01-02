# Usage

The Beancount.io CLI installs one command: `bea`. New here? Start with the
[first-month tutorial](TUTORIAL.md), then use this guide as the contract.

```text
# Local — works on .bean files
bea init [DIRECTORY] --currency USD
bea import EXPORT [--config importers.py] [--into FILE] [--apply]
bea import EXPORT.csv --csv date=Date,amount=Amount,payee=Payee --account Assets:Checking [--rules rules.toml]
bea ingest identify|extract|archive --config ingest.py [PATH…]   # needs beangulp
bea price status|refresh | bea price [bean-price options…]     # latter needs beanprice; source defaults to the ledger
bea check | format | query "<BQL>"
bea list <type> | bea add <type>          # eleven directive types; add transactions --from PATH
bea report balance-sheet | income-statement | trial-balance | overview | holdings | register ACCOUNT | capital-gains
bea balance [ACCOUNT…]                    # trial balance pruned to matching subtrees

# Cloud — the beancount.io hosted service
bea cloud login | logout | status
bea cloud ledger list | create [--clone] | show | clone | delete
bea cloud git setup [--undo]              # self-hosted: Git signs in over HTTPS through bea

# CLI maintenance
bea upgrade [--check]
bea engine status
bea engine enable beangulp|beanprice
```

Everything outside `bea cloud` works on local files. Everything under `bea cloud` needs a session from `bea cloud login` or `BEA_TOKEN`.

## One install — no separate Beancount setup

Install `bea` from Homebrew or PyPI. Customers do **not** install Beancount,
Beanquery, or Fava themselves, and do not put `bean-*` tools on `PATH`. The
`bea` frontend never loads those libraries; local ledger work runs through a
managed engine environment that `bea` provisions.

| Channel | Provisioning | Offline reuse | Upgrade |
| --- | --- | --- | --- |
| Homebrew (`brew install bex-co/tap/bea`) | Frontend and engine virtualenvs are created during installation | Local commands use the keg-local engine with no further download | `bea upgrade` → `brew upgrade bea` refreshes both |
| PyPI (`uv tool install beancount-io` or pipx) | First local command that needs the engine downloads the hash-pinned combination (needs network and `uv` on `PATH`) | Later commands reuse `$XDG_DATA_HOME/bea/engine/<version>` (default `~/.local/share/bea/engine/…`) | `bea upgrade` upgrades the frontend and, when the version changed, provisions the matching engine and prunes superseded engine versions |

If first-use or upgrade provisioning fails, fix network/`uv` availability and
retry a local command such as `bea check` — do not `pip install beancount`.
A broken managed environment is discarded and rebuilt on the next successful
provision; global `bean-check` decoys on `PATH` are ignored. Commands started
together on a fresh install share one provision: the first builds the engine
under a lock file beside it (`<version>.lock`) and the rest wait and reuse it.
A build killed mid-install (closed terminal, `SIGTERM`) leaves a
`<version>.partial.<pid>` directory that the next provision removes. An engine
whose packages are present but damaged (a quarantined compiled extension, a
half-deleted package) cannot be repaired in place: `bea engine status` reports
it as damaged, and every local command exits 1 naming the engine directory —
remove it and rerun, and a fresh engine is provisioned.

`bea engine status` names the engine that local commands would actually use:
a `BEA_ENGINE_PYTHON` override, the provisioned managed engine, or a source
checkout's `cli/src` (development only). When none of those exists it reports
`not provisioned; provisions on first use`. `--json` carries the same answer as
`serving.tier` (`override`, `managed`, `checkout`, or `first-use`) and
`serving.location`. A managed or override interpreter is probed, with the result
in `usable`. An override is usable only when `bean-check`, `bean-doctor`,
`bean-example` and `treeify` beside it can run: a missing tool, a directory, or
a file without execute permission makes it unusable, naming each one. A failed
probe adds the reason in `unusable` for an override or
`damaged` for the managed engine. Status still exits **0**; inspect those fields
before relying on the engine. Checkout and first-use status omit these probe fields.

### Optional engine features (Beangulp / Beanprice)

Beangulp and Beanprice are **not** in the base engine or the frontend. Enable
them explicitly into the managed engine:

```bash norun
# Needs network once to download Beangulp/Beanprice into the managed engine.
# The system libmagic library is optional: only importers that call
# python-magic themselves need it.
bea engine status
bea engine enable beangulp    # ingest helpers
bea engine enable beanprice   # bean-price quote fetching
bea ingest identify|extract|archive --config ingest.py [PATH…]
bea price --no-cache -e USD:yahoo/AAPL   # fetch quotes (not bea add price)
```

Each enable installs a reviewed, hash-pinned lock (`engine-optional-*.lock` in
release artifacts) into the engine venv only. `bea import --csv` continues to
work without Beangulp. `bea add price` still records a supplied quote without
Beanprice. Licenses are recorded in the
[engine manifest](../src/cli/engine/manifest.json).
Customer ledger skills follow the same one-install boundary (m21).

## Global options

Global options come before the command.

| Option | Description |
|---|---|
| `--file / -f PATH` | Ledger entry file. Overrides `BEA_FILE` and cwd `main.bean` / `main.beancount`. |
| `--json` | Emit the JSON envelope on stdout and JSON errors on stderr. Implies `--no-input`. |
| `--no-input` | Never prompt. Missing confirmation or input fails with exit 2 instead of waiting. |
| `--strict` | Refuse partial answers even in a terminal; `--allow-errors` opts into them. |
| `--offline` | Never fetch, except an explicit `upgrade --check`: reuse cached managed prices and skip background update checks. Forwarded `price` quote fetching, `price refresh`, `engine enable`, `upgrade`, and every `bea cloud` command exit 2 instead of sending anything. Local engine commands reuse an available engine; if installation is needed, they exit 2 before starting it. Run once without `--offline` with network access to install the engine. |
| `--strict-prices` | Fail the load when a managed price source is stale, unavailable, or failed to refresh. |
| `--yes / -y` | Answer confirmations with yes. |
| `--debug` | Include exception tracebacks; JSON errors gain a `traceback` string. |
| `--show-completion` / `--install-completion` | Print or install shell completion. |
| `--shell NAME` | Select bash, zsh, fish, powershell or pwsh when generating completion. |
| `--version` | Print the version and exit; under `--json`, as the envelope. Makes no network call. |
| `-h / --help` | Show help. |

```bash
bea --file main.bean check
bea --json list transaction --limit 100
bea --shell zsh --show-completion
```

`--install-completion` adds the completion script to your shell's own files:

| Shell | What it writes |
|---|---|
| bash | `~/.bash_completions/bea.sh`, and a line in `~/.bashrc` that sources it |
| zsh | `~/.zfunc/_bea`, and a line in `.zshrc` that loads it; also a menu-selection `zstyle` when that file sets no `zstyle`. The `.zshrc` is the one in `$ZDOTDIR` when that is exported, otherwise `~/.zshrc` |
| fish | `$XDG_CONFIG_HOME/fish/completions/bea.fish`, or `~/.config/fish/completions/bea.fish` when that variable is unset or relative |
| powershell, pwsh | The script itself, at the end of the profile that shell reports as `$PROFILE` |

Installing again adds no second copy of a line. When bea cannot write `.zshrc`,
it exits **1** and prints the line to add.

It never changes PowerShell's execution policy. Under `Restricted` or
`AllSigned`, PowerShell does not load the profile, so bea names the policy and
prints the command that allows it, `Set-ExecutionPolicy RemoteSigned -Scope
CurrentUser`, for you to run or not.

### Choosing the ledger

Local commands resolve their target in this order:

1. `--file PATH`
2. `$BEA_FILE`
3. `./main.bean` in the working directory, or `./main.beancount` if `main.bean` is absent

If the resolved file does not exist, the command exits **2** and names those sources. Hosted targeting (`--ledger`) is not implemented yet.
Passing a directory also exits **2** with a hint to select its root ledger file.
Only `main.bean` and `main.beancount` are loaded without being named. When
the folder holds neither, the hint names the root `bea init --existing` would
find there instead: the one `.bean`/`.beancount` file that no other file
there includes, such as `--file household.beancount`. With several such files
it names them and asks for one. A folder whose ledger files a ledger nearby
includes, such as a `2026/` folder of month files, is part of that ledger:
the hint names the including root (`--file ../household.beancount`), never a
month file, and names every root when several include it. The search is the
bounded one writes use: the folder, the three above it and their immediate
subfolders, stopping at a folder that holds `.git`. `bea doctor <op> DIRECTORY`
gives the same hint. An encrypted ledger file there (`main.bean.gpg`,
`2025.beancount.asc`) counts too, and is named first. A hint never decrypts
one, so when other ledger files sit beside it, the hint names them all, says
that an encrypted one may include the others, and asks for the root. A read
that fails on a file without opens for the accounts it uses, other than
`main.bean` or `main.beancount`, names the encrypted ledger files in its folder
and the three above it for the same reason, and a plaintext ledger there that
includes an encrypted file. A refused write on such a file does too (see
[Adding directives](#adding-directives)). Running with no ledger in the
working directory suggests `bea init books` only when the folder holds no
ledger file at all, no
`main.bean` one directory down, and no ledger in the three folders above it
(stopping at `.git`). From an empty folder inside existing books, such as
their `documents` folder, the hint names those books' root instead, since new
books there would nest inside them.
Paths that use home-directory expansion accept `~/…` and existing `~user/…`
names. If that home directory cannot be determined, the command exits **2**
naming the supplied path and its option, argument, or environment variable.
Use a known home name or an explicit path; init and writes create nothing
for an unresolved home.
An empty path (`--file ''`, or any path option or argument such as `format -i ''`,
`--into ''`, `--from ''`, `init ''` or `price export -o ''`) exits **2** naming it
instead of meaning the working directory, so an unset variable in a script
never reformats, exports into or initializes the current folder.
A `main.bean` that is present but not a readable ledger — a broken symbolic
link or a directory — is still the working directory's choice: the command
exits **2** naming it (and a broken link's target) rather than falling back
to `main.beancount`.
An unreadable ledger exits **2**, naming the path and the source that selected
it. Choose a readable ledger or correct its permissions.
An `include` that reaches a file without read permission, a directory, or a
broken symbolic link also exits **2** on every command, `bea check` included,
in one line naming the include and the file that includes it; `--allow-errors`
does not skip it. An include that matches nothing stays an ordinary ledger
error. A glob include in plaintext source also exits **2** naming any
directory it needs to list but cannot read, rather than loading a partial
ledger; this applies to cached loads too. Unmatched directories and hidden directories the pattern skips do
not need read permission. `format` reports the same traversal failures in its
missing-include results (`--check` and `-i` fail; `--dry-run` keeps its usual
report-only status).
One file reached under two names (a symbolic or hard link, or another
letter case or Unicode form on a volume that ignores them) is loaded once, from
its first include, and each repeat is a `Duplicate include` ledger error naming
both names; `price export` copies it once and comments out the repeat.
A root ledger that is a symlink keeps the path you named, as `bean-check` does:
its relative `include` and `--into` paths resolve beside the link, not beside
the file it points to, and writes such as `add` land in that file through the
link. A layout whose includes sit only beside the target fails in both.
Hosted commands name ledgers as `owner/name`; local files are never implicitly
uploaded. Each segment must match the service's own rule (owner: letters,
digits, `.`, `-`, `_`, but not `.` or `..`; name: a lowercase ledger slug), so
`../account` or `alice/..` exits **2** before credentials, a prompt, or any
request. `init` creates its target from its own argument or global `--file`
and ignores `BEA_FILE`. `format` uses its positional paths first, then global
`--file` when no paths are given; it ignores `BEA_FILE` and cwd discovery.
Directories must be positional (`bea format -i DIR`); `--file` must name a file.
The delegated commands `doctor`, `example`, and `treeify` forward
their own arguments to upstream unchanged, so they ignore all three sources:
pass the ledger as upstream's positional argument, as in
`bea doctor lex main.bean`. `bea --file main.bean doctor lex` and
`BEA_FILE=main.bean bea doctor lex` exit **2** with upstream's
`Missing argument 'FILENAME'`.

### Non-interactive behavior

`--no-input` is implied whenever stdin is not a terminal, whenever `--json` is set, and when `CI` is truthy. In that mode nothing waits for a human. Questions are written to stderr, so a redirected or piped stdout carries only results — even with stderr closed (`2>&-`), when warnings and errors are dropped rather than written to stdout; when stderr is not a terminal either, nobody could see the question and the command fails with exit 2 as under `--no-input`. Import duplicate decisions still require `--duplicates`, and AI writes still require their own interactive permission:

```bash norun
# Needs hosted credentials; demonstrates the unattended refusal.
$ echo | bea cloud ledger delete alice/books
Error: Permanently delete ledger 'alice/books'? Refusing to ask — pass --yes to confirm without a prompt.
$ echo $?
2
```

### Output destinations

One rule covers every command that takes an output destination — `query -o`,
`format -o`, `ingest extract -o`, `treeify -o`, `price export --output`,
`example -o`: **a `bea` command never replaces a file it was not given.** A
destination is refused with exit **2**, before anything is written, when it

- is the ledger under read — the root file or anything it includes, in any
  spelling the downstream parser accepts (`-o X`, `-oX`, `--output X`,
  `--output=X`, boolean flags clustered in front such as `-qo X`, and
  treeify's abbreviations such as `--outp X`), through a symlink or a hard
  link — including the `-e/--existing` ledger `ingest extract` reads, or
- is another input of the same run: for `ingest extract`, a source document
  (named directly or found inside a source directory) or the ingest script
  itself, through a symlink or a hard link, or
- would become part of the ledger once written: a path that does not exist yet
  but that one of the ledger's `include` patterns matches — `-o txns/backup.bean`
  under `include "txns/*.bean"` — which the next load would read back as
  entries — for `price export`, the directory it creates as well as each file
  in it. The refusal names the path and the include; `--force` does not get
  past it, and another suffix or a directory no include reaches is fine, or
- would replace a file that did not come from this command: an existing
  `.bean`/`.beancount` file for `treeify -o` (named directly or reached
  through a symlink), and any pre-existing file at a path `price export`
  would write inside the destination directory.

When the input is an included file, the guard also checks nearby ledgers
that include it: `format txns/2026.bean -o txns/backup.bean` cannot add a
copy to a root's `include "txns/*.bean"`, and `bea --file books/invest.bean
price export` is refused when the root's `include "books/**/*.bean"` would
read its default `books/invest-export/`. Formatting stdin, `example -o`,
`treeify -o` and `ingest extract -o` check the working ledger selected by
`--file`, `BEA_FILE`, or the usual `main.bean` discovery, and also the books
around the destination, found as the hints find them: the destination
folder's root (its `main.bean`, its ledger files no other file there
includes, or the ledger nearby that includes them) and the root of the
nearest folder above that holds a ledger, searching three folders up and
stopping at one that holds `.git`. An encrypted root is not among them, since
its include patterns are not decrypted for a guard. So the include guard holds
when no ledger is selected: from a year folder (`2026/`) or beside a root with its own name
(`household.beancount` with `include "2026/*.bean"`), `example -o
2026/sample.bean` is refused like the same command with `--file`.

`bea init` follows the include rule for the ledger it creates, with exit
**4** (a conflict) instead of 2: a new ledger file that the working ledger or
the books around it (found the same way) would include is refused before
anything is created, naming the path, the include and the file that holds
it, with `bea init --existing ROOT` as the way to set up those books instead.
This holds for a directory or file target and for `--file`, whether or not
the folder exists yet: `bea init 2027` under `include "20*/*.bean"` is refused
before `2027/` is created.

bea reads the include lines of an encrypted ledger member (`.gpg`, or an
armored `.asc`) from its plaintext, decrypted in memory as described below, so
the files it includes count as ledger files in these preflight checks as
everywhere else. Output and explicitly configured load-cache paths beneath an
encrypted member's directory are still refused, since some of these checks run
before anything is decrypted; choose a destination outside that directory.
Encrypted files are left to Beancount's loader to decrypt and are skipped by
text scans. The loader decrypts them in place, also beside a managed price
include, a refused URL include, or a file the ledger includes twice, whose
loads otherwise read staged copies of the ledger's files; such a load points
the member's own include lines at those copies in memory only. When gpg cannot decrypt one (no `gpg` on `PATH`, or its key in
neither `gpg-agent` nor the keyring `GNUPGHOME` names), every command that
loads the ledger, `bea check` and `doctor` included, exits **2** in one line
naming the encrypted file, the file that includes it, and gpg's own reason,
instead of upstream's traceback. `doctor context` cannot inspect a location
inside an encrypted member; use a location in a plaintext ledger file instead.
`doctor roundtrip` prints every entry to scratch files beside the ledger, so it
refuses a ledger with an encrypted file, exit **2**, before decrypting it.
An entry the loader read from an encrypted member, an include or the root
itself (`--file main.bean.gpg`), is still written ledger content: to tell it
from a plugin's copy, bea decrypts the member in memory the way the loader does
(`gpg --batch --decrypt`, never to disk; nor does a load cache keep its
entries, see below). So `bea import` skips a row whose ID the encrypted file
holds, `add balance`, `add price` and `add close` answer "already recorded" for a directive it holds, and `list`
neither marks its entries `generated` nor drops them under `--on-disk`. Entries
and errors name the encrypted file and the line of its plaintext
(`main.bean.gpg:9`), `bea check` and its bean-check options included. bea
never writes into an encrypted member: `update` of an entry there and
`add`/`import --into` the file exit **2** naming it, and leave every file
byte-identical. Decrypt it, make the change, and encrypt it again, or write to a
plaintext file. A plaintext file an encrypted member includes, or an encrypted
root (`--file main.bean.gpg`) includes, is written like any other: `update` of
an entry there and `add`/`import --into` it are validated against the whole
ledger, the member included. A URL include inside an encrypted member is
refused at its line, naming the member, and `price status` lists it as
refused: move it to a plaintext ledger file. An encrypted root's relative
includes, `document` paths and `option "documents"` folders resolve beside it,
as an encrypted member's do, whatever folder `bea` runs from. Beancount itself
loads such a root as unnamed text, resolves them against the working directory
and reports the root's lines at `<string>`; bea, `check` and `doctor` included,
loads it under its own path. The optional `bea price` and `bea ingest`
forwarders run upstream programs, which load it Beancount's way; run those from
the root's folder.

A destination with a name longer than the filesystem allows is refused the
same way, exit **2** naming the flag, and so is such a `--file` or `--into`
path.
A refusal names the colliding path and leaves the destination byte-identical,
its file list included. `--force` is the only way past the second case
(`treeify -o`, `price export`, `example -o`); nothing gets past the first.
A destination the filesystem will not let the command write is a permission
failure, exit **3**, in text and under `--json` alike: `query -o`, `format -o`
and `treeify -o` refuse a read-only existing file rather than replacing it, and
a new file in a directory that is not writable or a path on a read-only file
system, naming the path and leaving everything as it was.
`price export` stages every file before any lands: a stop (SIGTERM, SIGHUP or
Ctrl-C) or a failed write while it stages, such as a full disk, leaves the
destination as it was, directories included, so the retry needs no `--force`.
`bea check --cache-filename` follows the first case as well: bean-check
deletes a cache file it cannot read, so a cache path that is the ledger or one
of its includes is refused before bean-check runs, with or without `--no-cache`.
The same holds for `BEANCOUNT_LOAD_CACHE_FILENAME` on every local command that
loads the ledger — `list`, `query`, `balance`, `report`, `price`, `doctor`,
`add`, `import` and the rest: a value that replaces the root or an include,
matches an include pattern once written, or falls under the encrypted-member
restriction above is refused with exit 2 before the loader starts. A cache path
outside these boundaries keeps working. An existing file there that is not a load cache
(a note, a CSV, anything that does not start with a pickle header), or that is
not a regular file at all (`/dev/null`, a FIFO), is refused the same way, under
either name, instead of being deleted, read or waited on.
bea's own default cache files under `$XDG_CACHE_HOME/bea` are never refused: a
directory, FIFO or link at the private load-cache path is removed before the
load. One that cannot be removed, such as a directory with files in it, is
left in place and the load runs uncached. A non-regular file in the
managed-price cache reads as missing.
`bea check --auto` (`-a`) always runs bean-check with `--no-cache`: the load
cache does not record which plugins produced it, so a load made with the auto
plugins is never stored for, or answered from, the cache other commands read.
The cache does not track attachments either, so every local read re-checks
them: when a `document` file appears or vanishes, or a `documents` directory
gains or loses a file, the next `check` or write sees it without a ledger file
being touched. Plugin code counts too: `bea` records where each plugin module
of a cached load resolved and the content of it and of every module the load
imported from outside the engine's own Python (its standard library, its
installed packages and `bea`'s runtime). So editing a plugin, a helper beside
the ledger or any module of a plugin package kept in its own folder on
`PYTHONPATH`, removing it, or running without the `PYTHONPATH` that found it
reloads instead of serving the old plugin's output; a load whose errors are
types a local plugin defined is not cached at all. So does what the plugins
read: every file a plugin opens for reading while it runs — payee rules in a
`rules.json`, or in a `rules.py` it runs by path, a rates CSV, a package's own
`settings.json` — is recorded by its content, so editing or removing one, or
creating one it tried to open, reloads too. A file the plugin only checks for
(`os.path.exists`) without opening, a folder it lists (`os.listdir`, `glob`),
so that a file added there or removed goes unseen, or a file a program it
starts reads, is not recorded; touch a ledger file after changing one.
The record also carries the load's local day: a plugin whose output depends
on today's date (`amortize_over`, `forecast`) would otherwise serve
yesterday's rows, so a cache written on an earlier day loads again.
A cached load written today that still matches the disk is served as before.
Nor does it record who loaded it: `bea` reads a ledger BOM-stripped and
NFC-normalized, Beancount's own tools read the bytes as they are. So `bea`'s
reads serve only a cache they wrote themselves and load again over one left by
`bean-check`, `bean-doctor` or an editor; those tools still read `bea`'s cache.
That cache is a full copy of the ledger, written once a load has taken a second.
A ledger with a managed price include keeps one too, beside it with a
`.managed` suffix, answered only while the ledger's files and the feed
revisions in use are unchanged.
A ledger with an encrypted member (`.gpg`, or an armored `.asc`) is never
cached, since the copy would hold that member's entries decrypted: every
load of it parses its files afresh, `bean-check`'s and `bean-doctor`'s under
`bea` included, wherever `BEANCOUNT_LOAD_CACHE_FILENAME` or
`bea check --cache-filename` point, and the next read removes the caches an
earlier version kept for it.
`bea` keeps it out of the ledger's directory: under `$XDG_CACHE_HOME/bea/load-cache`
(default `~/.cache/bea/load-cache`), a directory only its owner can enter
(`0700` on POSIX), one file per ledger file. So no read — `list`, `query`,
`balance`, `report`, `check`, `doctor` — adds a file beside a ledger, whatever
the umask, and a `.<name>.picklecache` already beside one (left by an earlier
version or by Beancount's own tools) is neither read nor removed; delete it
when you no longer run those tools there. A `BEANCOUNT_LOAD_CACHE_FILENAME` or
`bea check --cache-filename` you set is used exactly as Beancount defines it,
relative paths beside the ledger included, except for a ledger with an
encrypted member, which is not cached there either. The optional `bea price` and
`bea ingest` forwarders run upstream programs that place their own cache.
`price export` also plans the directories it needs: a file standing where the
export needs a directory (or a directory where it needs a file) is refused the
same way, and `--force` does not remove it. So is a plan that collides with
itself — one copied file landing where another copied file needs a directory.
The exceptions are both narrow: `ingest archive -o DIR` files source documents
into a directory tree rather than writing a ledger, so it keeps upstream's own
collision handling (exit 1 naming the document), and `example -o` reports its
existing destination as a conflict with exit **4**, the code it has always
documented. `query -o` and `format -o` overwrite an ordinary existing export
file by the usual CLI convention; only ledger files are protected there.
A device or FIFO destination is written through rather than replaced, so
`query -o /dev/null` discards the result, and `query -o /dev/stdout` (or
`/dev/fd/1`) prints it as `-o -` does. Any other descriptor `bea` holds —
`-o >(cmd)`, `-o /dev/fd/3` with `3>file`, `-o /dev/stderr` — receives the
result too, under `--json` as well; a closed one is refused naming `--output`.

## Exit codes

| Code | Category | Meaning |
|---|---|---|
| 0 | — | Success: the documented effect happened |
| 1 | `validation` | Ledger or validation error, and the catch-all for any other runtime failure |
| 2 | `usage` | Bad arguments, missing target, missing extra, or input needed under `--no-input` |
| 3 | `auth` | Authentication or permission failure, including a write to a read-only file system |
| 4 | `conflict` | Conflict, or a write whose outcome is unknown |

This write-outcome protection includes `init` and `price export`: if their
engine dies without an answer, exit 4 asks you to inspect the created files
before retrying. A confirmed success keeps its result across a later stop.

Exit 0 is a promise: the documented effect happened, and the run left the
ledger no worse than it found it — a write that exits 0 introduces no new
`bea check` error. A command that did nothing, or that wrote only part of
what it promised, exits nonzero and says what is missing, so a script or an
agent can branch on the status without re-checking the books.

A nonzero exit does not universally mean nothing changed:
`add transactions --partial` can write accepted rows, `format --in-place` over
several files can rewrite some before failing on one it cannot write, and
`cloud ledger create --clone` can create a ledger before cloning fails. Read
the operation result before retrying mutations. A clone failure carries the
confirmed ledger metadata in `error.result`, including `id`, `full_name`,
`ssh_url` (null when the deployment serves no Git over SSH), and `http_url`; use those to clone the existing ledger instead of
creating it again. Human output prints the ledger details before cloning.
An in-place formatter failure
reports completed replacements in `error.result.formatted`, failed files and
their reasons in `failed`, files already aligned in `unchanged`, and files it
never reached in `not_attempted`. Human output names the same outcomes. Once
any file was rewritten, the error message counts each outcome instead of
repeating the stopped file's "nothing was written". A
staging-cleanup failure after a replacement still lists that file as formatted.
These per-file outcomes require the engine's result; a lost engine response
cannot establish which writes finished. `--debug` includes any upstream traceback.

These five codes are the whole table. If the engine process dies on a signal —
an upstream crash, an out-of-memory kill — `bea` reports it as exit 1 with a
message naming the signal, rather than passing the shell's `128+N` convention
through as an undocumented status. Beancount's parser crashes this way on a
zero divisor in an amount expression, literal (`100/0`, `100 / 0`) or computed
(`120/(3-3)`), so when a load crashes, `bea check` and every read scan the
ledger's include closure and name that amount's `FILE:LINE` first in the
details; a write still exits 4. When every file was read and none divides by
zero, the details say so instead of suggesting a search for `/0`. A zero
divisor whose result feeds more arithmetic (`(30/0)*2`, `(1/0)+1`) is no crash: Beancount drops the entry that
holds it and reports CPython's `SystemError` at its line, which `bea check`
(without bean-check's own options), `--json check` and every read name as a
division by zero at that `FILE:LINE`, exit 1. The exceptions are the two signals that mean
the run was ended on purpose: `Ctrl-C` still exits 130 and a write to a closed
downstream pipe exits 141, both without a message. This includes deferred
warnings and update notices. A native command that fails without writing to
the closed stream keeps its own failure status; diagnostics to a separate,
live stderr remain available.
Bare `bea` keeps its usage/help exit **2**, including when its help cannot be
written to a closed diagnostic pipe.

In `--json` mode a failure writes nothing to stdout and one object to stderr:

```json
{
  "error": {
    "category": "validation",
    "message": "Ledger has 3 error(s). Pass --allow-errors to report anyway.",
    "exit_code": 1,
    "details": ["main.bean:1: Transaction does not balance: (2.50 USD)"]
  }
}
```

`request_id` is included when the backend supplied one; a text-mode error
prints it as a last `  Request ID: …` line, for support. `code` and `hint` are
the server's own `error.code` and `error.metadata.hint` when a cloud command's
refusal carried them, so an agent can branch on the code rather
than the sentence. `result` carries
the partial effects when the command wrote some of what it promised (the
`formatted` paths for `format`, the `written` rows for `add transactions`);
`ledger_warnings` carries loader errors a `--json` command tolerated before
failing anyway; `--debug` adds the `traceback` string.

Cloud commands map the server's HTTP status onto the same table, preserving a
readable message from a supported JSON error response and otherwise showing
`HTTP <status>`: `401`/`403` exit **3**, `400` exits **2**, `409` exits **4**, and
everything else — including `404`, rate limiting, and server errors — exits
**1**. A `CONFIGURATION_ERROR` (HTTP `503`: the deployment lacks something its
operator must set up, such as object storage or an AI key) also exits **1**, with
the server's sentence followed by its hint naming the variables to set, never
`Server error`; retrying will not help. A message
inside JSON can span lines. A write whose outcome the CLI cannot know (a timeout
mid-delete, or a gateway's `504` or Cloudflare's `520`, `522` or `524`) exits
**4** and says so rather than guessing. Cloudflare's `521` (connection refused)
and `523` (origin unreachable) instead exit **1** with `Could not reach the server`.
[Cloudflare's `522`](https://developers.cloudflare.com/support/troubleshooting/http-status-codes/cloudflare-5xx-errors/error-522/)
can occur during connection setup or while waiting for a request acknowledgment
on an established connection; its status alone cannot establish a write's outcome. A
write that never connected (a refused connection, a failed DNS lookup, a connect
timeout, or a proxy tunnel that was refused, dropped, or never answered) sent
nothing, so it exits **1** with `Could not reach the server (…)`, like a read.
Once the API request starts through an established tunnel, a lost answer still
leaves the write's outcome unknown and exits **4**.

An HTTP `401` asks you to replace the rejected credential: log in again for a
stored session, or correct or unset `BEA_TOKEN` when it supplies the credential.
An HTTP `403` asks you to check account and credential permissions; it does not
ask you to log in again. A missing or inaccessible ledger reported as `404`
keeps the server's not-found message.

A successful HTTP response that the generated parser cannot read exits **1**
with `Unexpected server response (HTTP 200).` (using the actual status code)
and preserves the request ID when supplied. This is a server-response error;
the CLI does not expose parser exceptions or the raw response body. On a write
(`cloud ledger create`, `cloud ledger delete`), an unreadable or empty success
most likely took effect, so it exits **4** instead and says the outcome is
unknown: check the current state before retrying.

bea does not follow redirects, so a credential never travels to another
origin, and a stored login is sent only to the server that issued it (see
"Cloud: authentication"). A `3xx` answer exits **1** with `Unexpected redirect (HTTP 302) to
<target>` (the target without its query string) and asks you to check that
`BEA_API_URL`, if set, uses `https://` and the right host, and that no proxy or
captive portal is answering for the API. It is not reported as a rejected
credential.

### `bea doctor` exit contract

`doctor` delegates to upstream `bean-doctor` but maps its diagnostics onto the
table above instead of forwarding exit **0** regardless. Valid ledgers print
upstream's output unchanged; these are the failure modes:

| Operation | Exits 1 when |
|---|---|
| `parse`, `lex` | The ledger has syntax errors (upstream's trace still prints) |
| `print-options` | The ledger or any file it includes does not parse; no default options are printed |
| `roundtrip` | The ledger or any file it includes does not parse (the trace prints without its congratulations), **or** the comparison reports `Entries differ!` — a valid ledger that does not survive upstream's own print/parse cycle. `roundtrip` exits **4** without running when `<stem>.roundtrip1<suffix>` or `.roundtrip2<suffix>` already exists beside the ledger (beside its target, for a symlinked ledger), since upstream would overwrite and then delete them. While it runs, those two files hold every entry in plain text, so a ledger with an encrypted file, the root or any file it includes, exits **2** naming that file, with nothing decrypted and nothing written. SIGTERM, SIGHUP and Ctrl-C remove the two files before `bea` exits with the signal's status |
| `linked`, `region` | The ledger or any file it includes does not parse, or an include matches no file, before anything prints, **or** the link or region matches no entries |
| `missing-open` | The ledger or any file it includes does not parse, or an include matches no file, before anything prints; **or** postings reference an inactive account, dated before its `open` or after its `close` (upstream's missing opens still print on stdout, and the inactive references on stderr, so the output can be appended to the ledger) |
| `directories` | Upstream reports an `ERROR:` line. With no `DIRS`, it checks the folders the root ledger's `option "documents"` names, resolved against the ledger's folder as Beancount resolves them, and names them on stderr first; it exits 1 without running when one of them does not exist or is not a folder, and exits **2** when the ledger sets no `option "documents"` (upstream would check nothing and exit 0) |

`context`, `display-context`, and `list-options` forward upstream's exit
unchanged. A nonzero upstream status is never rewritten.

Every operation that loads the ledger (all but `lex`, `parse` and
`list-options`) first exits 1, without running upstream, on a ledger `bea check`
rejects for a string that is not UTF-8 or a file saved as UTF-16 or UTF-32,
for a plugin that cannot be imported or fails while running, for a `custom`
with no values, or for a transaction booking cannot do the arithmetic for,
with check's own one-line message.
Upstream logs the first three and carries on, so its answer would describe a
ledger other than yours, and dies on the last with a bare `DivisionByZero` or
`InvalidOperation` traceback. A ledger
with only other errors (an unopened account, a failed balance) still runs.

Every operation reads a BOM-marked file, and NFC and NFD spellings of one
account, as the rest of `bea` does: such a ledger runs the same upstream
operation inside the helper instead of the stock executable (`roundtrip` always
runs there), so `print-options` shows its real options and `missing-open`
proposes no `open` for an account that is already open. `lex` then dumps the
tokens of the text as loaded — without the mark, account names in NFC.

A ledger with a [managed price include](#managed-price-includes) runs inside
the helper too, for every operation that loads it (all but `lex` and `parse`,
which read the named file alone): `region --conversion value` values a holding
from the feed as `balance` does, and `roundtrip` compares the entries with the
feed's prices among them. `--offline` and `--strict-prices` apply as they do
elsewhere. An unavailable source is a load error like any other, which only
`roundtrip` prints; pass `--strict-prices` to fail on one instead.

A directory where an operation expects its ledger file exits **2** before
upstream runs, with the same one-line message `--file DIRECTORY` gets
elsewhere: `bea doctor lex books` names `books` and suggests
`bea doctor lex books/main.bean`.

## Creating a ledger

```bash
# bea init books prompts for currency, history start date, and opening
# balance when run in a terminal; the unattended form below runs anywhere.
bea --no-input init books --currency EUR --date 2026-08-01 \
  --opening-balance "Assets:Checking 1000" \
  --opening-balance "Liabilities:CreditCard -50"
```

`--opening-balance` takes `ACCOUNT NUMBER` for an asset or liability account
the new ledger opens (`Assets:Checking`, `Assets:Savings`, `Assets:Cash`, and
`Liabilities:CreditCard` in the fixed chart). The amount is in the operating
currency; `ACCOUNT NUMBER CUR` is accepted when `CUR` is that `--currency`,
read the way `--currency` reads it (`eur` is `EUR`).
Any other value exits **2** before anything is created, naming its problem;
an unknown or non-asset/liability account lists the accounts it accepts.
`--preset blank@1` opens no accounts and so takes no `--opening-balance`: its
refusal says so and names the next step, creating the ledger without the flag
and opening the account with `bea add open`, or a chart that opens it.
For the same reason its success summary ends with a `bea add open` example
in the ledger's currency and opening day before it mentions `add transaction`
or `import`, both of which refuse an account that is not open.
The number keeps Beancount's sign: a card that owes 50 opens at `-50`. An
unsigned positive number on a `Liabilities:` account opens it in credit, which
counts toward net worth, so `init` writes it as given and notes the sign on
stderr (in `--json`, under `warnings`); an explicit `+50` is a deliberate
credit balance and gets no note.

### Setup presets and modules

`--preset` builds the chart from the setup catalog instead of the fixed one:
`personal@1` (the household default), `freelance@1`, `business@1`,
`portfolio@1`, `rental@1`, `shared-expenses@1`, `community@1`, or `blank@1`.
`--title` names the ledger and is accepted only with a preset. As in hosted
Create Ledger, it is at most 200 characters, with no line break or other
control character; one that breaks either rule, or holds a byte that is not
UTF-8, exits **2** before anything is created. A personal
ledger can also track investments, a rental property, or a side business in
the same books: repeat `--module` for each, and name the property with
`--property-name` (an ASCII account part such as `OakSt`; default `Property1`).

```bash
bea --no-input init books --preset personal@1 --currency USD --date 2026-01-01 \
  --module investments@1 \
  --module rental-property@1 --property-name OakSt \
  --module side-business@1
```

Every preset and module account opens with no currency constraint, as
hosted Create Ledger opens it: the operating currency neither converts amounts
nor refuses others, so a `12.00 EUR @ 1.10 USD` lunch or euro cash books in a
dollar `personal@1` ledger without editing an open.

`investments@1` opens `Assets:Brokerage` (booked FIFO), `Income:Dividends`,
`Income:Interest`, `Income:CapitalGains`, and `Expenses:Brokerage:Fees`.
`rental-property@1` opens `Income:Rent:<Name>`, `Liabilities:Deposits:<Name>`, and `Expenses:Rental:<Name>:` `Repairs`,
`Insurance`, `Management`, and `Other`. `side-business@1` opens
`Assets:Business:Bank`, `Income:Business:Services`, and `Expenses:Business:`
`Software`, `Supplies`, `Travel`, and `Fees`. The order of `--module` flags
never changes the file, and `--opening-balance` may name a module's asset or
liability account. A module without `--preset personal@1`, an unknown or
repeated module, or `--property-name` without `rental-property@1` exits **2**
before anything is created; keep a company, a club, or money shared with
others in its own ledger. `bea cloud ledger create` takes the same
`--preset`, `--title`, `--module`, and `--property-name` options, plus
`--currency` and `--date`, checks them as `init` does before signing in, and
sends them to the server as `setup`. Without
`--date` it sends today's local date, as `init` does, so the accounts never
open on the server's UTC date, which in the evening across the Americas is
already tomorrow.

These are alternative ways to create a new ledger. `init` never overwrites an
existing file, and never adds a ledger to existing books: a new file one of
their `include` patterns would load exits **4** (see [Output
destinations](#output-destinations)), and so does a `main.bean` or
`main.beancount` that cwd discovery would read in place of a root already in
that folder (`main.beancount`, a root with its own name such as
`household.beancount`, an encrypted one such as `main.bean.gpg`, or the ledger
nearby that includes the folder's files). Both refusals name the root and
`bea init --existing ROOT`. A folder that holds no ledger file, such as the books' `documents/`, is not refused.
Pass a directory (creates `main.bean`) or a `.bean`/`.beancount`
path. An existing directory is a directory target even when its name ends in
`.bean` or `.beancount`. The global `--file` can also name the new file, but use
either that argument or `--file`, not both. To backfill before the chosen date, edit the
relevant account opens and ensure the opening balances still describe that
history. `--file` must name a ledger file: an existing directory exits **2**
with suggestions to pass it to `bea init DIR` or use `--file DIR/main.bean`.
Without `--preset`, the asset and liability accounts are opened for the chosen currency
only; the income, expense and equity categories take any currency, so a
foreign charge such as `Expenses:Dining 45 USD @ 0.90 EUR` books in the EUR
ledger above without editing an open. To hold another currency in an account,
add it to that account's open line (`2026-08-01 open Assets:Checking EUR,USD`): `bea add open`
refuses an account that is already open, and a refused posting names the open
to edit. New ledger files are
private by default (`0600` on POSIX: readable and writable only by their owner).
For group-readable books, explicitly run `chmod 640 books/main.bean` after
creation. Subsequent add/import/format writes preserve the file's permissions:
its mode, group, ACL entries, extended attributes and user file flags such as
`nodump`. A group the writing user cannot assign refuses the write with exit
**3** instead of silently changing who can read the ledger. So does a ledger
file with another hard link: the validated copy replaces the name being
written, which would leave the other name holding the old ledger. Use a
symbolic link for a second name instead; writes land in the real file.
`BEA_FILE` does not redirect
`init`; while it is set, the printed next steps name the new ledger with
`--file`, because a bare `bea` would open the one `BEA_FILE` points at.
The check, purchase and import hints also use `--file` for a custom filename
such as `ledger.beancount`; a directory's `main.bean` uses the printed `cd`
before the plain `bea` commands.
Without a terminal, `--currency` is required and the date defaults to
today. Interactively, choose the earliest date you intend to record. Use
`--date` when importing older history; opening balances must be as of the start of that
date. `bea import` takes that day's rows as new, and holds back older ones the
opening balance already counts
([below](#start-a-new-year-in-its-own-file)).
An inactive-account error shows the account's opening/closing date and file
location so you can correct the date without creating another open directive.
Invalid answers re-prompt the current question while keeping earlier answers.
Invalid command-line options still fail with exit **2**.
Opening balances, `add price --amount` and custom `number:`/`amount:` values
accept finite decimal notation with ASCII digits and an optional sign and
decimal point. A leading typographic minus (U+2212, `−250`), which looks the
same as `-`, is read as `-`. Comma grouping in threes (`1,000.00`, `65,432.10`) is accepted
for these values, as it is for `add balance` and `--posting`; numbers are
written without the commas. Other comma placements (`1,50`, `12,34,567`) are
refused naming the thousands separators, and so is a lone zero before the
comma (`0,250`), which groups no thousands: write `0.250`. Grouping in threes
with a no-break space (U+00A0), narrow no-break space (U+202F, the French
group separator), thin space (U+2009) or an apostrophe (`1'250.00`, the Swiss separator, also as
U+2019 `’` after smart punctuation) is read the same way, as `bea import`
reads it; the rules are under amount notation below. A well-grouped number refused for
something else (`$1,500.00`, `1,500.5.5`) gets the general notation message,
and a comma after a posting or balance amount (`1,000.00 USD,`) is named as
text that is not part of it.
Exponents, underscores, and non-ASCII digits are refused before anything is
written.

The personal template opens checking, savings, cash, credit card, salary,
interest, groceries, dining, rent, transport, utilities, fees, uncategorized
expenses (`Expenses:Uncategorized`), and opening equity accounts. Opening
balances use that currency and balance against
`Equity:OpeningBalances`; credit card debt is negative. Add other accounts with
`bea add open` before posting to them.

`init --agent-files` also writes `AGENTS.md` beside the ledger (its root file, operating
currency, opened accounts, and the rule to propose before writing and run
`bea check` after) and a one-line `CLAUDE.md` that imports it, so a coding agent
opening the folder finds the conventions. It is opt-in, and a file that already
exists is never replaced: an existing `AGENTS.md` is left alone and `CLAUDE.md` is
then not written; an existing `CLAUDE.md` is kept. A name that holds a dangling
symbolic link or a folder is never followed or replaced either: the note says
what it is and how to clear it (restore the link's target, or remove the entry
and run `bea init --existing ROOT`; for `CLAUDE.md` beside an `AGENTS.md`, add the
bridge yourself). In JSON mode `data.agent_files` says `created`, `kept` or
`skipped` for each file, or `broken-link` or `not-a-file` for such a name. The pair is written whole or
not at all: when the filesystem refuses either file (a full disk, a file-size
limit), no part of it is left behind, an `AGENTS.md` written before a refused
`CLAUDE.md` included. The new ledger stays; the command exits **1**, names
the file that could not be written, and gives `bea init --existing ROOT` to
write the pair later; `error.result` holds the
created ledger with `agent_files` marking that file `failed` and the other
`skipped`. A folder that refuses the write for permission, or sits on a
read-only file system, exits **3**.

Currency symbols follow Beancount syntax, including custom and crypto symbols;
the CLI does not check an ISO currency registry. `init --currency US` is valid
syntax, but emits a typo warning because the symbol is not three uppercase
letters. The warning appears on stderr, or in `data.warnings` in JSON mode.
Lowercase input such as `usd` is normalized to `USD`. Single-letter symbols
such as `F` and internal punctuation such as `NT.TO` or `X_USD` work. A symbol
ending in punctuation, including `_`, is refused with exit **2** before init
creates a directory or ledger.

### A ledger `bea` did not create

`init` never overwrites a ledger. For books you already keep, `init --existing`
reads the ledger as it is and writes only the agent files beside its root. It
loads the ledger, which [runs its plugins](#checking-formatting-querying)
without asking first, so use it only on books you trust:

```bash
bea init --existing .                      # a folder: main.bean, main.beancount, or its one root file
bea init --existing main.bean              # or name the root outright
bea --file main.bean init --existing       # the same; both files written above are kept
```

A folder is searched like every other command searches the working directory
(`main.bean`, then `main.beancount`), then for its one `.bean`/`.beancount`
file that no other file there includes. With several such files it exits
**2** and asks for the root; it never guesses. A file or folder that is part
of a larger ledger, such as a per-month file whose accounts and options a
root nearby provides, exits **2** and writes nothing, naming that root and
the command that describes the whole ledger:
`01.beancount is included by …/household.beancount, the root of the ledger.`
`Run bea init --existing …/household.beancount to describe the whole ledger.`
With several such roots it names them all. A working ledger that a forecast
or Fava overlay includes is still a root of its own.

An encrypted ledger file (`main.bean.gpg`, or an armored `main.bean.asc`) can
be that root. `init --existing` decrypts it in memory to describe the ledger,
so it also reads which files it includes: in a folder that holds
`main.bean.gpg` and the `2025.bean` it includes, `.` describes `main.bean.gpg`,
and naming `2025.bean` is refused with the root's name. It looks at the
encrypted ledger files in the folder and in the three above it, stopping at
one that holds `.git`. When gpg cannot decrypt one of them and no other root
includes the file, it says so with gpg's reason, exits **2** and writes
nothing. A `main.bean` or `main.beancount` that opens every account it uses is
described without opening an encrypted file beside it, such as its own backup.

Options that only shape a new ledger (`--currency`, `--date`,
`--opening-balance`, `--preset`, `--title`, `--module`, `--property-name`) exit
**2** with `--existing`.

The `AGENTS.md` it writes describes that ledger: its root and included files,
that new entries go into the root unless a write names an included file with
`--into`, its operating currencies and open accounts, its plugins, the
check command, and whether the check passed when the file was written (a
change must not add an error it did not have). The engine never imports from
the working directory by itself, so a plugin whose module sits in the ledger's
folder loads only when a ledger file in that folder sets
`option "insert_pythonpath" "TRUE"`, or through `PYTHONPATH`. With the option,
the check command is the usual `bea --file ROOT check`. Without it, the command
reads `PYTHONPATH=. bea --file ROOT check`, which runs that folder's Python
code as you, and in which any Python file there can stand in for a library
module of the same name. When such a plugin did not load, the baseline was
never measured, so `AGENTS.md` says to run the check before the first change
instead.

`AGENTS.md` is plain text that is kept, and usually committed, beside the
ledger, so neither it nor the command's output, `--json` included, repeats what
only an encrypted file (`.gpg`, or an armored `.asc`) declares. An open account,
an operating currency or, in an encrypted root, a plugin is listed when a
plaintext file declares it too, and is counted otherwise, with the query that
lists every open account. An encrypted include is named and marked
`(encrypted)`; a file outside the ledger's folder that only an encrypted file
names is counted. An error in a ledger that holds an encrypted file keeps its
`file:line`, and its text too when it is a syntax error or an include of a
plaintext file; any other can quote an encrypted entry or a balance that counts
one, and `bea check` shows it. When such a ledger cannot be loaded, the refusal
sends you to `bea check` for the reason, unless gpg could not decrypt a file.
bea never writes into an encrypted file, so `AGENTS.md` sends new entries, and
the import rules an agent keeps, to a plaintext file: with an encrypted root, an
include named with `--into`. When no plaintext file is listed, it says that no
write has a destination yet.

It then lists what needs attention before an agent works on the ledger, each
item at its `file:line` with one next step:

- a plugin under `beancount.` that this Beancount does not ship (Beancount 2
  plugins Beancount 3 dropped): remove or replace the line. When bea bundles
  a drop-in replacement, the step names it instead: `beancount.plugins.forecast`
  becomes `plugin "fava.plugins.forecast"`, and `bea check` and every other
  read name the same line;
- a plugin module in the ledger's folder that was not found: run bea there with
  `PYTHONPATH=.` (`bea check` and every other read name the same module, and the
  `option "insert_pythonpath" "TRUE"` alternative, on the plugin's line). That
  runs the folder's Python code as you, so read it first if the books are not
  yours;
- a plugin whose module was found but failed to import (`plugin-import-failed`),
  for example because it imports a package the managed engine does not include:
  the item gives the import's own error, which `PYTHONPATH` does not change;
- a plugin from a package the managed engine does not include: no `bea`
  command installs third-party packages, so the plugin does not run under
  bea while the rest of the ledger loads;
- a plugin that imports but fails while running;
- an option this Beancount does not know (a Beancount 2 option removed or
  renamed in Beancount 3);
- an included file that uses a root the root file renames
  (`option "name_assets" "Activa"`): Beancount applies `name_*` options per
  file, so the step gives the lines to repeat at the top of that file;
- every other error, the first five shown, with the check command for all.

Nothing else changes: no ledger file is written, an existing `AGENTS.md` or
`CLAUDE.md` is kept byte for byte (as with `--agent-files`), and no Git
repository is created or staged. When the filesystem refuses either agent
file, neither is left behind (as with `--agent-files`) and the command exits
**1** with `Cannot write PATH (reason); nothing was written.` (**3** for a
permission refusal or a read-only file system), so a retry writes both. Claude Code reads `CLAUDE.md`, not
`AGENTS.md`, so when an `AGENTS.md` is kept and no `CLAUDE.md` exists, the
note says what to add: a `CLAUDE.md` containing exactly `@AGENTS.md`. A
`CLAUDE.md` that exists but does not import `AGENTS.md` is named the same way.
`bea doctor guidance ROOT` checks the folder later, warning about either case,
about a missing `AGENTS.md`, and about either name holding a dangling link or a
folder (with the same step `init` gives for it); it writes nothing and exits **0**. A ledger
with errors still gets its files; the command says how many errors it loads
with and exits **0**. In JSON mode
`data` holds the `root` and `root_encrypted`, `files` and those of them that are
encrypted (`encrypted_files`), `operating_currencies`, `open_accounts`,
`unlisted` (how many `files`, `operating_currencies`, `open_accounts` and
`plugins` only an encrypted file declares), `plugins` (each with its `name`,
`null` when only an encrypted root gives it, its `file` and `line`, `loaded`, `source`:
`beancount`, `beside-ledger` or `package`, `needs_pythonpath`, whether a module
beside the ledger loads only through `PYTHONPATH`, `import_cause`, why a module that
was found failed to import or `null`, and `replacement`, the bundled
plugin to use instead or `null`), `errors` (each with `file`,
`line`, `message`, `option` when it is an option Beancount does not
know, and `root_options`, the `option "name_*"` lines an included file must
repeat, on its first account under a renamed root), `attention` (each item's
`kind`, `location`, `subject`, `message` and `next`), and `agent_files`.

## Checking, formatting, querying

```bash
# Parse, validate and realize the ledger
bea check

# Under --json, check emits bea's envelope and refuses bean-check-only
# flags such as -v / --auto (drop --json to use those native options).

# Format to stdout, or rewrite the files with --in-place / -i
bea format main.bean               # formatted text on stdout; the file is untouched
bea format main.bean -o clean.bean # or to a file of your choosing
bea format -i main.bean            # rewrite it
cat main.bean | bea format         # or read stdin; 'bea format -' says so outright
bea format -i .                    # rewrite every .bean/.beancount file under a directory
bea format . --dry-run             # write nothing; list the files that would change
bea format . --check               # CI/pre-commit gate: alignment, parseable files, complete includes

# Upstream's own diagnostics and generators; a location is [FILE:]LINENO
bea doctor context main.bean main.bean:22   # the entry at that line, as an include spells it
bea doctor context main.bean 22             # a bare line number means the root file
bea example --seed 1 -o example.beancount
bea query "SELECT account, sum(position) GROUP BY account ORDER BY account" > balances.txt
bea treeify < balances.txt                  # the account column drawn as a tree

# Run a BQL query and print a table; omit the query for the interactive shell
bea query "SELECT account, sum(position) GROUP BY account"
bea query "PRINT"          # parseable directives, not a table
bea query                  # needs a terminal; exits 2 without one
```

Loading a ledger runs its plugins, as `bean-check` does: `bea check` and every
other command that loads the ledger execute the Python its `plugin` lines name.
With `option "insert_pythonpath" "TRUE"` in the root or any included file, that
includes modules shipped beside the ledger. Do not check an untrusted ledger on
a machine you trust: use a disposable container or virtual machine without your
credentials. In CI, do not check a fork's ledger under `pull_request_target` or
in a job that holds secrets; see
[Check a ledger with GitHub Actions](examples/ledger-check.md#ledgers-you-do-not-trust).

The same holds for a ledger you share. Anyone with write access can add a
plugin by Git push or file upload, and it runs on your computer, as you, the
next time you check or query your copy. Give write access only to people you
would let run code on your machine, and after a pull, before you run `bea` or
`bean-check`, review new `plugin` and `insert_pythonpath` lines and any new or
changed Python file, not only the plugins: with `PYTHONPATH=.`, a `json.py` in
the folder that no ledger file names is imported too.

`bea check` reports a `plugin` line that cannot be imported as `FILE:LINE:
Cannot import plugin "NAME": CAUSE` followed by the next step. That step is
to check the spelling and the installation, unless the missing module is a
`NAME.py` or `NAME/__init__.py` in the ledger's folder: bea does not import
from there, so the line says so and names both fixes, adding
`option "insert_pythonpath" "TRUE"` to that file or running bea with
`PYTHONPATH` set to the folder. It reports a plugin that raises while running
as `FILE:LINE: Plugin "NAME" failed while running: CAUSE` (with the
`plugin "NAME" "CONFIG"` form named when the plugin needs a configuration
string) — the lines `--json check` and every other read give — instead of
bean-check's traceback at `<load>:0`, and exits **1**. With no bean-check options the
ledger's other load errors are listed beside it; with options such as `-v` or
`--auto`, which can change those, only the plugin failures are.
Beancount asks a plugin for errors with a `source` (a file and a line), a
`message` and the `entry` they are about. bean-check ends in a traceback on an
error without one of them, such as a plain string, and prints none of the
errors after it. bea reports such an error like any other, with the ledger's
other errors, and `--allow-errors` applies to it: at its line, or that of the
entry it names; and when it has neither, as `FILE:LINE: Plugin "NAME" reports:
MESSAGE` at the `plugin` line that returned it.
When a plugin refuses what a write adds or edits, the refusal names it, one of
your own beside the ledger included: `The ledger's plugin
beancount.plugins.onecommodity reports this error.` under an error in the new
entry, and `The proposed append (not written) triggers this error from plugin
NAME.` (`change` for an update) under one at a line already in the ledger.
An error Beancount reports itself, such as a transaction that does not balance,
names no plugin.
Under `beancount.plugins.noduplicates`, alone or through `pedantic`, a second
identical transaction is refused with where the first one is: `first entered at
FILE:LINE` for one in the ledger, `the same as row 1 of this import` (`of this
batch` for `add transactions`) for another row. That plugin does not compare
metadata, so to keep both, give one of them another description.
A plugin that calls `sys.exit()` also fails with exit **1**, including exits
0 and 7 or an argument parser rejecting its configuration. The failure names
the plugin, its `SystemExit` value, and what it printed. This stops the load
on reads and writes, including doctor, native-source queries, `--debug`, and
`--allow-errors`; the plugin did not finish transforming the ledger. A write
the plugin exits on, even only for the entry the write adds, is refused as a
new error is: `The change would leave the ledger invalid; nothing was
written.` (`Import would leave the ledger invalid; …` for `import`), with the
failure at the ledger's own `plugin` line. An encrypted root
(`--file main.bean.gpg`) is named at its `plugin` line too, found in its
plaintext decrypted in memory, never on disk.
A transaction Beancount's booking cannot do the arithmetic for — zero units
at a total cost (`0 HOOL {{310 USD}}`), units elided beside a zero cost or
price (`HOOL {0 USD}`, `EUR @ 0 USD`), or an amount it must infer wider than
the 28 significant digits it keeps — is reported the same way, as `FILE:LINE:
Beancount cannot book this transaction: …`, where bean-check raises an
uncaught error; every other read reports it at that line too, and leaves
that transaction out.
A `custom` directive with no values (`custom "reminder"`) is reported the same
way, once per directive and in the file that holds it: `FILE:LINE: custom
"reminder" has no values, which Beancount's pad plugin cannot read; give it a
value (custom "reminder" "text") or delete the line.` bean-check instead
reports the pad plugin's traceback at `<load>:0` and, since no `pad` was
applied, fails every balance a pad covers. bea applies the pads, so those
balances, and every read with `--allow-errors`, are as the pads make them.
`bea --debug check` keeps bean-check's traceback for ordinary exceptions;
a terminating plugin is refused before bean-check can run it again.
Metadata named `filename` or `lineno`, on a directive, a posting or in a
`pushmeta`, is an error at its line under every option, `--debug` included:
`Metadata key 'filename' is reserved for Beancount's source location; choose
another key.` It is added to the ledger's other errors, never in place of
them: with bean-check's own options (`-C`, `-v`, its `--json`) bean-check
still reports the rest, and the key joins its list.
Beancount writes such a value over the entry's location without a word, so
every read would place the entry in a file that does not exist. Reads keep the
real location; rename the key, for example to `receipt:` or `statement:`.
An `include` that matches no file is reported at the line that wrote it, with
the path it was matched against: `FILE:LINE: include "PATTERN" matches no file
(looked for PATH)`. A relative pattern is matched in the including file's
directory, not the root ledger's or the working directory. Every read and
`--json check` report it this way; plain `bea check` does too, beside the
ledger's other load errors. With bean-check's own options (`-v`, `--auto`, its
`--json`), the output stays bean-check's: `<load>:0: File glob "PATTERN" does
not match any files`.
Beancount matches a relative include by globbing it joined to the including
file's folder, which it does not escape. In a folder named `Books [2026]`
(or any folder below one), `[2026]` reads as a character class that matches
`Books 2` and never the folder itself, so no relative include in a file there
can match, in bea or stock bean-check alike. Such an include is reported as
`FILE:LINE: include "PATTERN" cannot match: Beancount reads "[2026]" in the
folder PATH as a glob pattern, …`, naming the folder rather than a file that
is plainly there: rename the folder without `[` and `]`. A pattern that holds
a `[...]` while a file by its literal name exists is told the escaped spelling
that names it (`include "2024 [[]old].bean"`). `bea format` lists either as an
`unmatchable include:` (under `--json`, a `missing` entry with a `cause`), and
`init --existing` and `doctor` name it the same way.
When the including file's folder is reached through a symlink, Beancount's glob
follows a `..` in the include through that link, to the folder above the one it
points at, and only a match there is read back by the name the include spells.
So `include "../x.bean"` in `link/main.bean` misses an `x.bean` that sits only
beside `link`, in bea and stock bean-check alike. Such an include is reported as
`FILE:LINE: include "PATTERN" cannot match: Beancount follows ".." through the
link LINK, so it looks in FOLDER, not in PARENT where PATH is`, with an absolute
include that loads the file. Moving the file to where the glob looks does not
help: the match is read back beside the link and found missing.
Beancount joins an include or `document` path to its file's folder with the
system's own path rules, so a ledger written on Windows as `include
"txns\\2026.bean"` matches no file on macOS or Linux, where `\` is no
folder separator; a single `\` is an escape on every system (`"txns\2027.bean"`
reads as `txns2027.bean`, `"txns\new.bean"` holds a line break). The include
is quoted as its line writes it, and when the same path with `/` loads a file
it is reported as `FILE:LINE: include "PATTERN" cannot match: "\" is a folder
separator only on Windows, …`, with the line that loads it on every system
(`include "txns/2026.bean"`); otherwise the miss says how Beancount read the
`\`. A `document` whose file exists under its `/` spelling is told that
spelling the same way, plain `bea check` included. An `option "documents"`
value written with `\` is told the option to write instead (`option
"documents" "docs/2026"`), with the folder to create only when that `/`
spelling names none: the folder Beancount read, with a `\` in its name, is
never advised, since creating it hides every document in the one meant.
`doctor directories` says the same. An `add document --filename` typed with
`\` whose `/` spelling names the file, and an `--into` typed with `\` that the
root does not include, are refused with exit 2 and given that `/` spelling,
never an include that holds a `\`. `bea format`, `init --existing` and
`doctor` name such an include as they name the other causes.
The same glob can reach another folder's files: `Books*` matches itself and
also `Books-old` beside it (`Books?` matches `Books1`, `Books [2026]` matches
`Books 2`), so `include "accounts.bean"` in `Books*/main.bean` also matches
`Books-old/accounts.bean`, which stock bean-check loads without a word. bea
leaves such a file out of every read and write and reports it at the include
that reached it, on every command, `bea check` included, whatever bean-check
options it is given: `FILE:LINE: include "PATTERN" reaches PATH, outside
FOLDER: Beancount reads the folder name "Books*" as a glob pattern that also
matches "Books-old", …`. Rename the folder without `*`, `?`, `[` or `]`.
`--into` a file reached that way is refused, and a new `--into` file is taken
in only from the folder the includer is in; `bea format` leaves such files
alone.
A file loaded a second time is reported the same way, at the include that
loaded it again, naming where it was first included: `FILE:LINE: include
"PATTERN" loads PATH, already included at FIRST:LINE`. An include that leads
back to a file still being loaded (the file itself, or one of the files that
included it) is an include cycle: `FILE:LINE: include "PATTERN" leads back to
PATH, which includes this file (an include cycle)`. Remove that include line.
With bean-check's own options, the output stays `<load>:0: Duplicate filename
parsed: "PATH"`.
Beancount counts one error for each include behind such a message, so year
files that each include a shared `accounts.bean` are one error apiece, each
reported once at that file's own include line.
A `pushtag` or `pushmeta` its file never closes is reported at that push, with
the directive that closes it: `FILE:LINE: Unbalanced metadata key 'trip';
leftover metadata 'Berlin'. Close it with `popmeta trip:` after the last entry
it should cover.` An unclosed tag names `poptag #TAG` the same way. A pop
closes the latest push of its name, so a name pushed more often than popped is
reported at the earliest push left open, and any other push of it still open
is named after it. Every read, `--json check`, `bea init --existing` and plain
`bea check` report it this way. With bean-check's own options, the output stays
bean-check's, at line 0 of the file.
Three more errors Beancount reports at no line are named at the line behind
them, on the same surfaces and with the same exception for bean-check's own
options. An `option "documents"` folder that does not exist (Git keeps no
empty folder, so a fresh clone lacks one until a file is in it) is reported at
that option: `main.bean:4: Document root 'PATH' does not exist. Create the
folder (mkdir -p PATH), or correct or remove this option.` A file in such a
folder whose dated name is no date is reported at the option too, by its path
from the ledger's folder: `main.bean:4: Invalid date on document file
'statements/Assets/Savings/2026-02-30.stmt.pdf': day is out of range for
month`. A zero balance that the `check_closing` plugin asserts on the day after
a posting marked `closing: TRUE`, which bean-check reports at
`<check_closing>:0`, is reported at that posting, saying so: `FILE:LINE: Balance
failed for 'Assets:OldBank': … This posting's closing: TRUE makes plugin
check_closing assert a zero balance on 2026-02-02, the next day.`

`bea check` loads the ledger once in its helper, which applies bean-check's own
validations. With no bean-check options, a ledger that passes is answered from
that load, so each plugin runs once. A ledger with errors, or a run with
options, also goes through native bean-check, which loads it again so that its
errors print in bean-check's own form; plugins run twice there. That load skips
the shared load cache (`--no-cache`, unless you name a `--cache-filename`): a
cached load lacks bean-check's own data-type checks, so a slow ledger passed
that bean-check rejects.

`bea treeify` reads account names with Beancount's own grammar unless `-r`, `-F`
or `-A` chooses another pattern, so a component with an accented or CJK
character (`Assets:Bank:Épargne`, `Assets:B银行`) is drawn in the tree like any
other. Upstream's default pattern, the one `--help` prints, takes ASCII only
and left those rows flat between the branches.

`bea doctor region` and `bea doctor linked` number their balance tree from the
amounts in scope, so a `5.50 USD` region reads `5.50 USD` in a ledger whose other
amounts are whole numbers — upstream formats that tree with the whole ledger's
display context, which rounded it to `6 USD` while the `Net Income` line below
said `-5.50 USD`. The tree and `Net Income` now agree in both directions:
a whole-number scope shows no trailing zeros either.

`bea doctor context`, `linked` and `region` take a location such as
`txns/jan.bean:4` — the spelling the ledger's own `include` uses. Upstream
resolves that filename against the working directory, so `bea` first resolves it
against the root ledger's directory when the working directory has no such file.
A location that already resolves, and an absolute one, are passed through
untouched.

`bea example` exits 2 before generating when its date range is inverted,
shorter than 31 days, starts before 1970-01-01 or spans more than 100 years
(a longer span ran for minutes, then failed upstream); a missing `--date-begin` or `--date-end` takes
upstream's default (January 1 two years back, and today) for that check.
Both dates must be written `YYYY-MM-DD`; any other spelling (`2026/03/01`,
`March 1 2026`) exits 2 as well, since the range could not be checked.
It exits 1 when the history `bean-example` generated fails upstream's own
validation — a range that starts mid-year and crosses January 1 does, as does
a `--date-birth` after the begin year's January 1 — naming the errors and
writing nothing: `-o` is written by `bea`, only after the run validates, so a
failed run leaves no new file and an existing `--force` target untouched.
`bea treeify` exits 2 when its input has no hierarchical column to render,
naming what it looked for — piping plain text is not a tree. Neither is a column
of bare root names (`Assets`, `Income`) with no full account name in it:
`bea balance` and `bea report` print their own indented tree, so pipe the
account query above instead. It also
exits 2, naming both lines, when a row comes after a row that belongs under it
(`Expenses:Food` after `Expenses:Food:Dining`), as a ranked `ORDER BY total
DESC` or a `GROUP BY` without `ORDER BY` can list them: the rows must be in
tree order, so sort them by that column first (`ORDER BY account` in a query).
Paths under `-F` need no sort: bea puts each folder above its own rows and
keeps sibling folders and files in the order they first appear, so every folder
is drawn once with all of its entries, and a row naming a top folder itself
(the `.` row of `du -a .`) is the tree's root, with its size. A listing already
in tree order is drawn as before. A tab before the column counts as the columns
it moves to, as a terminal shows it (stops of 8, or wider when a field before a
tab is 8 characters or more), so `du -a . | bea treeify -F` draws every path
in one tree whatever the widths of its sizes, and
`du -a . | sort -rn | bea treeify -F` lists each folder's entries largest
first; text whose rows already line up is drawn as before. A tabbed row whose
name still starts in another column exits 2, naming it, with nothing written. Its `-o`
option accepts `-` for stdout, and an input of `-` reads stdin, just like
omitting the input. Neither form reads or creates a file named `-`; use `./-`
when that literal file is intended. Its file output
destination follows [Output destinations](#output-destinations): the ledger
under read is refused, an existing `.bean`/`.beancount` file needs
`--force`, and a destination that is the input file is refused. The
destination is written only after the tree renders, so a failed run leaves it
untouched. `bea ingest`
runs `--config FILE`, or without it the `ingest.py` beside the root ledger;
like `bea import`, it does not search the working directory, so a script kept
anywhere else is named with `--config` (exit **2** otherwise, nothing run). It
needs a script that calls `beangulp.Ingest(...)()`; a `CONFIG = [...]`
import module is refused with exit 2 and pointed at `bea import --config`,
which is the command that shape belongs to. An annotated
`CONFIG: list = [...]`, a `from myimps import CONFIG`, or a `CONFIG` bound
inside `try`/`if`/`with` is the same module and is refused the same way, and an
`Ingest(` in a comment or docstring calls nothing; a script with an `if __name__ == "__main__":` block runs, whatever it names its
importer list and wherever its `Ingest` call lives.

`ingest extract -e/--existing LEDGER` uses Beangulp's own loader for duplicate
detection. It refuses a plaintext root or included file with a UTF-8 BOM or text outside
Unicode NFC (exit **2**, naming the file), before running the ingest script or
writing output. Run the printed `bea format -i FILE` command to remove a BOM.
For Unicode normalization, re-save the named file in NFC; `format -i` does not
renormalize existing text. Retry extraction after correcting the file. This
guard applies to all text in those plaintext files, including comments and strings;
encrypted files pass through to Beangulp without this preflight inspection.
The existing ledger must be a regular file; a directory is refused with a
`--existing` hint naming its root ledger. Extract also checks that a file output
has an existing parent and can be written before running the ingest script.
An invalid destination exits **2**, and a permission refusal exits **3**, with
existing output left untouched. `-o -` keeps Beangulp's stdout behavior;
`archive -o` continues to name an archive directory.

### `bea format` writes to stdout unless you ask for a file

Formatting used to rewrite whatever path it was given. It now prints the
formatted text and leaves the file alone; `--in-place` (`-i`) is what rewrites
it, and `--output FILE` (`-o`) writes somewhere else. `bea format -i .` is the
old `bea format .`.

The engine uses `bean-format`'s alignment for every destination, with two-space
posting indents. Beancount's lexer distinguishes postings from metadata and
multiline strings: metadata indentation and string contents are preserved,
including string lines that look like postings. A line holding a space other
than a plain space or tab ahead of any comment or string — a pasted no-break
space (U+00A0) or ideographic space (U+3000) beside an account, say — is kept
byte for byte under every width option, because Beancount reads that character
as part of the name; the rest of the file is still aligned. Stdout, `-o`, and `-i` produce
the same text; `--check` and `--dry-run` compare the exact bytes `-i` would write.
Only stdout printed straight to a terminal differs: a control character in a
string shows there as a visible `\xNN` (a tab stays a tab), so a stray escape
sequence in a payee cannot drive the terminal. A redirect or pipe gets the bytes
`-o` writes.
Every destination checks syntax first. Stdout and `-o` refuse malformed input
with exit 1, naming its file (or stdin) and line, and leave the destination
untouched. They parse only the supplied text, without loading includes or
running plugins. The walking modes check parseability as described below.
Run `bea check` to validate the ledger's accounts and balances.
`-o` replaces its destination only once the whole formatted text is written: a
write that fails part-way preserves an existing export and leaves no partial file.
The same holds when it is stopped (SIGTERM, SIGHUP or Ctrl-C) while writing: the
hidden `.bea-*.tmp` copy is removed and bea ends by that signal. This covers
every `-o` export (`format`, `treeify`, `example`, `query`).

Ledger text and query results on stdout are UTF-8 whatever the locale, so
`bea format FILE > out.bean` and `bea query … > out.csv` write the bytes `-o`
would; so are the `list`, `balance` and `report` tables and `list --details`.
Only messages are escaped (`\xfc`) when the locale cannot show them.

Writes match the file they append to: new lines use CRLF in a CRLF ledger and
LF elsewhere, a missing final newline is repaired as part of the append, and
existing bytes are never renormalised as a side effect. `format -i` is the
convergence path instead — it rewrites CRLF line endings to LF, strips a UTF-8
BOM, and reports the file as formatted even when alignment alone did not change
— so `--check` fails on a BOM-marked or CRLF file until `-i` has run. A lone
carriage return inside a line is text to Beancount (in a comment or a string),
so the formatter keeps it and leaves that line unaligned. Carriage returns
at line endings or EOF become a single LF on the first format pass. Appends preserve
the original bytes and add the missing newline and blank separator there.

`-i` is a write like any other here, with the same guarantee: each target ends
up either exactly as it was or completely formatted, never partially written.
The aligned text is produced in memory and staged into a hidden `.bea-*.tmp`
copy beside the file, which then replaces it in one atomic step, so a Ctrl-C
(exit **130**), a crash, or a power loss mid-run cannot empty or truncate a
ledger, and no staging copy is left behind. Each target is also locked for the
whole pass, so `format -i` is serialized against every other `bea` write —
`add`, `add transactions`, `import --apply` — and against another
`format -i`: a concurrent append either lands before the formatting reads the
file or waits for it, and can no longer be discarded by it. Two `format -i` runs
on the same ledger both finish, and the second reports nothing to do. The wait
is bounded like every writer's (see [`BEA_LOCK_TIMEOUT`](#environment-variables)). A lock
is an open file, so a directory with more targets than the process may hold
open (macOS starts at 256) first raises its own limit, and past the hard limit
locks each file only while that file is read and replaced; the number of files
is not bounded either way.
`--check` and `--dry-run` take no lock because they write nothing.

A ledger saved with a UTF-8 BOM loads like any other: the mark is skipped on
read, kept by appends, and removed only by `format -i`. Account names, search
terms, and BQL literals compare NFC-normalized, so NFC and NFD spellings of
one name resolve to one account with one balance; new directives write their
account names NFC (text — a payee, narration, comment or custom text value —
keeps the bytes typed), and a file `--into` creates takes the NFC spelling of
its name — or, when a literal `include` line names it, that line's spelling, so
`--into` in either form reaches the file an NFD include pasted from Finder
loads — while existing bytes are never renormalised as a side effect. `bea check`
therefore runs a closure that spells an account or tag outside NFC through the
helper, and refuses bean-check options such as `-v` for it (exit **2**): drop
the options, or re-save the file as NFC — `format -i` does not renormalize.
Non-NFC text in comments and strings does not count. A file that
is not UTF-8 at all fails with its path, the offending byte offset, and a hint
to re-save as UTF-8; piped input to `bea format -` fails the same way, naming
`stdin`, before anything is written. A file saved as UTF-16 or UTF-32 —
Notepad's "Unicode", or a Windows PowerShell 5.1 `>` redirect — is named as
such instead of a byte offset, from its byte-order mark or, without one, from
the NUL byte beside every character: `Cannot decode 'main.bean' as UTF-8: it
is UTF-16 (byte-order mark ff fe). Re-save the file as UTF-8 and retry.`
Reads, `bea check` (plain and `--json`), `init --existing`, `doctor` and every
write give that same message for a string the parser cannot decode or a UTF-16
or UTF-32 file, in the root ledger or an include, and `--allow-errors` does not
report past it.

A directory is walked for `.bean` and `.beancount` files, and a walked entry it
cannot read stops the run (exit **2**) naming the path and where it points — a
broken `include` symlink is the shape this usually takes; a subdirectory it may
not list, or a ledger file it may not read, stops it the same way. Silently dropping it
would let `--check` report a tree it never looked at, green while `bea check`
fails on the very include the entry stands for. The dangling `.#name` lock
links Emacs keeps beside files with unsaved edits are not ledger files and are
skipped, as are the AppleDouble `._name` files macOS writes beside files on
exFAT, FAT and SMB volumes and leaves in its archives. Only files that start
with that format's magic bytes are skipped. A symlink resolving outside the
requested directory is still skipped; one resolving inside is formatted once,
under its real path. `format -i` over a directory with no `.bean` or
`.beancount` files exits 2 — there was nothing to rewrite. Under `--json`
the error carries the zero-file scan result.

With no positional paths, global `--file` selects the input file. Without
either, it is a filter: it formats stdin and writes to stdout, so
`cat main.bean | bea format` and `bea format < main.bean` work in a pipeline
without a temporary file. An explicit `-` asks for the same thing by name, and
cannot be combined with file paths. `BEA_FILE` and cwd ledger discovery do not
select a formatter input.

Automatic alignment chooses account-prefix and number widths from values up
to 200 characters wide. Longer values retain their full text on their own
lines without forcing every other posting to that column. Explicit
`--prefix-width`, `--num-width`, and `--currency-column` values are also capped
at 200; zero keeps automatic sizing. A nonzero `--currency-column` lays every
amount out against that one column, as `bean-format` does, so `--prefix-width`
and `--num-width` given beside it are accepted and have no effect. Appended
entries use the same automatic alignment rule.

In `--json` mode the destination has to be explicit, because stdout carries the
envelope and nothing else: pass `-i`, `-o FILE`, `--check` or `--dry-run`.
`-o -` is refused there for the same reason — it names the stream the envelope
already owns — and so are its device spellings `-o /dev/stdout` and
`-o /dev/fd/1`, while plain `bea format -o -` remains the text export.

A successful `-o FILE` answers with the envelope, so a script can confirm what
was written without re-reading the directory:

```json
{"scanned": 1, "output": "/home/alice/books/clean.bean"}
```

`scanned` counts the input files, and is `0` when the input was stdin, whose
envelope names `{"stdin": "-"}` as its target.

`bea --json query "SELECT account, sum(position) GROUP BY account" -o result.json`
writes the standard JSON envelope to the file with no duplicate stdout output.
Without `--format` or `--json`, the `-o` name decides the format: `.csv`
writes CSV, `.bean` and `.beancount` write directives, and `.tsv` and `.json`
are refused with exit 2 (pass `--format csv`, or put `--json` before the
command). A spreadsheet workbook name — `.xlsx`, `.xlsm`, `.xls`, `.ods` or
`.numbers`, in any letter case — is refused with exit 2 under every format,
`--json` included, before the query runs and with an existing file there left
untouched: bea writes no workbook format, and a spreadsheet opens
`-o spend.csv --spreadsheet-safe` instead.
`-o -` keeps stdout; `--numberify` splits inventories into decimal currency columns
in JSON as well as text. One-shot query exports replace the destination only after a successful
query; a failed query or write preserves an existing export. Text, CSV, and JSON
exports preserve an existing file's permissions and follow destination symlinks.
New exports use the caller's umask (for example, `0644` with umask `022`).
Metadata cells (`meta`, `entry.meta`, and the metadata inside a directive) hold
only the keys written in the ledger — never the loader's `filename`, `lineno`
or `__`-prefixed keys — in text, CSV, and JSON alike. A text or CSV metadata
cell is the JSON output's object written on one line
(`{"fee-rate": "0.00000001", "settled": "2026-01-07", "cleared": true}`), so
it parses as JSON and never shows a Python `Decimal('1E-8')` or
`datetime.date(...)`; a text or CSV directive cell is the directive's
Beancount text, one line per table row in text. BQL's `str(meta)` and
`str(entry.meta)` are that same one-line text with its keys in sorted order
(the cell keeps the order they are written in), so `GROUP BY str(entry.meta)`
counts each set of written keys once, and `SELECT DISTINCT entry.meta` lists
each set once, in any key order (under `--source` DISTINCT compares the
loader's keys too, as `bean-query` does); the `filename` and `lineno` columns
still say where a row was written. Text-table numbers, `-m`
included, are fixed-point (`0.00000001` and `1500`, never `1E-8` or
`1.5E+3`), aligned on the decimal point, with columns padded by display
width so CJK text keeps its row aligned, and a NaN or an infinity prints
as `NaN` or `Infinity`, as in CSV and JSON. Native `--source` queries keep
upstream's rendering.

CSV cells hold the ledger's values verbatim, as `bean-query` writes them, so a
payee or narration such as `=HYPERLINK(...)`, `+cmd|...` or `@SUM(...)` —
common in imported bank exports — is evaluated as a formula if the file is
opened in a spreadsheet. Pass `--spreadsheet-safe` with `--format csv` (local
`--file` only) to prefix text cells that start with `=`, `+`, `-`, `@`, a tab
or a carriage return with `'`; numbers and amounts keep their sign. Leave it
off for files a program reads back, since it changes those text values.

A redirect, a pipe and `-o FILE` receive the same bytes for the same result.
Only a result printed straight to a terminal differs: control characters in a
CSV cell or a `PRINT` directive are shown as a visible `\xNN` there, as the
text table shows them everywhere, so a stray escape sequence in a payee cannot
drive the terminal. `bea format`, `bea report … --format csv` and
`bea list transaction --details` follow the same rule.

An `-o` destination that is the ledger under read is refused with exit 2 before
anything is written, in one-shots and in the interactive shell's `.output`
alike, including a `.output` line in Beanquery's `~/.config/beanquery/init`
file, which is replayed once the ledger is loaded (an explicit `-o` outranks
it) — see [Output destinations](#output-destinations) for the one rule every
command with an output destination follows.

`--format beancount` prints directives, so the query has to return entries:
`bea query PRINT -f beancount` (or `SELECT entry`) preserves negative custom
values as separate values, decimal precision, and complete cost specifications.
An amount booking inferred for an omitted leg as a division quotient prints at
the precision its transaction states that currency in, as `list --details`
shows it: `-100.00 USD` for the cash leg of `90.00 EUR @@ 100.00 USD`, not
`-99.99999999999999999999999999 USD`, which would make every report of the
reloaded export print USD to 26 decimals; where the transaction states that
currency only in whole numbers and no `inferred_tolerance_default` covers
the quotient's residue, the leg prints open with its currency instead, as
`list --details` prints it. So does one booking padded with
zeros to a tolerance: under `inferred_tolerance_default` `*:0.001`, which
`bea init --preset` writes, the cash leg of `Expenses:Food 30 USD` prints
`-30 USD`, not `-30.000 USD`. One that multiplies units by a per-unit price
or cost keeps no more decimal places than the ledger's reports print that
currency with: in a cents ledger the cash leg of `100.00 EUR @ 1.10 USD`
prints `-110.00 USD`, not `-110.0000 USD`, and of `2.5 VTI {200.00 USD}`
`-500.00 USD`. Only zeros are dropped, so `25 EUR @ 1.0842 USD` prints
`-27.105 USD`.
Existing multiline text stays intact. A padding transaction Beancount derived
from a `pad` is left out when that `pad` and the balance assertion that called
for it are both in the same result, so the export of a valid ledger passes
`bea check`; any other padding transaction is printed, so a date cutoff that
keeps a pad but drops one currency's assertion keeps that currency's amount,
and a `pad` none of whose padding the export derives again is left out.
For the same reason the export starts with the `option` lines its validity
rests on, wherever the ledger changes them from Beancount's defaults: renamed
roots (`name_assets` …), `account_rounding`, `booking_method`,
`tolerance_multiplier`, `infer_tolerance_from_cost`, `use_precise_interpolation` and each
`inferred_tolerance_default`. Other options and `plugin` lines are not carried.
An export holding entries Beancount makes for `OPEN ON`, `CLOSE` or `CLEAR`
opens the accounts they post to, which Beancount names and does not open:
`Equity:Opening-Balances`, `Equity:Earnings:Previous` or `:Current` and
`Equity:Conversions:Previous` or `:Current`, or the names the ledger's
`account_previous_*` and `account_current_*` options give. Each `open` has no
currency list, is dated the day of the first of those entries and stands before
that day's entries. Where the ledger opens such an account itself, its own
`open` is printed once, moved back to that day if it is later and with the
entries' currencies added to its list if it has one. A `close` dated before the
last of those entries moves to that entry's day: an income account closed in
March is cleared in December. An account the ledger opens and such an export
uses gets its own `open` back when the window or its filter leaves it out.
Those entries hold sums, and a quotient booked before the date leaves its
rounding in them: after that euro exchange the bank opens at
`2900.000000000000000000000000 USD`. Such a sum prints at the digits before the
residue, with at least the decimals the ledger's reports print that currency
with, `2900.00 USD`, and so does the leg that balances it. A balance that is
nothing but residue gets no entry. A sum without residue keeps every digit it
has, `2900.1000 USD` or a coin's eighteen decimals, and a lot keeps its cost:
beside `3 HOOL {33.33333333333333333333333333 USD}` the opening leg prints
`-100.00 USD`. In a currency written only in whole numbers, which Beancount
balances to the last digit, that leg prints open. Two kinds of amount keep a
quotient's digits: one that does not come out even, such as what is left of a
`{{100.00 USD}}` lot of 3 after one is sold, and an opening balance that a
later whole-number `balance` needs to the digit. `SELECT` tables, `--format csv`
and `--json` give these sums as before.
Other directives dated before an `OPEN ON` are not printed, though some still
apply: [what to copy](#start-a-new-year-in-its-own-file).
When included directives use default root names, the export switches `name_*`
options around those directives without changing their result order, then
restores the root ledger's names at the end. A directive needing both the
default and renamed name for one account type, or another included file's
names that differ from both, cannot be flattened this way: export refuses and
names its accounts. Keep the split ledger or use JSON/text output for those results.
A `document` path inside the root ledger's directory is printed relative to
that directory, whichever file of the ledger wrote it, so the export never
names the machine it ran on and reloads when saved beside the ledger; a path
outside that directory stays absolute.
These rules also apply to stored queries
and the interactive shell; explicit `--source` uses native Beanquery rendering.
A column result such as `SELECT date, account` is a usage error (exit 2) that
points you at `PRINT` or at `--format text`/`csv`. A `PRINT` that matches no
directives is an empty result like any other: exit 0, `(no rows)` on stderr,
and with `-o` an empty file, as an empty `SELECT -o` writes.

A directive in query JSON (`PRINT`, `SELECT entry`) spells an `open`'s booking
method as the ledger does (`"FIFO"`) and gives each `custom` value the tagged
shape `bea list custom` answers — `{"kind": "text", "value": …}`,
`{"kind": "amount", "number": …, "currency": …}` and so on — never a Python type name.

Under `--json`, `--format` is refused (exit 2): the envelope already selects
JSON output, so `--json` and `--format` cannot be combined. Drop `--format`
or drop `--json`.

Native forwarding commands include their pinned upstream usage/options in
`--help`, even offline and before optional engine features are enabled. The
native `FILENAME` in check help is supplied by global `bea --file`.

Native short-option tokens are forwarded intact, including glued values such
as `-o/home/alice/export.bean` or `-e/home/alice/main.bean`. Letters inside a
native option's value do not activate bea's own flags. Use a separate `-h` or
`--help` to request bea's help; native options remain subject to the downstream
command's parser and the output-destination checks above.

In the interactive query shell, `.output FILE` redirects results and `.output`
or `.output -` restores the original output stream. `FILE` is read as `-o`
reads it: a leading `~/` expands to the home directory, and one pair of
surrounding quotes is removed, so `.output "my export.csv"` names a path with a
space (`./-` names a file called `-`). A failed redirection reports the path and
reason on stderr, keeps the current output destination, and leaves the shell usable.
A query the shell refuses, typed or run with `.run`, `.explain` or `.parse`, gets
the one-shot's reason and suggestions, and the shell stays open.

One-shot queries carry exactly one statement: an empty or whitespace-only
query, a `.output` with no query, a `.run` naming no stored query, and two
statements joined by `;` are each refused with exit 2 and the supported form.
A trailing `;`, a `/* comment */` after it, and semicolons inside quotes or
comments, are not second statements.
A shell command such as `.tables` or `.format` is one line: further lines
after it are refused the same way (only `.explain` and `.parse` take BQL that
may span lines), and a command the shell rejects (an unknown name, a bad
`.set` or `.format`) exits 2 without writing an `--output` export.
`.help` and `.parse` go to `--output` like every other command, on `--file`
and `--source` alike. A shell command that prints nothing there (`.history`,
`.reload`, `.run` with no stored queries, `.errors` over a ledger with errors)
says so on stderr and leaves the destination as it was; a query with no rows
still writes its empty result.
The same one-statement rule covers native `--source` one-shots, the body of a
stored `query` directive replayed by `.run NAME` or `.run *`, and BQL typed at
the interactive prompt, where the refusal is an ordinary error and the shell
stays usable. `.run *` still runs several separate stored queries. A stored
`query` directive whose body is empty, blank or only a comment is refused by
name under `.run NAME`; `.run *` skips it with a line on stderr and answers the
rest. A stored query whose window covers no days is refused by name the same
way, and a stored `OPEN ON` beside a bare `CLOSE` is told the window closes at
the query directive's date, not the end of the ledger.
Native `--source` one-shots keep upstream's rendering but not its exit status:
`.run` naming a missing stored query, and BQL that does not parse or compile,
exit 2 with the reason on stderr, and an existing `--output` export is replaced
only after the query succeeds. A Beancount `--source` (a bare path or
`beancount:<path>`) naming a file that does not exist, or a directory, exits 2
naming the path before anything runs, for a one-shot and the shell alike;
load errors inside a ledger that exists keep upstream's behaviour. A
`csv:<path>` source that is missing or a directory, and a source with no path
at all (`--source ""`), exit 2 the same way; a source the filesystem will not
let `bea` read is one line on stderr (exit 3 for a refused permission), with
no traceback.
With no query argument, `--file` and `--source` alike read BQL from piped
stdin and open the interactive shell only on a terminal where prompting is
allowed; under `--no-input` (or `CI`), or with empty stdin, a missing query is
refused with exit 2 instead of waiting at a prompt, and so is the shell with
stdout redirected, where its prompt would land in the output. Piped BQL must be UTF-8 (a
BOM is fine); anything else is refused with exit 2, naming `stdin` and the
offending byte offset, whatever the locale. The shell prints results without
a pager, as `bean-query` does (`.set pager on` turns Beanquery's pager on). In
the shell, `Ctrl-C` cancels the current line and returns to `beanquery>`, as
under `bean-query`;
`.exit` (or `Ctrl-D`) ends the session with exit 0 and saves its history to
Beanquery's `~/.config/beanquery/history`, the file `bean-query` shares. It
follows `HOME` only: `BEA_CONFIG_DIR` and `XDG_CONFIG_HOME` do not move it, so an
isolated setup sets `HOME` too.
A history file that cannot be loaded costs the history, not the session: the
shell says so in one line on stderr and opens with an empty history.
Pressed while the ledger is still loading, `Ctrl-C` takes effect once that load
completes, so no session answers from a partly read ledger: at startup the
shell exits 130 without opening, and a `.reload` returns to the prompt.

Query tables preserve the precision of result values, including calculated
amounts and commodity quantities. Interactive queries
use the same precision policy; cents are never discarded because most entries
in the ledger happen to use whole amounts. A text table shows each currency
with at least the decimals the ledger writes it in (posting amounts, balance
assertions, or `option "display_precision"`, as the reports do), plus any
further digits a result really has, such as a `convert()` at an eight-decimal
price. Trailing zeros of a product add none: `12.50 EUR @ 1.10 USD` reads
`-13.75 USD`. Neither does a quotient that runs to the decimal context's full
28 digits, such as the per-unit cost Beancount books for `3 HOOL {{100 USD}}`
or the price it derives from `3 EUR @@ 10.00 USD`: those read `33.33 USD` and
`3.33 USD`, and the cost of the lot reads `100.00 USD`. Nor does what such a
quotient leaves in a sum: the purchase weighs `99.99999999999999999999999999
USD`, so `sum(weight)` over it and its `-100.00 USD` cash leg is
`-0.00000000000000000000000001 USD`, and a `4.50 USD` coffee added on the same
day makes it `-4.50000000000000000000000001 USD`. A summed amount's digits
after a run of ten zeros or nines are that residue, so those read `0.00 USD`
and `-4.50 USD`, and a zero prints without a sign. Nor does a sum of such
quotients whose leading digits cancel, once its digits run as far as a
quotient of its column's largest value would: converted at `price EUR 1.08
USD`, a `2300.00 USD` salary less a `2000.00 USD` rent is
`277.777777777777777777777778 EUR`, which reads `277.78 EUR` beside the
salary's `-2129.63 EUR`. The rule applies only to
sums: a `0.000000000012 USD` price keeps its twelve decimals. A currency no
posting names, such as a `convert()` target the ledger only quotes, shows two
decimals. A quotient rounded to its column's decimals still keeps at least two
significant digits, as in the reports, so a nonzero value never prints as
zero: in a cents ledger with `price BTC 95000.00 USD` and `price EUR 1.0857
USD`, `convert()` of `1800.00 USD` reads `1657.92 EUR` and `0.019 BTC`, and of
`25.00 USD` reads `23.03 EUR` and `0.00026 BTC`. A currency's amounts in one
column share its decimals, so beside that `0.00026 BTC` the first reads
`0.01895 BTC`. Each column is
sized by its own values, and a per-unit figure by its own digits: a lot's
cost in a position or an inventory, and a rate in a `price` column, keep
their digits without setting how the amounts print. One `{191.559998 USD}`
lot reads `10 AAPL {191.559998 USD}` beside a `7963.73 USD` balance, and a
`1.083721 USD` price beside `-108.37 USD` postings; `-m` columns follow the
same rule. A bare-number column, such as `number`, `cost_number`,
`sum(number)`, `number * cost_number` or `number()` of an amount, has no
currency to take a precision from, so each value keeps the digits it is
written with: `1000.00` shows two and `3` none. A value whose digits are such
a quotient, or the residue in a `sum()`, prints at the most digits the
column's other values have, or at the ledger's finest written precision when
they have none, widened until each such quotient keeps two significant digits,
and a zero prints without a sign: the cash leg of `3 HOOL {{100.00 USD}}` reads
`-100.00`, its unit cost `33.33`, and the account it empties `0.00`;
`getprice('USD', 'BTC')` at that `95000.00 USD` reads `0.000011`. `--json`,
`--format csv`, and their `-m` columns keep every digit.
`SELECT DISTINCT` compares a set by its members: `SELECT DISTINCT tags` prints
one row per combination, in whichever order its members were written, alone or
beside other columns. The blank cell of a directive that has no `tags`, such as
an `open` in `#entries`, is a value of its own, apart from the empty set of an
untagged transaction. `bean-query` stops on both with a Python error.
`tags` and `links` hold a whole set per entry, so BQL cannot group by them:
`GROUP BY tags` is refused (exit **2**) with the recipes that work —
`SELECT DISTINCT joinstr(tags)` for distinct combinations,
`SELECT joinstr(tags), count(*) GROUP BY joinstr(tags)` for counts, and
`WHERE 'grocery' IN tags` for one tag at a time, or the same three for `links`
when the query uses `links`. The recipes in a refusal read the table the query
reads: on `#transactions` the second is
`SELECT joinstr(tags), count(*) FROM #transactions GROUP BY joinstr(tags)`.
`joinstr` returns a string,
which behaves like any other column, with a set's members in sorted order: an
entry tagged `#car #bike` and one tagged `#bike #car` both read `bike,car`, so
each combination is one row and one count in every run. `bean-query` joins
them in the set's own order, which can list one combination twice. A list such
as `other_accounts` joins in its own order. `str(tags)` and `str(links)` keep
`bean-query`'s text, `frozenset({'bike', 'car'})`, with the members sorted the
same way, so grouping by it also gives one count per combination.
On `#notes` and `#documents`, BQL can group by `tags` and `links`, so
`SELECT tags, count(*) FROM #notes GROUP BY tags` runs as written, with one row
per combination; `joinstr`,
`findfirst` and `length` read them there too. `bean-query` refuses that
`GROUP BY` and those three functions.
Grouping by a column BQL cannot hash — `other_accounts`, `balance`, `meta`,
`entry.meta`, or a directive such as `entry` — is a usage error (exit **2**)
naming the column as the query writes it, with its type, whether `GROUP BY`
lists it (by name, alias or position) or it is grouped implicitly, selected
beside an aggregate with no `GROUP BY`. An alias is named by its expression,
so `meta AS m` reads `meta`.
`SELECT joinstr(other_accounts), count(*) GROUP BY joinstr(other_accounts)` or
`str(meta)` groups by its text, which for metadata is the cell's text: the
keys the ledger writes, sorted. A directive gets no such recipe, since its
text carries the ledger's path and line numbers.
A query that groups or aggregates can select and order by only what it groups
by, or an aggregate. `SELECT account, sum(position) GROUP BY account ORDER BY
date` is a usage error (exit **2**) naming `date` and both ways out: add it to
`GROUP BY`, or order by an aggregate of it, `ORDER BY max(date)`, which keeps
one row per account. A column BQL cannot hash is added by its text instead,
`SELECT joinstr(other_accounts), ... GROUP BY payee, joinstr(other_accounts)`,
and a directive such as `entry` is offered only as an aggregate. An aggregate listed in `GROUP BY`, written out or through
an alias or a position, is named as the aggregate (`count(*)` for `GROUP BY n`
or `GROUP BY 2`) with the clause that remains. `= ANY(number)` names the
operand and its type: `ANY` and `ALL` take a set, a list or a subquery, and
`'grocery' IN tags` tests a set. A member of `tags`, `links`,
`other_accounts` or an Open's `currencies` compares as text, so
`'grocery' = ANY(tags)`, `'Assets:Bank' = ANY(other_accounts)` and
`'grocery' != ALL(tags)` answer, where `bean-query` refuses them for a member
it leaves untyped. `<=` and `>=` before `ANY` or `ALL` compare as `<` and `>`
do, so `'travel' <= ALL(tags)` answers where `bean-query` 0.2.0 reads it as a
call to a function named `all`. Every BQL refusal names expressions and types as the query writes
them, and only one about a name that does not exist, or a syntax error, ends
with the `.tables` hint.
A function or operator that fails on a row's value is a usage error too
(exit **2**), named as the query writes it with the value it failed on, not a
Python exception. `splitcomp(account, ':', 2)` over `Assets:Bank` says that
account has components 0 to 1 and offers `WHERE account ~ '^([^:]*:){2}'`,
which keeps only the rows that have a component 2. `IN` takes a set, a list,
a subquery or text on its right, so `'USD' IN number` names `number` and its
type; `maxwidth`, a `parse_date` format and a zero `date_bin` stride each say
what they need. A failure that is not recognizably the query's, such as a
`TypeError` inside a function, keeps the one-line error and exit **1**.

An empty result prints `(no rows)` on stderr, as an empty `bea list` prints
`No transactions found.` (or its type's notice) there, so a `> file` or `| head`
never reads it as a row. JSON mode keeps the usual
envelope with an empty `rows` array and no human notice.

BQL's `CLOSE ON D` is exclusive, unlike the inclusive `--from-date` /
`--to-date` filters elsewhere in `bea`, so `FROM OPEN ON D CLOSE ON D` asks for
a window of zero days. That is refused (exit **2**) rather than answered with an
empty result that reads like an empty day: the error names the exclusive bound
and points at `CLOSE ON D+1` and at
`bea list transaction --from-date D --to-date D`. A reversed window
(`OPEN ON` after `CLOSE ON`) is refused the same way. So is `OPEN ON D` with a
bare `CLOSE`, which Beanquery cannot compile: give `CLOSE ON` a date, or drop
`CLOSE`. Windows that cover at least one day are untouched.

Reads are lenient in a terminal and strict everywhere else. `query`, `list`,
and `report` print the data with the loader errors as a banner on stderr and
exit 0 when stdout is a terminal; under `--json`, when stdout is piped, when
`CI` is truthy, or with `--strict`, they exit 1 instead unless `--allow-errors`
opts into the partial answer (the errors still print on stderr). A `--json`
`list` or `query` envelope carries `ledger_valid` and `ledger_errors` beside
`data`, as reports carry them inside it, so a partial answer says so in the
JSON itself. `price status` also tolerates ledger errors and includes these
two fields beside `data`. If a JSON command tolerates loader errors and then fails anyway,
stderr still holds one object: the loader lines ride along as
`error.ledger_warnings`. `bea check`
always exits 1 on errors — reporting them is its whole job, so it has no
`--allow-errors` flag.
The same validation gate runs before the interactive BQL shell opens, and a
strict session keeps it: after a `.reload` that introduces errors, typed and
stored (`.run`) queries are refused until a clean `.reload`. A `.reload` that
cannot read the ledger at all (a file or include unreadable or gone) says so in
one line and refuses queries in every session, strict or not, until a `.reload`
succeeds; `.errors` shows the reason. Missing
format targets are usage errors. `format --dry-run` previews changes without
writing and exits **0** even when formatting is needed. `format --check` leaves
files untouched and exits **1** when formatting is needed, **0** when all
scanned files are formatted.

`format --check` gates on alignment, parseability, and the include graph:
a named file stands for its whole include closure — every file an `include`
reaches, whatever its suffix (`entries.inc` too) — a file the parser rejects
fails instead of reading as "already formatted", and an include that matches
nothing fails naming the directive. A zero divisor, literal or computed
(`100/(2-2)`), is named at its file and line in every mode, and that file is
never handed to the parser it would crash. A relative include resolves beside the file
that names it, never against the working directory. A managed price include (an `http(s)://`
URL) is not a file: it is neither formatted nor reported missing, and the gate
needs no network or login for it. Encrypted includes (`.gpg`, or armored PGP
`.asc`) are also left untouched: formatting names them as skipped and never
decrypts them. These intentional skips do not cause a nonzero exit; the gate
judges the plaintext files only. `--in-place` formats every reachable plaintext
file and skips the unparseable ones, exiting nonzero for parse failures or
missing/unreadable includes, as well as write failures.
When several roots or include directives reach one unreadable member, the
report names each includer.
Semantic validity stays with `bea check`: a failing balance assertion or an
unbalanced transaction does not fail `--check`, so for CI or a pre-commit hook
run `bea check` alongside `bea format --check`. Included files are formatted
independently of their root ledger's account opens and options. In JSON mode, a
failing `--check` returns the scan result in `error.result`: `scanned`, the
`formatted` paths that would change, the `failed` files with their syntax
errors, the `missing` includes, the `skipped` encrypted files with their
`file` and `reason`, `check`, and `dry_run`. Successful check/dry-run and
in-place results also include `skipped` (empty when none were skipped), as do
reported in-place failure results. `scanned` counts the plaintext files and
does not include the encrypted files in `skipped`.

### Start a new year in its own file

```bash
# Everything before 2027 becomes one opening entry per account; 2027's entries follow
bea query "PRINT FROM OPEN ON 2027-01-01" -o 2027.bean
# The older directives that still apply: fiscal year end, budgets, commodities, stored queries
bea query "PRINT FROM date < 2027-01-01 AND type IN ('commodity', 'custom', 'query')" >> 2027.bean
bea --file 2027.bean check
bea --file 2027.bean balance
```

`2027.bean` is a ledger of its own, so add the new year's entries to it and do
not `include` it from the old ledger, which would count every balance twice.
Each lot keeps its cost, date and label. Income and expense accounts start the
year at zero, with their earlier total in `Equity:Earnings:Previous`. If your
year starts on another day, give that day in both commands, such as
`2026-07-01`.

The second command is needed because `OPEN ON` leaves out every `custom` and
`commodity` directive and stored `query` dated before the new year. Without the
`fiscal-year-end` line, `-t FY2027` in the new file means the calendar year, and
without the `budget` lines it has no budget. Two things are left to do by hand:

- Delete a `budget` line if its account and every account under it were closed
  before the new year. The new file has no `close` for them, so it would go on
  counting that budget.
- Copy the `plugin` lines, and the `option` lines `2027.bean` lacks, such as
  `operating_currency` and `title`.

The rest is history and stays in the old file: every `transaction`, `balance`,
`pad`, `note`, `document` and `event` dated before the new year, each `price`
but the last of its pair, and the `open` and `close` of an account closed by
then. To keep the old events too, add `'event'` to the list in the second
command.

The first download of the year usually reaches back into the old one. Those
rows are in the opening balance already, so `bea import` holds each back as a
[possible duplicate](IMPORTING.md#duplicate-decisions) that names the opening
entry, and `--apply` exits **4** until you choose: `--duplicates skip` writes the
new year's rows only, and `include` also writes a row the old file missed. An
account that stood at zero has no opening entry, so its older rows are new:
take them out of the download first. Which rows an opening balance counts
depends on how it was made:

| Opening balance of the imported account | Rows it counts |
|---|---|
| The `S` entry of `OPEN ON` | Its own day and earlier, in any currency: it sums up the whole day before the new year |
| From `bea init --opening-balance`, or typed by hand | Before its day, in a currency it states. A row of its own day is new, since the balance may be from the start of that day |
| Either of those with a `balance` of the same amount on the next day, as `bea init --preset` writes | Its own day and earlier, in that currency |

An opening typed by hand is known by its accounts, not its words: the account's
first entry, between balance-sheet accounts and `Equity:Opening-Balances` (or
the name the ledger's `account_previous_balances` gives) or init's
`Equity:OpeningBalances`. One against another equity account holds no row back.
Neither does a `pad`, which adjusts itself to the older rows, nor an entry that
corrects an account with older entries of its own. An `S` entry still counts
beside a missed row you wrote later, but not beside the old year's own entries.

A transfer under way over the year end, such as a card payment the bank dates 30
December and the card 2 January, is in the opening balances whole, because the
old ledger books both sides on one day. Its January row is new, as a transfer
made on 2 January would be, so look for it in the old ledger. If it is there,
leave the row out: delete it from the download, or its entry from `2027.bean`
after the import. A note from `bea import` names the rows to look for, those
dated no later than three days after the `S` entry of the account they post to.
It cannot name a row no rule matched, or one whose other account stood at zero.

`bea query "PRINT FROM CLOSE ON 2027-01-01 CLEAR" -o closed.bean` writes the
other half: every entry before 2027, then one entry for each income and expense
account that moves its balance to `Equity:Earnings:Current`.

### GitHub Actions and pre-commit for a ledger repository

Copy the [ledger-check workflow](examples/ledger-check.yml) into your ledger
repository to run both checks on pushes and pull requests through the shared
action, with findings as annotations. The
[setup and rehearsal notes](examples/ledger-check.md) explain the pinned released
CLI, ledger-path setting, expected failures, and the `bea-check` / `bea-format`
pre-commit hooks. The checks read local files without a Beancount.io login and
never format or commit them automatically.

## Listing directives

`bea list <type>` reads a local `.bean` file. The eleven types are `transaction`, `open`, `close`, `balance`, `pad`, `note`, `event`, `price`, `commodity`, `document`, and `custom`.

| Option | Description |
|---|---|
| `--limit / -l` | Positive maximum results (default 50). The envelope reports `truncated` when more exist. |
| `--sort oldest/newest` | Date order, applied before the limit, so it also decides which end of the ledger a truncated listing keeps. `transaction` defaults to `newest`; the other ten types default to `oldest`, so pass `--sort newest` for the latest prices or balance assertions. Specify the order in scripts that depend on it. |
| `--details` | Transactions: render Beancount syntax with every posting, cost/price, metadata, and source location; strings exactly as the ledger holds them, each transaction headed by its source location as a `;` comment, so redirected output parses back (a terminal sees control characters as `\xNN`) |
| `--flag` | Transactions: select a flag, such as `!` for entries needing review; applied before the limit. |
| `--search TEXT` | Transactions: case-insensitive substring over payee and narration; every run of spaces, tabs and line breaks, in the entry or the term, compares as one space, so the text the table shows matches however it spaced a line break. Repeatable (AND — every term must match a row), applied before the limit. |
| `--tag TAG` | Transactions: tag with or without `#`, matched case-sensitively. Repeatable (AND — a row must carry every tag given). |
| `--link LINK` | Transactions: link with or without `^`, matched case-sensitively. Repeatable (AND — a row must carry every link given). |
| `--from-date` | Only directives on or after this date (`YYYY-MM-DD`) |
| `--to-date` | Only directives on or before this date (`YYYY-MM-DD`) |
| `--account / -a` | Case-insensitive substring account filter (`transaction`, `note`, `balance`, `open`, `close`, `document`, `pad`). Matching ignores Unicode normalization, so the NFC and NFD spellings of one account name find each other, and folds Turkish `İ`/`ı` to `i` like `--search` and `bea balance` do. |
| `--currency / -c` | Exact symbol, case-insensitive (`price`, `commodity`); `eur` matches `EUR` |
| `--type / -t` | Exact type, case-insensitive (`event`, `custom`); `Location` matches `location` |
| `--allow-errors` | Return data even though the ledger has loader errors (they still print on stderr) |
| `--on-disk` | Only directives written in a ledger file, as `grep` finds them and as their lines write them: hide rows a plugin synthesized, list written ones a plugin held back, and read a row a plugin edited as written |

A `document` row's `filename` is relative to the file that wrote the directive
(the form `add document --into` takes back), so each row also names that file:
`source` (`filename`, `lineno`) in JSON and a `WRITTEN IN` column in the table.
A statement Beancount found in the `option "documents"` folder was written by
no directive: its `source` is `null`, its `WRITTEN IN` cell is empty, it is
marked `generated`, and its `filename` is relative to the root ledger's folder.
A transaction a plugin made at no line (stamped line 0) likewise lists with
`source: null` and `generated`, and `--details` heads it `; (generated)`.

```bash
bea list transaction
bea list transaction --sort newest --details --limit 10
bea list transaction --account Expenses:Food --from-date 2026-01-01 --to-date 2026-03-31
bea list price --currency BTC --sort newest
bea list open
bea list transaction --flag '!' --details
bea list transaction --search netflix --tag trip
bea list open --on-disk
```

`bea list open` writes `(any)` in its `CURRENCIES` column for an account whose
`open` names no currencies and therefore accepts any commodity — a fact about
the account, not a cell the renderer failed to fill. JSON keeps the empty
`currencies` list.

An empty or whitespace-only filter value is refused (exit 2) naming the flag,
in human and `--json` mode alike: it is almost always a template hole or an
unset shell variable, and a substring test would silently match every row. Drop
the flag to leave the results unfiltered.

A plugin can add directives the ledger file never declares — `auto_accounts`
opens, `implicit_prices` prices, `currency_accounts` opens, `close_tree`
closes — or copy a written transaction to other dates, like the forecast and
amortize plugins; only the copy dated as its source line declares is on disk.
A managed price include adds prices no ledger file declares either: they live
in the price cache, and are marked and dropped the same way. After
`bea price export` the feed is an ordinary local file and its rows are on disk.
`list` marks those rows `generated`: a `SOURCE` column in human
tables, a `"generated": true` field in JSON. The field is absent when false,
so a plugin-free answer is unchanged. `--on-disk` drops the synthesized rows,
answering exactly what `grep` would find in the file. `list pad` heads the
funding account `FROM` (JSON `source_account`), so the provenance column is
the only `SOURCE`.

`fava.plugins.forecast` and `fava.plugins.amortize_over` each generate at most
100,000 entries per `plugin` line; 100 items amortized over 120 months are
12,000. The first template or transaction whose copies do not fit, and every one
after it, stays as written, and `bea check` reports one error at the first with
their number. The hosted ledger has the same limit, counted across all of its
`plugin` lines.

A plugin can also consume a written directive and keep no copy of it:
`fava.plugins.amortize_over` keeps no part of a transaction dated after today,
and `close_tree` drops the close of a parent account that was never opened.
Every read of the loaded ledger (`list`, `query`, reports) then misses the
line, while `grep` finds it. `--on-disk` still lists it, with `SOURCE` reading
`held back by PLUGIN` (JSON `"held_back_by": "PLUGIN"`, absent on every other
row), so it is not taken for loaded data; `--details` heads it with the same
words. Plain `list` keeps the loaded answer. The `add` that writes such a
directive succeeds and says so in its warnings (JSON `warnings`), naming the
line, the plugin, and a date after today when the entry has one, so checking
the write with a plain `list` does not lead to adding it twice.
`bea add transactions` ignores `held_back_by` on input, like `generated`.

A plugin can also edit a written directive in place, keeping its line:
`fava.plugins.amortize_over` turns a transaction into its first month (`"Annual
policy (1/3)"`, a third of the amount), `fava.plugins.link_documents` adds a
`^dok-…` link, and a local categorizer or `rename_accounts` renames an account,
a payee or a tag. Plain `list`, `query` and reports show the edited entry.
`--on-disk` reads every row as its lines write it, before the ledger's plugins
run: the accounts, payee, narration, flag, tags, links, metadata and amounts
that the table, the JSON, `--details` and every filter (`--account`,
`--search`, `--tag`, `--link`, `--flag`) use are the written ones. So an
amortized line lists as `"Annual policy"` with its full amount, like the same
text dated after today, and `--on-disk --account Expenses:Uncategorized` finds
the leg a categorizer reads as another account, the name `bea update`
retargets.

A plugin can also leave several entries at one line on one date, such as a
transaction it edited and a copy, or its two halves. `--on-disk` lists the
directive once, as its lines write it. Plain `list` shows every loaded entry
and marks all but one of them `generated`: the one left unmarked is the entry
that reads as the line writes it, or the first when none does. `bea update`
changes a directive there only when exactly one loaded entry reads as the line
writes it, and otherwise refuses; edit the entry in the file instead.

The transaction table shows signed amounts by account and currency, with the
cost basis and price that tell one lot from another — `5 HOOL {50.00 USD,
2024-02-01}`, `1 HOOL @ 60.00 USD` — spelled the way `--details` and the ledger
spell them. Booking normalises a `@@` total into a per-unit `@`, so the table
shows what the ledger holds rather than what was typed. With `--account`, the
amounts column is labeled `MATCHING POSTING AMOUNTS` and shows only those
postings. Under `--json`, `postings` always stays the complete entry
— the counterparty legs are what make a transaction readable — and `--account`
adds a `matching_postings` array holding exactly the postings the filter
selected, in entry order; without `--account` the key is absent.
`bea add transactions` ignores it on input, so a filtered listing can be fed
straight back in. A posting whose ledger line leaves its number to booking
(an omitted cash leg, or `Assets:Broker HOOL {5 USD}` beside an explicit cash
leg) lists the booked amount with `"inferred": true` in its `units`, when it
is the transaction's only such posting; an undated lot's quantity is always
marked. The key is absent from stated amounts, including a quantity whose
cost or price booking filled in (`3 HOOL {USD}`), and from legs where one
line booked several postings or several lines were left open, since bulk
input lets only one posting per row omit its number. `bea add transactions`
writes a posting marked `inferred` number-less again, so booking infers the
same amount: a `{{100.00 USD}}` purchase of 3 units does not come back as a
`-99.99999999999999999999999999 USD` literal that every report then prints
to 26 decimals, and an interpolated lot quantity stays undated (booking dates
a stated quantity's lot with the transaction date, so two such purchases
would no longer form the one lot a later partial sale reduces). It refuses
the row (`Row N, postings.<i>.units`) when the stated number is not what
booking then interpolates, as when another posting was edited; drop the key
to write the number as stated instead. A lot date the line leaves to booking
is `null` in JSON, as `add transaction --json` reports it: booking dates the
lot a purchase opens or extends with its own transaction's date, so
`3 HOOL {100.00 USD}` lists `"date": null`, and a row replayed under a new
date opens a lot dated that day instead of growing the original lot, which
would make every new share look as old as the first. An unedited replay books
the same lot. A date the line writes (`{100.00 USD, 2024-06-01}`) is listed,
and so is the date of a lot a posting reduces (`-6 HOOL {}`), which selects
the lot sold. The table and `--details` show every lot date as the ledger
holds it. `--details`
labels its output as transactions rendered in Beancount syntax and shows every
posting and its metadata, including inferred amounts; only an undated lot's
inferred quantity is left open, so the text reloads as the same lot, and so
is a quotient leg the pasted text could not balance (below). An
inferred amount that booking left as a division quotient (the omitted cash
leg of `90.00 EUR @@ 100.00 USD`, or of a `{{100.00 USD}}` purchase of 3
units, books `-99.99999999999999999999999999 USD`) shows in the table and in
`--details` at the precision its transaction states that currency in,
`-100.00 USD`; JSON keeps the booked number. So does one booking padded with
the zeros of a tolerance: a preset ledger's `*:0.001` books the omitted leg
beside `Expenses:Food 30 USD` at `-30.000 USD`, which shows as `-30 USD`. So
does one units times a per-unit price or cost books with the places of both:
the cash leg of `100.00 EUR @ 1.10 USD` books `-110.0000 USD` and shows as
`-110.00 USD` where the reports print cents, and of `2.5 FUND {10000 JPY}`
in a whole-yen ledger `-25000.0 JPY`, which shows as `-25000 JPY`; a nonzero
digit is never dropped. A padding transaction's amounts show the same way:
the `-4.500 USD` a pad inserts after that `-30.000 USD` leg shows as
`-4.50 USD` where the reports print cents. The pasted text balances within its tolerance, and
its reports keep the ledger's precision instead of printing the currency to
26, 4 or 3 decimals. A quotient whose transaction states that currency only
in whole numbers (`90 EUR @@ 100 USD`, `{{10000 JPY}}`) shows as `-100 USD`
in the table, but that literal brings no tolerance for the residue it drops,
so unless the ledger's `inferred_tolerance_default` covers it
(`bea init --preset` writes `*:0.001`), `--details` leaves the leg open with
its currency, `Liabilities:CreditCard  USD`, and booking infers the same
amount again. Amounts on opposite sides are not combined into
a zero total.


## Adding directives

`bea add <type>` appends to the resolved entry file only after the complete
candidate ledger passes Beancount parsing, booking, and validation. Relative
includes and document paths keep their original meaning. Unknown or closed
accounts, invalid currencies, unavailable cost lots, and unbalanced transactions
leave the original bytes unchanged. Account typos include suggested matches.
Account syntax follows Beancount: colon-separated segments with an uppercase
root; each subaccount starts with an uppercase letter or digit. Unicode
letters and configured root names are supported, and so is any other non-ASCII
character Beancount itself loads after a segment's first character, such as a
combining mark that has no precomposed letter, except Unicode whitespace.
Unicode spaces such as U+00A0 (NO-BREAK SPACE) are refused even in an existing
account Beancount loads; rename that account in the ledger before `add` can
reference it. `add open` refuses Unicode format
characters in new names, including U+200B (zero width space), ZWJ and ZWNJ. Existing
accounts containing them remain usable; an unopened name gets visible escapes
and a code-point explanation instead of an unusable `add open` remedy.
An account name written in a
different Unicode normalization than the ledger uses — NFC where the ledger has
NFD, which is what a name taken from a macOS file path looks like — resolves to
the same account instead of a false unknown-account error, and the new
directive is written NFC. Only `bea` reads the two spellings as one account:
when the ledger spells the name in another normalization than the new line,
other Beancount tools such as stock `bean-check` report that line as an unknown
account, so a ledger they accepted stops being valid for them. The write still
succeeds, and says so in a note on stderr (`warnings` under `--json`) naming
both spellings as escapes, for every `add`, bulk row, and import; re-save the
ledger as NFC to keep it valid elsewhere — `format -i` does not renormalize.
Amount strings use decimal notation
(e.g. `1000`, not `1e3`) in command arguments, bulk JSON, and imports,
including units, costs, and prices; scientific notation is refused on every
path with the same message. Bulk JSON amounts and tagged `number`/`amount`
metadata, like `--posting`, also refuse underscores (`1_000`) and non-ASCII
digits (`٤٥`, `１０`). A number written without its leading zero (`.5`) is
read as `0.5`, and a typographic minus (U+2212 `−`, which bank statements,
PDFs, spreadsheets and chat answers write and which looks the same as `-`) is
read as `-`, as `bea import` reads it: `--posting 'Expenses:Food −10.00 USD'`,
`add balance --amount '−25.00 USD'`, a bulk `amount`, `units.number` or tagged
metadata number, and an opening balance are written with the ASCII sign,
and between two numbers it subtracts (`10.50−0.50 USD` is `10.00 USD`).
Quoted text, comments and account names (`Assets:Bank:A−B`) keep it as typed.
A currency is never upper-cased for you: one typed in the wrong case in
`--posting` (units, cost or price, `12.50 usd`, `2 VTI {100.00 Usd}`),
`add balance --amount` or a bulk `amount` is refused with exit 2, as `add
price` and bulk `units.currency` refuse it, naming the word as typed (`'usd'
is not one commodity; …`) and the spelling it would be (`Did you mean
'USD'?`).
A currency sign is never stripped for you either: `$12.50`, `-$12.50`,
`12.50 $` or `€12.50` in `--posting`, `add balance --amount`, a bulk
`amount`, `add price --amount`, `add custom --value amount:…` or `init
--opening-balance` is refused with its usual exit code, quoting the amount as
typed and the code to write after the number (`write '12.50 USD'`). The code
is the commodity the sign names when it names one (`€` is EUR), else the
ledger's sole operating currency when the sign may stand for it (`$` on a
USD, CAD or AUD ledger, `¥` on a JPY or CNY ledger), else a `CURRENCY`
placeholder. Where a number alone already takes the operating currency
(`--posting` units, `init --opening-balance`), the refusal says so. A number
written with a decimal comma beside the sign (`€12,50`, `-€0,99`,
`€1.234,50`, `1.234,50 €`) is quoted whole, in one refusal, and the number to
write is the same amount with a decimal point and no point grouping (`write
'1234.50 EUR'`), as `bea import` reads such a cell; a comma that groups in
threes (`€1,000`, `$1,500.00`) is kept, because `bea` reads it that way.
Without a sign, a number whose comma can only be a decimal comma, because
points group its thousands in threes before it (`1.234,50`, `-1.234.567,50`),
one or two digits follow it (`12,50`, `12,5`, `0,99`), or only a zero stands
before it and three digits follow (`0,250`, which Beancount itself reads as
250), is refused the same way in `--posting` (units, `{…}` and `{{…}}` costs
with or without a lot date, `@` prices, arithmetic), `add balance --amount`
(tolerance included), a bulk `amount`,
`add price --amount`, `add custom --value number:…`/`amount:…` and `init
--opening-balance`, with its usual exit code: once per amount, quoting it as
typed and naming the number `bea import` reads from the same text (`write
this number as 1234.50`), never a cost's `Duplicate cost` or the lexer's
`Invalid token`. A number either reading fits (`1,5000`, the Indian
`1,00,000.00`) is told both ways to write it, a fraction after a decimal point
or no separators; a comma grouping in threes (`1,000`, `1,234.50`, `12,500`)
is read as one. The number is never rewritten for you.
An amount is never reordered for you: one written with its commodity code
first, as statements and invoices print it (`EUR 12.50`, `-EUR 12.50`, `EUR
-12.50`, `CHF 1'234.50`), in `--posting` (units, `{EUR 100}`, `@ EUR 1.15`),
`add balance --amount`, a bulk `amount`, `add price --amount`, `add custom
--value amount:…` or `init --opening-balance` is refused with its usual exit
code, quoting it as typed and the spelling to write (`write '-12.50 EUR'`,
`write '{100 EUR}'`), with the number as `bea` reads it (`EUR 1.234,50` is
`1234.50 EUR`).
A no-break space (U+00A0),
narrow no-break space (U+202F) or thin space (U+2009) between a number's
digits is a thousands separator, as `bea import` reads it: grouping in threes
(`1<U+202F>250.00`, `-12<U+00A0>345<U+00A0>678.90`) is read like `1,250.00` in
`--posting` (costs and prices included), `add balance --amount` (tolerance
included), a bulk `amount`, `add price --amount`, custom `number:`/`amount:`
values and `init --opening-balance`, and the number is written without it.
Anywhere else between digits (`12<U+202F>50.00`) it is refused, naming the
character and showing the number without it (`1250.00`, and `12.50` for
`1<U+202F>2,50`). Between fields in
`--posting` — after an account, or between a number and its currency — it is
still refused, naming it, because Beancount separates fields only with an
ordinary space or tab. An ordinary space inside a number is not read as
grouping, since Beancount ends a number at it: digits that single spaces group
in threes (`1 250,50`, `-12 345 678,90`, `1 250.00`) are refused on the same
paths quoting the whole number with its sign and showing the number `bea
import` reads from the same text (`-1250.50`), never the group after the last
space; a currency sign or code beside one is advised with all of it
(`€1 250,50` and `EUR 1 250,50` write `1250.50 EUR`); and digits that spaces
part otherwise (`1 2,50`, `1234 567,89`) are refused without a number, since no
one reading fits them. An apostrophe between digits, as Swiss and Liechtenstein
banks group thousands (`1'250.00`, `-12'345'678.90`), or the right single
quotation mark (U+2019, `1’250.00`) smart punctuation turns it into, follows
the same rule on the same paths: grouping in threes is written without it,
and anywhere else (`12'50.00`) it is refused naming it and showing
`1250.00`. A number grouped in threes either way with its fraction after a
decimal comma, as French, Belgian and Swiss statements write it
(`1<U+202F>250,50`, `1'250,50`), is refused naming the decimal comma and
showing the number these flags read (`1250.50`, which `bea import` reads from
the same text). The number shown keeps the sign typed before it, a
typographic minus written as `-` (`−1'250,50` shows `-1250.50`, `−12'50.00`
shows `-1250.00`). Quoted text, comments, account names and currencies keep it as
typed. A number grouped either way is read whole inside amount arithmetic,
so `10/(1'000 - 1'000)` is refused as a division by zero. Structured
`units.number` values, which refuse comma grouping, refuse these separators too. Bulk JSON amounts must be decimal strings or
integers — a JSON float such as `0.3` is refused naming the field, the row,
and the string form to send, because the double already carries binary
error. Bulk notation errors follow the normal row-validation and
`--partial` rules. JSON output — listings, `add` results (custom values and
balance tolerances included), typed metadata, import row amounts, query JSON
and CSV, and balance and report JSON — spells amounts in fixed-point decimal notation
(`0.00000001`, never `1E-8`) so tiny values can be fed back into input without
losing precision. Native posting
arithmetic such as `84/2 EUR` works and is written evaluated (`42 EUR`), as the
number Beancount books for that expression, decimal places included:
`45.60*0.5 USD` is written `22.800 USD` and `45.60/0.5 USD` `91.2 USD`. Those
digits set the report precision and the balance tolerance just as the typed
expression would (a `balance` of `45.60/0.5 USD` accepts `91.24 USD`), so type
the result, such as `22.80 USD`, to keep a ledger in cents. A
quotient that does not terminate, such as `100/3 USD` in a `--posting`, a bulk
`amount`, or `add balance --amount`, is refused and nothing is written:
Beancount would store it rounded to 28 digits, and every report in that
currency would print that many decimals. The refusal names an amount to write
instead, such as `33.33 USD`. So is a balance tolerance:
`--amount '1000.00 ~ 1/3 USD'` is refused, naming `1000.00 ~ 0.33 USD`, while
`~ 1/4` is written `~ 0.25`. Costs and prices are judged the same way:
`{100/3 USD}`, `{{100/3 USD}}`, `@ 100/3 USD` and `@@ 100/3 USD` are refused
too. A `@@` total is judged as typed, so an exact total over units it does not
divide (`3 HOOL @@ 100 USD`) is still written. A zero divisor, literal (`100/0`,
`100/(0)`) or computed (`100/(2-2)`), is refused as a usage error before it
reaches the engine, because Beancount evaluates amount arithmetic while
parsing and a zero divisor crashes it.

Every write is staged into a hidden `.bea-*.tmp` copy beside the ledger and
moved into place only once it validates, so an interrupted write never leaves a
half-written ledger. A write whose `bea` process is killed outright (`kill -9`,
an out-of-memory kill) is abandoned too: the helper notices its parent is gone
and stops without committing, so a retry never records the entry twice. Only the destination and the files that include it,
directly or through other includes, get a staging copy; the rest of the include
graph is read in place, so a read-only shared directory of included files does
not block a write elsewhere. A failure while the copies load, such as a file
that is not UTF-8 or a plugin that exits, names the ledger's own files, never a
copy, which is gone by the time the command returns.
When a directory that needs a staging copy is not
writable, or the filesystem refuses the final replacement, the write exits
**3** naming the directory or file, and nothing is written. If the command is stopped, the staging copy goes with it:
the engine is told to unwind, and a later write in the same directory clears any
copy left by a kill that could not be caught, which is the only case a signal
handler cannot cover. A stop that lands while the ledger is being parsed ends
the engine at once with its staging copies removed, so a stopped write never
commits, with or without `--allow-errors`. The atomic replace itself is the
dividing line. A stop (SIGTERM, SIGINT, SIGHUP) that arrives during the replace
or after it never undoes the write or silences it. bea prints the write's normal
result, adds `Stopped (SIGTERM) after the write had completed; its result
stands.` on stderr, and exits 0, so a retry is never needed. A multi-file
`format -i` or `update transactions --apply` stopped after a rewrite ends before
the next file and exits **1**, listing the files it formatted and the ones it did
not attempt, or the rows it wrote and the ones it did not; re-running it does
the rest. A helper that cannot finish within 5 seconds of a stop is killed by
bea, and the write then exits **4**, its outcome unknown. Only a
`kill -9` of the helper itself in that moment can end it unreported: SIGKILL
cannot be caught, so after one, check the ledger before retrying.

For split ledgers, keep `--file` pointed at the root and choose the included
destination with `--into`. Its path is relative to the root ledger's directory
and must match a literal include or include glob; a URL is refused with exit 2. When the root ledger
sits in a folder whose name Beancount reads as a glob (`Books [2026]`, see
[Checking, formatting, querying](#checking-formatting-querying)), the refusal names that folder
instead of advising an include no load could match. `--into` names one file,
not a pattern: an absent destination whose name holds `*` or `?`, or that is an
include's own pattern (`--into 'txns/*.bean'` copied from `include "txns/*.bean"`),
is refused with exit 2 before anything is written. A name with brackets alone
(`new [2].bean`) and an existing file of any name stay writable. An absent destination is
created only when a validated write succeeds; its parent directory must already
exist. Previews, rejected writes, and duplicate-only imports leave it absent.
New destinations are private (`0600` on POSIX). When `--file` names an included file anyway, a
write (`add`, `import`) that has no `--into` finds the ledger that
includes it — searching the file's directory and up to three above it (stopping
at a `.git` directory), each with its immediate subdirectories, checking at most
64 qualifying `.bean`/`.beancount` candidates — and runs through that root
with `--into` set to the file: the entry still lands in the named file, but it
is validated and deduplicated against the whole ledger, and a note says so (in
`warnings`, or `notes` for import, under `--json`). Such a write is the root's:
`target.file` names the root, as the same write with `--file` on the root and
`--into` does, and import memory is kept under the root, so both spellings
share one remembered mapping. That holds only when the including ledger defines what the file
reads: an account it opens, a plugin for entries the file posts to accounts it
never opens, or an option the file does not already set (beyond its title). A Fava
or forecast overlay that includes a working ledger and only adds entries is
not its root even when it repeats an option or names the forecast plugin, so
writes and failing reads stay with the ledger named, and a leaf below the
working ledger stops its climb there rather than at the overlay above. An
overlay loads on its own and adds to the ledger it includes: a plugin, or
entries naming accounts that ledger opens. Any other includer that defines
nothing is passed through, such as a year index whose month files post to
accounts the root opens, or one beside a new, empty month whose other files
hold only prices, events or commodities: a write on any month file runs
through the root above it. When two roots define what the file reads, whether
they include it directly or through a shared intermediate such as one year
index, the write exits **2** listing both, whatever the files are named; pick
one with `--file` and `--into`.

An encrypted root (`main.bean.gpg`) is not looked for this way, since only gpg
could tell what it includes. A write on `2025.bean` beside it is checked against
`2025.bean` alone, so an account the root opens is unknown there. When the file
lacks opens for accounts it uses, or opens none yet, the refusal does not advise
`bea add open`, which would open the account a second time. It names the
encrypted file, says that bea has not looked inside, and gives the command that
works if that file includes this one:
`bea --file main.bean.gpg <command> --into 2025.bean`. `bea add open` on such a
file still writes, since the two may be unrelated, and warns that the encrypted
one may open the account already: `bea --file main.bean.gpg check` tells. All
writes agree, `import` included, and none runs gpg to say this. A
plaintext ledger nearby that includes an encrypted file is different: which
ledger the write is checked against can depend on what that file includes and
opens, so a write with no `--into` decrypts it in memory.

`update` uses the same governing-root discovery, then locates entries across
that whole ledger and edits each in its existing file. It does not infer an
`--into` constraint from the file the command started on; its note names the
root it searched, not a destination.

Across one discovery request, the search allows 8,192 directory-entry and
metadata steps, 128 distinct reads of nearby ledger files that might include
the named one, 16 MiB per file and 64 MiB of file contents in total. The files
the named ledger includes itself are never candidates and spend none of this,
so a root with hundreds of month files writes like a small one; the closures
of candidates that do include it count toward the step and byte limits only.
Glob preflight reserves work for the native traversal
that follows it; repeated lookups reuse cached results. If discovery cannot
finish within those limits, a write exits **2** before
writing and asks you to name the governing root with `--file` and the included
destination with `--into`. An incomplete search cannot establish that a file
has no including root. Explicit root/destination selection skips discovery
and still validates the write against the whole selected ledger. A read that
fails on ledger errors still reports them and exits **1**; the root hint it
would add becomes a line saying the search did not finish.

Beancount applies `option "name_assets"` and the other root-renaming options
only while it parses the file that sets them, so an included file reads the
default roots unless it repeats them. A new destination on a ledger with renamed
roots starts with the root's `name_*` option lines. A write into an existing
include that lacks them is refused, and the error lists the lines to add at
the top of that file. Reads, `bea check` (plain and `--json`) and
`init --existing` say the same after that file's first account under a
renamed root, once per file.
Write checks and new-file seeds use NFC root names and the last valid option
values; a leading UTF-8 BOM does not hide the first option.

```bash
bea --file main.bean add transaction --into 2026.bean \
  --date 2026-08-02 -p "Expenses:Groceries 30" -p "Assets:Checking"
```

All add commands and `import` support this separation. Validation includes the
entire root ledger; the root and other included files are preserved. Changes
to an included file or to files matched by an include glob abort the write.
Successful additions never modify existing lines. Appended lines are written
where `bea format` would put them given the file's current contents, so a
formatted file stays formatted after an add; when a new amount or account is
wider than any before it, a later `bea format` realigns only the older lines.
A balance assertion with a `~` tolerance takes no part in alignment: an add
writes it single-spaced and `bea format` leaves it as written.
Writes respect the destination file's permissions: a read-only file produces
exit **3**, even when its directory permits replacement. This also applies to
import and to `bea format -i`, which replaces the file itself rather than
handing it to upstream's formatter. A read-only root can still validate a
writable `--into` file. A ledger on a read-only file system (a `:ro` container
mount, a mounted backup or disk image) is refused the same way by every
write — `add`, `update`, `import --apply`, `format -i`, `init` and
`price export` alike — with exit **3** and `Cannot write PATH: it is on a
read-only file system`, since no permission change can make it writable;
nothing is written. `doctor roundtrip`, whose scratch copies go beside the
ledger, the write lock directory and the engine install directory also name a
read-only file system as such instead of asking for a writable directory.

Beancount books one day's transactions in line-number order, whichever file
holds them, so an entry appended near the top of a short root books ahead of a
same-day entry further down an include. A sale at cost that would book ahead of
a same-day purchase of its lot in another file (the same account and commodity,
at a cost the sale's own can match), with too little of that lot held ahead of
it, would open a short position the purchase then covers, or fail to book. It
is refused instead: `add transaction`, `add transactions` (where `--partial`
rejects that row) and `import --apply` exit **1** with every file unchanged,
naming the purchase's `file:line` and the remedy, `--into` the purchase's file,
which appends after it. The destination is never chosen for you. A sale the
holdings ahead of it already cover is written where it lands, and so is one that
opens a short on a day whose later units of that lot only cover shorts the
ledger already holds.

A short bought back on the day it was sold is the mirror. Ahead of its sale in
another file, the cover opens a long lot, which the sale then closes: `check` is
clean and the income is right, but `report capital-gains` lists no gain. So an
option bought back or expired at a price (`@ 0.00 USD` too) is refused there by
`add transaction` and `add transactions`, with the sale's `file:line` and the
`--into` that appends after it. So is any cover that fails to book only because
of its place, such as one with `{}`; `import --apply` refuses those as well.
These are written, with a warning that gives the same `--into`:

- other covers of an option in an import;
- an option closed without a price, such as an assignment, where only the
  posting that the report asks a price for changes;
- shares, funds and coins at a price: an employee plan sold the same day says
  the same, and is right ahead of its sale.

A purchase, a vest and a cover of a short held before that day are written where
they land.

Payees, narrations, lot labels, string metadata, and the string fields of
`note`, `event`, and `custom` are written on one line: runs of CR/LF line breaks become spaces
in single adds, bulk JSON, and imports, so a pasted multi-line value can never
write a directive that breaks the file. That applies to a value given as its own
field — a bulk `cost.label`, a `--payee`. A posting fragment is refused instead:
a `--posting` argument or a bulk `amount` containing a line break (a lot label
spelled inside `{…}` included) exits with an error naming it, writing nothing. A sale's lot label is the exception:
it selects an existing lot, so it is matched — and written — exactly as
typed. Every other control character —
`ESC`, the rest of the C0 range including tab, `DEL`, and C1 — is replaced by
a visible `\xNN` rather than passed through, so text from an untrusted source
such as an imported bank export cannot drive your terminal. The Unicode
bidirectional overrides, embeddings and isolates (U+202A–202E, U+2066–2069) are
escaped the same way, as `\uNNNN`: a right-to-left override ahead of an amount
could otherwise reorder how the rest of a row reads. Arabic, Hebrew and other
right-to-left text is left as it is, and so are the line and paragraph
separators (U+2028, U+2029) inside a string. That matters most
in the `import` preview, which is the surface `--apply` is gated on: a
description carrying a cursor-movement sequence could otherwise redraw over the
rows above it and show you something other than what would be written. The
escaped form is what gets stored, so the oddity stays visible on later reads.
Quotes and backslashes retain their contents. Human tables also flatten line
breaks from existing entries without modifying the ledger. Diagnostics get the
same treatment in text mode: loader errors and warnings, error details, format
progress lines, and `list transaction --details` source lines show a document
name or include path's control characters as `\xNN`, while `--json` keeps the
exact value. A loader error or error detail stays on one line, so a line break
in such a path shows as `\x0a` there. The `import` and `update` previews'
diffs do the same for the ledger lines they show, except that a tab stays a
tab: it cannot move the cursor back, and a saved preview of a tab-indented
ledger then still applies with `patch` or `git apply`. Native `bea check`
output is upstream's own and passes through.

Examples below assume their accounts were opened and their dates, balances,
and document paths are valid for your ledger. Every add command, and `import`,
accepts `--allow-errors` for a semantic error already in the books, such as a
balance assertion that still fails; without the flag the write refuses and
names the existing errors. A write refused only for errors the books
already had says `The ledger already has N error(s); nothing was written.
Pass --allow-errors to write anyway.` It quotes those errors as the books
hold them, as `bea check` does; when the write would move a failing balance
assertion, a hint starting `With the proposed write (not written)` says what
the assertion would read instead. When those errors include a syntax
error, it says instead to fix the syntax first; when they include a pad that
names an unknown or inactive account, to open the account or correct the pad
first. Neither yields to the flag, and the refusal says so whether or not you
passed it. On a syntax error, import refuses both preview and apply without reporting rows
ready, even with the flag. An error the write itself would introduce —
an unknown account, a currency violation, a new balance failure — is refused
even with the flag. The two exceptions are the first halves of a two-step: the
staged pad of the pad flow below, and an account opened on a ledger that loads
`beancount.plugins.nounused` (alone or through `pedantic`). That plugin reports
an account until something uses it, so there `add open` needs `--allow-errors`,
reports `Unused account` as staged, and the account's first `add transaction`,
`add transactions` or `import` clears it without the flag; the refusals for a
missing account print the `add open` line with the flag. A budget (`add custom -t budget`) on an account the
ledger does not open is refused for the budget report's sake, not Beancount's, and the flag records it with a
warning (see [Budgets](#budgets)). Syntax errors and pad references to unknown or inactive accounts
are always rejected. An unterminated string in the append destination is
reported at its original file and line, even with `--allow-errors`.
A syntax error is text Beancount could not read; what it
reports about text it did read — an unknown option, a duplicate metadata key, an
unbalanced `pushtag` — is tolerated like any other existing error. An append
destination that ends inside `pushtag` or `pushmeta` is always refused, even
with `--allow-errors` or a leading UTF-8 BOM, because the new entry would
inherit that context. Close the push or choose another destination. A write
that breaks a balance assertion that held before it (an add, a bulk add, an
import, an update, or a pad on a subaccount) is refused, `--allow-errors` or
not, with a hint that says so (`The existing assertion at main.bean:8
held at 1000.00 USD before this write`) and names each entry the write adds or
rewrites that moves the account or one of its subaccounts before that day, with
the amount: if it is already recorded, leave it out; if it happened after the
statement, date it on the assertion's day or later. An added entry may also be
half of a [correction](#correct-a-transaction-already-written): where it turns
one of the ledger's transactions round, or may be the right form of one (the
same accounts on the same day, or the same words and amounts on another), the
hint names that transaction and the batch to write. A rewritten entry is
described by what the edit changes there, in the assertion's currency: its
posting to the account after the edit minus its posting before, which the
assertion already counted, so
retargeting a payroll's 500.00 leg onto a checking account it already paid
2500.00 into moves it by `+500.00 USD`, and an edit that changes nothing there
is not named. Its remedy is to leave the change out or, when the edit brings a
leg onto the account, to retarget that leg to an account outside it; never to
re-date the entry, which `bea update` cannot do and which would move the legs
the assertion counted too. When what breaks it is an entry the update leaves as
it is but takes the lot from (a transfer that no longer books), that entry is
named with the way to follow its lot, and the hint says the assertion fails
because that entry no longer books, or holds again once it follows. A pad of the
asserted account itself keeps the advice to review or edit that assertion. For
an opening adjustment, prefer an explicit atomic pad and balance:

```bash
bea add balance --date 2026-01-02 --account Assets:Checking \
  --amount "900 USD" --pad-from Equity:OpeningBalances
```

The pad defaults to the preceding day; `--pad-date` can select another date
before the assertion. Both accounts must be open by the pad date; a plugin that
opens accounts on first use, such as `auto_accounts`, opens them for the pad. If an
explicit pad date is before the account opens, move `--pad-date` to the open
date or later and keep the balance `--date` later than that pad date; moving
only the balance leaves an explicit pad date unchanged. When the
book already holds the asserted amount, `--pad-from` writes the assertion alone
and says so. A book that holds a different amount within the assertion's
tolerance is named with that amount. When an existing pad on the account already
fills the assertion from the same source, it writes the assertion alone with a
warning naming that pad and the amount it inserts; an existing pad from a
different source refuses. A written pad says what it inserts (`the pad inserts
154.08 USD into …`), at the decimal places the reports print that currency in. Liabilities, equity and income balances are negative in
Beancount, so an assertion that is exactly such an account's balance negated is
almost always a statement's positive figure. `add balance` names the sign in
that case (an account that is already in credit is told that instead). With
`--pad-from`, it refuses (exit **2**) and says what the pad would insert, unless
you pass `--force`. On a liability or income account it refuses the same way when
a pad already in the ledger would fill the assertion, naming the pad to delete
first if only this assertion could use it. Any other positive amount on a
liability or income account that holds a negative balance or none may be a real
credit, so it is not refused for its sign. A failed assertion's advice then says
how an amount owed is asserted (`-520.00 USD` for a statement's `520.00 USD`). A
pad that makes the assertion hold, written by `--pad-from` or already in the
ledger, is written with that same line as a warning, in `warnings` under
`--json`: the balance it was padded to counts toward net worth (or, on an income
account, against net profit). `bea import` judges the `balance` rows of a
[Python importer](IMPORTING.md#a-python-importer---config) the same way. A
generated opening adjustment for such an account with a positive amount also
offers the negative one. A balance assertion runs at the start of its day, so a
statement's closing balance is asserted on the following day. When the asserted
amount is what the account holds at the end of
`--date` but not at its start, the pad would only count that day's own
transactions twice: `--pad-from` refuses (exit **2**), names those postings and
the `--date` to retry with, which needs no pad, unless you pass `--force`. A
pad already in the ledger that would fill the assertion is refused the same way,
naming that pad and, if only this assertion could use it, telling you to delete
it first; `bea import` refuses a Python importer's `balance` row
by the same rule. A liability's or income account's closing balance typed as a positive figure is
refused the same way, with the negative `--amount` to retry with as well.
Beancount cannot pad a commodity that the account, or an account under it,
holds in lots at cost when the assertion runs, because the padded units would
have no cost. `--pad-from` refuses that case before writing (exit **1**, with or
without `--force`). It lists the lots at the ledger's precision and gives the
`add transaction` that records the gap, then the `add balance` to run without
`--pad-from`. Missing units leave their cost and acquisition date to fill in,
which only the statement has. Units that left name the lot they reduce: the
oldest that covers them, or the oldest in turn until they are covered. Name
another lot if the statement does. The lot is `{}` where that is enough: the
account has one lot, gives up all of them, or books them FIFO, LIFO or HIFO. If
`--pad-from` is an asset account that holds the commodity too, the transaction
transfers the lots at their cost. Both commands are tried on the ledger before
they are printed. When it takes no such transaction, for example because a later
assertion counts those units, its reason is printed instead of a command. A
plain `add balance` that a pad already in the ledger
would fill (one staged with `add pad`, or one an earlier assertion used for
another currency) is refused the same way, naming that pad's line. When the pad
is staged for this assertion alone, it also says to delete that pad first, since
once the units are recorded it has nothing left to fill. Units that the
assertion day's own postings bring are not missing: a closing balance beside
lots is refused for its date (exit **2**), as one in cash is, and `--force` then
gives the `add transaction` for units the account did hold before that day. A
currency held without cost, such as cash in a brokerage account, pads as usual.

A balance assertion in a currency counts only that currency, not what else the
account holds. A retirement or brokerage statement leads with a total in money,
and `922.50 USD` asserted on an account that holds 20.500 VFIFX and no cash is
`922.50 too little`. When the amount is what the account's units are worth, alone
or together with its cash, the failure says so and gives the `add balance` to run
instead, one for each commodity in each account that holds it, such as
`--amount '20.500 VFIFX'`. A pad would put that amount of cash beside the units
and count their value twice, so `--pad-from`, and a pad already in the ledger,
refuse it (exit **2**) with the same commands, unless you pass `--force`. The
units are valued as the reports value them, at the latest price by the
assertion's day or the day before it, or at cost, and the amount may be off by
the rounding of each holding to the cent or by the assertion's own tolerance.
When the ledger has no price for the statement's day and the amount gives one, an
`add price` command follows. A pad to any other amount is written. If the account
held units and none of that currency before, a warning says so, with the
assertions to write if the amount is what the statement says the units are worth;
a failed assertion says it too, before the usual advice. A currency is not a
holding here, with a cost (`100 EUR {1.10 USD}`) or without one, and units with
neither a cost nor a price are left out. `bea import` judges a `balance` by the
same rule.

Under `--json` every `add balance` answer has one layout: `directive` is the
assertion and `pad` the inserted pad (or `null` when none was written), each in
the shape `list balance` and `list pad` return, beside `written`, `duplicate`
and `source`. A written `pad` also carries `amount`, the units it inserts.
Under `option "plugin_processing_mode" "raw"` Beancount processes no pads, so
`--pad-from` warns that the pad inserts nothing and names the balance the
account keeps; `amount` is `null` and no insertion is printed. In that mode it
writes the assertion alone when the book already matches or when an existing
pad from the same source is already waiting for the assertion, and refuses one
from another source, so no second pad goes unused once the raw mode is dropped.
Raw mode also skips the balance checks, so a plain `add balance` the book does
not meet is written with a warning naming what the account holds (or the pad
waiting for it, which inserts nothing), and so is one that a pad an earlier
assertion used would otherwise fill. Raw mode runs exactly the `plugin`
lines the ledger lists: with `plugin "beancount.ops.pad"` pads are processed
and `add balance` answers as it does by default, and with
`plugin "beancount.ops.balance"` assertions are checked.
With `plugin "beancount.ops.balance"` listed but not `beancount.ops.pad`,
`--pad-from` on a book that does not meet the assertion is refused (exit
**1**), naming the pad plugin it lacks, and a failed assertion's advice offers
no `--pad-from` command. Raw mode runs its plugins in the order listed, so the
same holds when `beancount.ops.balance` is listed before `beancount.ops.pad`:
the checks run before anything is padded, and the refusal says to list the pad
plugin first. A lone `add pad` that raw mode does not process is no
`Unused Pad` there: it is written with a warning that it inserts nothing (with
the pad plugin listed it is refused as below). `bea import` warns the same
way in `validation_warnings`, naming the row: a pad row inserts nothing, and a
balance row the book does not meet stays `new` with what the account holds.
A staged pad still waiting for its balance refuses the write, naming it. A pad
fills only the first later assertion in each currency, so an assertion between
`--pad-date` and `--date` is named as the reason the pad went unused. Ordinary
`add balance` remains a strict assertion: review missing transactions before
choosing to create an adjustment. A lone `add pad` is refused with the
`add balance --pad-from` command that writes it with its balance: the pad's
account, source and `--pad-date` filled in, with the `--file` and `--into` that
reach the same ledger, leaving the balance `--date` and amount to supply.
Advanced users can stage `add pad --allow-errors`,
add the later balance, then run `bea check`. The staged pad reports `Unused Pad`
until a matching balance consumes it; complete that pair before other writes.
Several pads can wait on one account, one a month for example: each fills from
the balance dated after it and no later than the next pad, as its warning says.
While another pad waits, `add balance` needs `--allow-errors` too.
Balance amounts accept native tolerance syntax, for example
`--amount '1538 ~ 1 EUR'`. The assertion succeeds only within the supplied
nonnegative tolerance. This also works with `--pad-from`.
Balance amounts accept pasted Unicode space separators, such as U+00A0
(no-break space), and write ordinary spaces between tokens. Between digits a
no-break, narrow no-break or thin space groups thousands instead
(`-1<U+202F>250.00 ~ 0.01 EUR` is -1250.00), as an apostrophe does
(`5'000.00 CHF`), and is refused when it does not group them in threes.
Concurrent CLI writers use persistent locks under `$XDG_CACHE_HOME/bea/locks`
(default `~/.cache/bea/locks`), keyed by the identity of each file's
directory plus its case-folded name, so every spelling of one path — `Books`
and `books` on a case-insensitive volume, a symlinked directory — takes the
same lock. No lock files are created in ledger directories. Locks remain in
the cache after release so waiting writers always coordinate through the same
file. Writers queue rather than refuse one another: a command that reads the
ledger to decide what to write — `add price`, `add balance`, `add open`,
`add commodity`, `add close`, `add pad`, `add note`, `add event`,
`add document`, `add custom`, `add transaction` with an inferred currency,
`add transactions`, `import --apply` — takes the lock before that read, so
unrelated `bea` writes started together all land, and a repeat of any of these
single directives is reported as already recorded. One of these
that ends up writing nothing removes a lock file it created itself. Each
writer also holds an advisory lock on the directory of every file it writes,
so writers whose `XDG_CACHE_HOME` differs — two OS users, containers or
sandboxes sharing one ledger — still queue. That second lock needs `flock` on
a directory the writer can read: on Windows, or on a filesystem without it,
writers must share `XDG_CACHE_HOME` to be serialized. When the lock directory
cannot be created or written — a read-only cache
root, a file in the way — the write is refused with exit **3** naming it;
make it writable or set `XDG_CACHE_HOME`. On a read-only file system (`docker
run --read-only`) the refusal says so and asks for `XDG_CACHE_HOME` on a
writable disk. A lock file that is not a regular
file (a directory, a named pipe) is refused the same way, naming the lock file;
remove it and retry. A writer that finds either lock held
waits for it, but not forever: after about a second it prints `Waiting up to 60
seconds for another bea write on PATH ...` on stderr (JSON mode stays silent, so
stderr remains one object), and after 60 seconds it gives up with exit **4**,
having written nothing. `BEA_LOCK_TIMEOUT` sets a different number of seconds;
`0` refuses at once instead of waiting. Stop any older CLI writers before
deleting their leftover
`.FILENAME.bea.lock` sidecars. An external edit detected before replacement
produces exit **4** and is preserved. The locks coordinate `bea` writers only:
an editor or script that does not take them is caught by the final
compare-before-replace check in most cases, but can still slip a change in
between that check and the replacement and lose it.

```bash
bea add transaction "Coffee" \
  --date 2026-04-30 \
  --posting "Expenses:Food 12.50 USD" \
  --posting "Assets:Cash -12.50 USD"

# With payee, flag, tags, and links
bea add transaction \
  --date 2026-04-30 \
  --payee "Blue Bottle" \
  --narration "Coffee" \
  --flag "!" \
  --posting "Expenses:Food 12.50 USD" \
  --posting "Assets:Cash -12.50 USD" \
  --tag trip \
  --link "^inv-001"
```

```bash
bea add open --date 2026-01-01 --account Assets:Reserve --currency USD
bea add open --date 2026-01-01 --account Assets:Revolut --currency USD --meta 'cash-flow-role:cash'
bea add close --date 2026-12-31 --account Assets:OldAccount   # refused while it still holds a balance; --force closes anyway
bea add balance --date 2026-04-30 --account Assets:Cash --amount "1000 USD"
# Advanced two-step pad: complete the pair before adding anything else
bea add pad --date 2026-01-01 --account Assets:Savings --source Equity:OpeningBalances --allow-errors
bea add balance --date 2026-01-02 --account Assets:Savings --amount "50 USD"
bea add note --date 2026-04-30 --account Assets:Cash --comment "ATM withdrawal"
bea add event --date 2026-04-30 --type location --description "New York"
bea add price --date 2026-04-30 --currency BTC --amount "62000 USD"
bea add commodity --date 2026-01-01 --currency VFINX --meta 'name:Vanguard 500 Index'
bea add document --date 2026-04-30 --account Assets:Cash --filename "receipts/april.pdf" --tag trip --link "^inv-001"
```

`add close` judges every account the write closes. Under the `close_tree`
plugin that includes the open descendants it closes with the account, and the
refusal names each funded one with what it still holds, so a single attempt
shows every balance to move and everything `--force` would close. A close
dated before a later transaction or pad on any of those accounts is refused
for its date instead: the refusal names that posting and the date to close on
or after, without a balance, a move-out, or `--force`. A close that ends a
budget, on the account or on a parent whose last open account it closes, is
written with a warning naming each such budget line dated before the close and
where it is, since `bea report budget` counts that budget only through the
close day (see [Budgets](#budgets)).

`add transaction` defaults to today's date. Its positional argument is the
narration, so without `--date` a narration that is a date (`2026-01-05`,
`01/05/2026`) is refused (exit 2) rather than written today, and one that is
an account or an amount is written with a warning that postings go in `-p`.
One posting may omit its amount;
Beancount infers the balancing amount, rounded to the coarsest amount with
decimals that the entry writes in that currency: `12.34 USD` and `2.5 USD` leave
`-14.8 USD`, not `-14.84 USD`. `add transaction` and `add transactions` write
such an entry with a warning naming the leg, the exact amount and the amount to
write out (`2.50 USD`). When a numbered posting omits its
currency, the CLI uses the account's sole allowed currency, otherwise the
ledger's sole operating currency. Ambiguous currencies require an explicit
symbol, and so does a posting with a cost or a price when that default would be
the rate's own currency: `3 {80 USD}` is refused (exit 2) rather than written as
`3 USD {80 USD}`. A typed commodity held at a cost or priced in itself is
refused the same way (exit 2, naming the posting, nothing written):
`10 USD @ 2 USD`, `10 USD @@ 20 USD`, `10 USD {2 USD}` and even `10 USD @ 1 USD`.
Beancount balances such a posting by the rate's weight, not its units, so the
books stop summing to zero. Drop the price or cost, or name the commodity
really bought (`10 EUR @ 2 USD`). A cost that names no currency (`{}`,
`{2026-01-10}`, `{"label"}`) is judged by what it books: on a deposit or a card
charge, booking fills it in as the units' own currency, so
`Liabilities:Card -8.00 USD {}` is refused the same way rather than written as
a dollar lot that `report holdings` would list. A sale that names its lot
(`Assets:Broker -5 AAPL {}`) still writes. `add transactions` refuses such a row,
and `bea import` marks such an importer row
`invalid`. A lot's date is the day its units were acquired, so a posting that
opens or adds to a lot dated after its own transaction
(`Assets:Broker 2 HOOL {100.00 USD, 2026-06-01}` on a 2025-06-01 purchase) is
refused the same way, naming both dates: drop the lot's date so booking dates
it the transaction's day, or date the transaction on the lot's day.
`add transactions` names such a row at `postings.<i>.cost.date`. A lot dated
before its entry, such as a transfer-in that keeps the original purchase date,
still writes, as does a sale that selects a lot by its date, whatever that
date is. An in-kind transfer or a split keeps that date too, so a transaction
that reduces a commodity's lots in a posting with no price (a move, not a sale)
and adds the commodity back at a cost with no date
(`Assets:OldBroker -10 VTI {}` beside `Assets:NewBroker 10 VTI {}`, or
`{100.00 USD}` there) is refused the same way: booking would date the new lot
the transaction's day. The refusal names the reduced lots with their dates and
gives the postings to write, one per lot
(`Assets:NewBroker 10 VTI {100.00 USD, 2023-01-10}`), or the total-cost form
for a split (`20 VTI {{1000.00 USD, 2023-01-10}}`), or two lots whose costs
sum to the total where it does not divide evenly into the new units (see
below). A cost per unit the posting states is kept, with the date, when the
units at that cost come to what the moved units cost; one that misses it, as
`30 VTI {33.3333 USD}` misses 1000.00 USD by 0.0010, is replaced by the lot's
own cost in those forms, as is a total that misses it, and the refusal says by
how much it missed. When several lots move in one transaction, each new posting
gets the lot its cost names, per unit or in total, whichever line the lot
stands on; postings whose costs do not tell the lots apart (`{}`, or two lots
at one cost) take them in the order the lots leave the transaction. One refusal
names every posting to rewrite. Units bought in the same transaction, or given
up as a fee, are no part of the move: a purchase keeps the transaction's own day
and is not named. A shop's entry that sells goods and takes others back moves
nothing either, and is told the lots those left (see
[Investment postings](#investment-postings-and-metadata)). A split with cash for a
fraction of a share is refused with two entries to write, since the fraction is a
sale and the new shares do not carry its cost. `Assets:Broker -21 ACME {}` and
`Assets:Broker 10 ACME {}` beside `Assets:Cash 40.00 USD` and
`Income:Gains -2.00 USD` are told the split whole
(`10.5 ACME {76.00 USD, 2023-10-10}`), then the half share sold
(`-0.5 ACME {76.00 USD, 2023-10-10} @ 80.00 USD`), which is what
`report capital-gains` lists. The typed gain says how large the fraction is. With
the gain left open nothing does, so the refusal says `If the split was 1 for 2`
where one usual ratio leaves that many whole shares, and leaves `UNITS` and
`FRACTION` to fill in where several do, or none. Where the whole shares are what a
usual ratio gives with nothing over, or all the money is typed as income, it may
be a dividend, so the posting that carries the whole cost is given first. Amounts
that fit no fraction are told the lot's date and no cost. A return of capital and
a spin-off put the lot back at another cost and keep its date too, so with the
date left out they are refused the same way, and the posting to write has the cost
typed and the lot's date
(`Assets:Broker 10 VTI {95.00 USD, 2023-01-10}` beside `Assets:Cash 50.00 USD`).
Units back at another cost are a sale and a repurchase, which writes, only when
the transaction books the difference: an account under the ledger's income root
(`name_income`) takes at least half of it, or an expense account does for a
loss. Cash, another lot, an equity account or a dividend beside the move
realizes nothing. Into an account holding none of the
commodity yet, the same move gets this refusal rather than Beancount's
`Failed to categorize posting 2`. Out of an account booked `"NONE"`
(or under `option "booking_method" "NONE"`), which matches no lot, a posting
with no price that reduces the account's net holding moves the one held lot at
its cost number (and label or date, when it names one), the lot
`report capital-gains` reads for such a reduction; a `{}` there takes the cost
the other legs fill. Such a posting cancels the lot only with the lot's date,
or it opens a short beside the lot dated the transaction's day, so the refusal
gives that posting dated too
(`Assets:OldBroker -10 VTI {100.00 USD, 2023-01-10}`), and for `{}` it says
NONE booking never fills `{}` from a held lot. When several held lots or none
match, the refusal lists the account's lots and asks for the cost and date of
the one moved. A reduction larger than the holding is written as before.
`add transactions` names such a row at `postings.<i>.cost`. A move that writes
a date, even the transaction's own, still writes, as do a sale with a price that
buys the commodity back, a buy-back at another cost whose difference is booked
as income, a purchase, and a swap into another commodity, which may be a ticker
change and is then answered with a warning (see below). Other directive types
keep their explicit dates. Only `add transaction` defaults the date to today;
the other types require it. The transaction flag defaults to `*`; `!` marks an
entry for review.

Tags, links, flags and commodities are written as bare tokens, so each value
must be exactly one. A tag or link takes an optional leading `#` or `^`, then
letters, digits and `- _ / .`; a flag is one of `* ! & # ? %`, a capital
letter, or `txn`; a commodity is Beancount's commodity name, such as `USD`,
`NT.TO` or `/6J`. Repeat the option for several values. A space, a second
sigil (`--tag 'a ^b'`), a comma (`-c EUR,GBP`) or a line break is refused with
exit **2** naming the option, and the file is unchanged; `add transactions`
rejects such a row the same way it rejects any other invalid row. `list`
filters follow the same grammar: a `--tag`, `--link`, `--flag` or `-c` value
that cannot be one token exits **2** rather than answering an empty list
(`-c` still matches regardless of case). As a last
check, every write reads each rendered directive back and refuses one that
would land as more than one directive.

Narration is optional. Omitting `--narration` records empty text, displayed as
`(no narration)` in the table; `--payee` can still identify the other party.
Supply `--narration "Coffee"` when the purpose would otherwise be unclear.

Currency exchanges need a price annotation, for example
`-p 'Assets:Euro 100 EUR @ 1.08 USD' -p 'Assets:Checking -108 USD'`. Use the
actual rate for that transaction. A multi-currency imbalance includes this
hint; the CLI never inserts a rate to force the postings to balance.

Document paths resolve relative to the file containing the directive. With
`--into years/2026.bean`, `--filename receipt.pdf` means `years/receipt.pdf`
beside that included file. Missing-document errors name this directory.
`add document` takes a relative path that stays inside the root ledger's
directory: an absolute path or one that climbs out with `..` is refused, and
so, with exit 2, is a path that names a folder (`receipts/`, or `.`) rather
than a file in it; `bea import` marks an importer's document row that names a
folder invalid. `bea check` reports any document that resolves outside that
directory, quoting the path as written. Documents Beancount finds through an
`option "documents"` folder outside that directory are reported once, at the
option's line, however many files the folder holds.

A file the root's `option "documents"` folder already lists for the same
account and date (`statements/Assets/Checking/2026-01-31.stmt.pdf` under
`option "documents" "statements"` for `Assets:Checking` on 2026-01-31) is
attached without a directive, and one would list it a second time in `list
document`, BQL and every journal while `bea check` stays green. `add document`
therefore writes nothing for it, however the path is spelled and through
`--into` as well: it prints `Document already listed by option "documents" at
FILE:LINE (PATH, ACCOUNT, DATE); nothing was written.`, exit **0**, with
`written: 0`, `duplicate: true` and a `source` naming the option's line with
`"option": "documents"` in JSON. With `--tag` or `--link`, which a listed file
cannot carry, it is refused with exit **2** and nothing written: keep such a
document outside the dated layout, in a folder outside the option's tree or
under a name that does not start with the date. The same file under another
account or date, an undated name, and a file outside the folder are written
as before.

Under `option "plugin_processing_mode" "raw"` Beancount runs
`beancount.ops.documents`, which lists a documents folder's files and checks
that each document's file exists, only when the ledger lists
`plugin "beancount.ops.documents"`. Without it no read lists a folder's files,
so `add document` writes the directive for one, with `--tag` or `--link` too,
and a path that names no file is written (exit **0**) with a warning, in text
and in `--json` `warnings`, naming the path it resolves to. `bea import` warns
the same way in `validation_warnings`, naming the row. With the plugin listed,
both answer as they do by default.

Use repeated `--meta` options for native Beancount transaction metadata:

```bash
bea add transaction -p 'Expenses:Groceries 30 USD' -p 'Assets:Checking' \
  --meta 'receipt:R-42' --meta 'reviewed:TRUE' \
  --meta 'rate: 1.125' --meta 'received: 2026-09-01'
```

Each argument contains one `key:value` pair. Bare text such as `note:hello`
or `receipt:IMG_1234.jpg` becomes a string. Valid native numbers, booleans,
dates and amounts retain their types, including when single-add JSON is reused
for bulk entry. A type is kept only when the whole value is one plain literal:
a decimal such as `3`, `-5` or `1.25`, `NUMBER CURRENCY` such as `5 USD`, a
date, or `TRUE`/`FALSE`. Anything Beancount would have to compute, normalize
or cut short is the text typed — an invoice number `2024-001`, a zip code
`02134`, a phone number `555-1234`, `1/3`, `1,000`, `5USD`, or a memo with a
`;` in it — so a reference number is never stored as arithmetic. Inner quotes
force a string, e.g. `--meta 'code:"1234"'`;
`--meta 'note:""'` writes an empty string. The quoted text is stored as typed:
only `\"` and `\\` are escapes, for a quote and a backslash, so a quoted
Windows path or regular expression keeps every other backslash. Repeat `--meta` for different keys;
keys must be distinct and cannot use the reserved source fields `filename` or
`lineno`. A date-shaped value in any spelling Beancount reads (`2026-02-30`,
`2026/02/30`, `2026-2-30`) that is not a real calendar day is refused rather
than stored as text.

A `--posting` (or a bulk row's `amount`) has no such escape: Beancount ends a
posting at a `;` and drops the rest, which would silently lose a note, a cost,
a price or the amount itself. A `;` outside a quoted cost label is refused —
exit 2 naming the `--posting`, or the row in bulk — and nothing is written;
put the note in `--meta` instead.

`add commodity` takes the same `--meta`, which is how a symbol becomes more than
a date and a ticker — `--meta 'name:Vanguard 500 Index' --meta
'asset-class:equity'`. The keys are written indented under the directive and come
back in the add envelope in the same tagged form as transaction metadata, so a
response can be sent again unchanged. A symbol is declared once: the same
date and symbol again, with no `--meta` the declaration lacks, is a repeat
reported as already recorded (see below). Any other declaration of a symbol the
ledger already declares is refused with exit **1**, nothing written: the error
names that declaration's `file:line` and, with `--meta`, the keys to write
under it, since `add commodity` cannot change an existing declaration.

`add open` takes the same `--meta` for what an account is. The common one is
`--meta 'cash-flow-role:cash'`, which makes a bank named after its institution
(`Assets:Revolut`) count as cash in `report cash-flow`. The keys are written
indented under the `open` and come back in the add envelope in the same tagged
form. `cash-flow-role` must be one of the four values the report reads, `cash`,
`operating`, `investing` or `financing`, in lowercase. Any other value (`Cash`,
`bank`, `""`, `TRUE`, `1`) is refused with exit **2**, nothing written, and
the error names the four. A value that differs only in case or surrounding
spaces names the one it meant, such as `cash` for `Cash`. Other keys take any
value. An account opens once, so `--meta` the existing `open` does not already
carry is refused with exit **1**, nothing written (an exact repeat is reported
as already recorded, see below). The error names that `open`'s `file:line` and
the metadata lines to add under it, since `add open` cannot change an existing
`open`. A `cash-flow-role` the report would ignore is never
offered as a line to add; the error says it is not a role the report reads.

`add price` refuses a negative quote (`--amount '-250 USD'`) and a commodity
quoted in itself (`-c USD --amount '1 USD'`) with exit **2**, nothing written;
a zero quote is still recorded, since a delisted security can be worth nothing.
It values the commodity at zero but gives no rate back the other way: in
`bea query`, as in the reports and `bean-query`, `getprice('USD', 'DEAD')` is
NULL after `price DEAD 0 USD`, and a USD balance converted into `DEAD` stays in
USD. Beancount parses a negative `price` directive, so `bea check` would not catch
one. `bea import` marks an importer's price row with either value `invalid`.

`add price` skips an exact date/commodity/amount match anywhere in the root
ledger's includes. It reports the existing location and exits **0** with
`written: 0` and `duplicate: true` in JSON. A different amount for the same
date and commodity is refused with conflict exit **4**, naming both values;
pass `--force` to record a
corrected quote. So is a same-day quote that disagrees with one written in the
other direction (`EUR 1.20 USD` beside `USD 0.80 EUR`, which says 1.25); with
both on record, every read settles each day from the quotes up to that day, as `bea query` does, whatever their line order: the pair is valued by the inverse of the direction quoted less often, and a tie is broken in favor of the quote from the alphabetically later currency. Two quotes agree when the inverse of each rounds to the other at the other's typed precision, both ways (`0.3333` beside `3`); `1` beside `1.90` does not, since the inverse of `1` is `1.00` at two places, not `1.90`. So `1` and `1.0` get the same answer, whichever quote was written first. A quote that loses its day to a price a plugin implied is still written, with a warning naming the implied price, since no read will use it. Only written price directives count: a price a plugin such as
`implicit_prices` generates is neither a duplicate nor a conflict. `add balance` is idempotent the same way: re-running an
identical assertion reports the existing location and writes nothing, including
with `--pad-from` (no new pad is written). Another assertion for the same date,
account, and currency is a conflict (exit **4**) naming the existing line.
Without an explicit `~` tolerance the number's precision sets the tolerance, so
`10.30 USD` is a different, stricter assertion than `10.3 USD`; `--force`
records the same number at another precision or tolerance. Beancount allows one
balance number per account, currency, and day, so a different number is refused
with or without `--force` (and `--pad-from`): correct or delete the existing
assertion instead.
`add open`, `add commodity`, `add close`, `add pad`, `add note`, `add event`,
`add document` and `add custom` are idempotent the same way, so a retried write
(after a timeout, an exit **4** whose outcome was unknown, a lost turn) never
leaves a second copy and never reads as a failure. An exact match anywhere in
the root ledger's includes is reported as `Open already recorded at FILE:LINE;
nothing was written.` (likewise `Commodity`, `Close`, `Pad`, `Note`, `Event`,
`Document` and `Custom`), exit **0**, with `written: 0`, `duplicate: true` and
the existing line's `source` in JSON; a fresh write answers `duplicate: false`
and `source: null`. Exact compares the text the write would append, as
Beancount reads it back after the write's single-line flattening and escaping,
with what the files declare: the same date, and an open's account, allowed
currencies (as a set: `-c EUR -c USD` repeats `USD,EUR`) and booking method; a
commodity's symbol; a close's account; a pad's account and source account; a
note's account, comment, tags and links; an event's type and description; a
document's account, tags, links and file, each path resolved against the
folder of the file that holds its directive (`inc/r.pdf` in the root and
`r.pdf` in `inc/sub.bean` are one file); a custom's type and values, compared
by kind and value (`300 USD` repeats `300.00 USD`). An open's or commodity's
`--meta` counts as well: the existing directive must already carry every key
the write would add, at the same typed value (`1` is not `TRUE`); keys only the
file has do not matter. Anything that differs is no repeat: another note,
event, document or custom still writes (another day, comment, file or value),
and another open, commodity, close or pad is refused as before, exit **1** —
another date, currency set or booking method, a key the existing directive
lacks or holds at another value, a pad from another source. A second close on
another date names both dates and says to keep one, and a pad the proposed one
would supersede names it as the proposed pad (not written). Only written
directives count, as for prices: a directive a plugin generates (a `close_tree`
close, an `auto_accounts` open) is not a match. A document the `documents`
option already lists is answered at the option's line instead (see `add
document` above).
Repeated `--amount` is refused on both commands — a price and an assertion
each hold one amount.

Aliases: `price` and `commodity` accept `--commodity`; `document` accepts
`--path`; `note` accepts `--message`. Existing option names remain supported.
An alias is the same option, and every `add` option that holds one value
refuses two different ones — `-a Assets:One -a Assets:Two`, or `add price
--commodity HOOL --currency USD` (the quote currency belongs in `--amount`) —
with exit **2** naming both and nothing written, instead of keeping the last.
Repeating the same value is accepted; `--posting`, `--tag`, `--link`,
`--meta`, `--value` and `add open --currency` still repeat. `import` and `init` follow
the same rule: a second, different `--account`, `--csv`, `--rules` or
`init -c` is refused before anything is written or remembered. So do the read
commands — `list`, `report`, `balance` and `query`: `list transaction -a Food
-a Rent` exits **2** naming both rather than listing Rent alone (`list`'s
account filter is one case-insensitive substring, so run it once per account;
`report -a 'Food|Rent'` takes a regular expression that matches either), while
`--search`, `--tag` and `--link` still repeat.

### Custom directives

Values use a `kind:value` prefix. Supported kinds: `text`, `number`, `amount`, `account`, `bool`, `date`.

```bash
bea add custom \
  --date 2026-04-30 \
  --type goal \
  --value "text:travel" \
  --value "number:1000" \
  --value "amount:500 USD" \
  --value "account:Assets:Cash" \
  --value "bool:true" \
  --value "date:2026-04-30"
```

A negative value right after a number is written in parentheses
(`custom "goal" 5 (-2)`), because Beancount's grammar reads `5 -2` as one
subtracted value. Anywhere else it is written bare (`"monthly" -5000.00 USD`),
the form the hosted ledger's parser also reads as an amount. Every `custom` line is
parsed back before it is written and refused if it would reload as different
values, so what `bea list custom` reports is what was asked for.

The type `budget` (exactly, in lowercase) is Fava's budget, and `bea add custom`
writes one only in the shape `bea report budget` reads, on an account the ledger
opens, in a currency that account may hold; see [Budgets](#budgets). A
`fava-option` naming `fiscal-year-end` (or `fiscal_year_end`) is checked the
same way, since it defines the fiscal periods `--time FY2026` and
`--interval fiscal_year` report by: it is written only with
an `MM-DD` year end those periods can use, as in
`-t fava-option -v text:fiscal-year-end -v text:06-30`. A value such as `06/30`,
`6-30`, `June 30` or `00-31`, a `date:` value, no value, or a misspelled name
such as `fiscal-year-ends` is refused (exit **2**, nothing written, with or
without `--allow-errors`) in the words the fiscal reports use for the same
line. Every other type, and every other Fava option, takes any values.

### Bulk transactions from JSON

```bash
bea add transactions --from transactions.json
bea add transactions --from transactions.json --partial
cat transactions.json | bea add transactions --from -
```

`transactions.json` must be an array of objects matching the `TransactionDirective` schema:

```json
[
  {
    "date": "2026-04-30",
    "flag": "*",
    "narration": "Groceries",
    "postings": [
      {"account": "Expenses:Food", "units": {"number": "45.00", "currency": "USD"}},
      {"account": "Assets:Cash", "units": {"number": "-45.00", "currency": "USD"}}
    ],
    "tags": [],
    "links": []
  }
]
```

The file or stdin must be UTF-8 JSON (a BOM is fine). Undecodable or UTF-16
input, a key repeated within one object, absurdly deep nesting, or an integer
too long to convert is a usage error (exit **2**) naming the problem. A string
holding half a surrogate pair — a lone `\ud83d` escape, usually an emoji cut in
two — rejects its own row, naming the field, like any other invalid row.

Every row is validated before anything is written. If any row is invalid the ledger is left byte-identical and the command exits **1**, listing the rejected rows. `--partial` appends the valid rows instead — and still exits **1**, so a partial write can never look like a clean one.

Each row to correct is named with its reason, and a row that fails only because
of it is told apart: where row 2 buys for a mistyped total and row 4 sells that
lot, the refusal says `Row 2: … Transaction does not balance: (-0.90 USD)`, then
`Row 4 fails only because of row 2. Correct row 2, and change row 4 only if it
still fails then.` It says `may fail` where row 4 can have a mistake of its own,
and ends with `Other rows may fail for the same reason.` where a long chain of
transfers was not followed to its end. In the JSON error, `rejected_rows` holds
the rows to correct, and with `--partial` every row that was not written, those
that wait for another included. An error that no row can be named for, such as a
balance assertion of the ledger that the batch breaks, keeps its own line, after
the rows. The refusal gives the number of rows that `--partial` would append
only when it is known.

A posting can also use `{"account":"Assets:Cash","amount":"-45 USD"}`.
Omit `units`/`amount` for a balancing posting; it carries no `cost`, so a
`cost` without `units`/`amount` rejects its row. Supplying both forms or unknown
fields — at the transaction or posting level, or inside `units`, `cost`,
`price` and `price_total` — is rejected, and so is an `amount` whose text
carries a cost beside an explicit `cost`, or a price beside an explicit
`price` or `price_total`. A cost in one place and a price in the other combine:
`"amount": "1 HOOL {100 USD}"` with `"price"`, or `"amount": "1 HOOL @@ 110 USD"`
with `"cost"`, writes both annotations.
Schema errors show a human row number, field path,
and example; `bea add transactions --help` contains a complete minimal batch.
An account name Beancount cannot read (`expenses:food`, `Expenses:Food Court`)
rejects its row as `Row N, postings.<i>.account`, and any other row whose text
would not read back as one transaction — a keyword such as `TRUE` for a
currency, a total cost with no currency — is rejected as `Row N` with
Beancount's reason, so `--partial` still writes the others.

Validation includes accounting errors, not just JSON shape. The whole batch is
tried first so a sale can use a purchase appearing later in the input. Beancount
books one date's entries in line-number order, whichever file holds them, and
rows are appended in input order, so within a date a row selling a
commodity at cost that another row buys at cost into the same account that day
is written after that day's other rows, and after any such row that buys what
it sells — a broker export listing a same-day sale first still books it against
the purchase, and a sale listed before the transfer that fills its account
follows that transfer instead of opening a short; rows otherwise keep their input
order. A short sold that day is written before the row that closes it: a cover,
an expiry, or an assignment, which trades the contract for shares. The row with
a price beside an income account, or with an empty cost, is the one that closes,
as in `1 PUT {150.00 USD} @ 40.00 USD` or `1 PUT {}`; the sale to open has no
price, or the one it costs. Where neither row tells, as when an expiry posts to
income with no price, the first one listed opens the short, or the last one in a
file whose first row has a later date than its last; where no gain is booked
either, as in a cash fund, the purchase is written first. A `{}` cover beside an
older short takes the lot that the account's booking method takes where the file
lists the cover. A same-day purchase already in another file, at a line number
past the one the rows start on, books after them and holds nothing for their
sales; a sale only it could fill is refused, naming it (see split ledgers
above). When that order does not book, a same-day order is built row by row,
backing up when an early row (a transfer or sale that opens a short) would
strand the rest, so a newest-first custody chain or a split listed after its
sale still books whole. Last, the rows are tried in the reverse of the file's
order. An order that books only because a row opens a lot that it should close,
such as a transfer written ahead of the purchase, is used only where no other is
found. A row that finds no lot is refused only where no order has one for it:
where nothing else in the batch trades what it gives up, or the ledger and the
batch bring in fewer units of the lot than the rows naming it take, as when a
sale is sent twice. Beside a row that no order can book, the order that refuses
the fewest rows is used.

A row that gives units up at `{}`, such as a split, takes what the account holds
when its turn comes, so where the file's order refuses it, another order of its
day is looked for. The reverse of the file's order is tried first: a file that
lists the newest row first is booked as the day went. In a batch of hundreds of
rows little else is tried. The row is refused, in the words for the file's
order, where no such order is found, and where the only one found would book a
row with `{}` as a new short. `bea import` moves rows only where one order can be
right ([A Python importer](IMPORTING.md#a-python-importer---config)).

`--partial` leaves rows out in rounds: those the ledger refuses, then those it
refuses without them, until it takes the rest. A file that lists the newest row
first therefore gives the same result as one that lists the oldest first, except
where rows of one date compete for a lot, and one wrong row costs a few loads of
the ledger, not one for each row. A row that the ledger would take is left out
too where it may book another lot than it does beside the corrected row: under
`FIFO`, a `{}` sale takes the next lot, at another cost, when the purchase before
it is missing. The line for it is `Row 4 may take another lot without row 2, so
it is left out too. Correct row 2, and send both again.` A sale that names its
cost and date in full is still written, as long as that lot has enough units for
it and for the earlier sales that are left out.

A row dated before a sale that is already in the ledger can take the lot of that
sale. The row is the one to correct, and its reason names the sale that it makes
fail. The other rows are judged by how they book while that sale keeps its lot,
so `--partial` writes them with those lots.

Where a balance assertion holds only with a row that is left out, the last rows
it counts are left out with it, as `Row 5 fails only without row 7: … Balance
failed for …`. Where the batch breaks an assertion by itself, or a plugin
refuses it without naming a row, the rows are tried by date: every leading run
that loads is kept and the row that breaks it is refused, one row at a time once
halving would cost more. The kept rows always load together, but there one can
fail on its own when a later one offsets it. When the ledger already fails on
its own, `--partial` reports that failure once instead of judging rows.

When some rows are written, the JSON error includes `result.written`, `written_rows`,
and `rejected_rows` (zero-based indexes); a failed atomic batch reports zero
written and `unwritten_rows` when the failure concerns the combined ledger.
This command appends supplied transactions and does not deduplicate them. Use
[`bea import`](IMPORTING.md) for extraction, preview, and duplicate review.

### Investment postings and metadata

Single `--posting` arguments accept native Beancount cost and price syntax:

```bash
bea add transaction "Buy AAPL" --date 2026-08-02 \
  -p "Assets:Brokerage 10 AAPL {100 USD}" -p "Assets:Cash -1000 USD"
```

Per-unit and total prices (`@`, `@@`) and total costs (`{{...}}`) are supported;
a total cost needs units to divide among, so zero units at one is refused
(exit **2** for `--posting`, `Row N, postings.<i>` in bulk input), as is a
`--posting` that elides its units beside a zero cost or price.
Beancount divides a total cost into a cost per unit at 28 significant digits,
so where the division does not end (`30 VTI {{1000.00 USD}}`) the units times
that cost miss the total by about 1e-25. A purchase's cash leg sets a
tolerance that covers it; a split has no posting in the cost currency, so on a
ledger with no `inferred_tolerance_default` the transaction does not balance.
That refusal (exit **1**, nothing written) names the posting, the cost per unit
and the amount it misses by, and gives two lots on the same date whose costs
sum to the total exactly: all but one unit at the cost per unit rounded down to
the total's decimal places, and one unit carrying the rest
(`29 VTI {33.33 USD, 2025-02-03}` and `1 VTI {33.43 USD, 2025-02-03}`). A cost
that has no digit in those places keeps three. Units with 18 decimals, by the
ten thousand or more, make three lots: the whole units, their fraction at a
shorter cost, and the one that carries the rest.

A statement prints exact dollars beside rounded shares, so shares times price
miss what was paid by some cents: `2.190 VFIFX {45.6567 USD}` is 99.988173 USD,
for 100.00 USD. Write such a purchase or reinvested dividend at its total cost,
`-p 'Assets:Brokerage 2.190 VFIFX {{100.00 USD}}' -p 'Assets:Cash -100.00 USD'`.
Typed at the printed price, it is refused, and the refusal says why and gives
that form (in bulk input, as the JSON posting), with the lot's date, label and
price. Units at a price alone get theirs with `@@`, and so does a currency
exchange at a rounded rate (`1000.00 EUR @@ 1083.65 USD`). The form is given
only when rounding accounts for the whole miss: half the last digit of the units,
times their price. For money exchanged, and for units whose last digit is worth
half a cent or less, it is half the last digit of the price, times the units.
Whole shares are not rounded, and rounding that could come to more than 0.50 USD
(50 JPY) explains nothing, since a fee you left out may be that small. When one
transaction buys two funds, the refusal names both lots and leaves their totals
to you. A sale that misses by its gain at the price you typed is told which posting
is missing (below). Any other imbalance is reported in Beancount's words alone.

A cost per unit that names no currency (`{250.00}`, `{}`) takes the one the
other postings state, or the one the account's lots are held in. When neither
gives one, as on an account's first purchase beside a cash leg left without an
amount, the posting is refused (exit **2** for `--posting`, nothing written;
`Row N, postings.<i>.cost` in bulk input, where `--partial` writes the other
rows) with the cost to write (`{250.00 USD}`) or the leg to give its amount,
instead of Beancount's `Failed to categorize posting 1`.
Beancount looks for that currency in everything the account holds, not in the
lots of the posting's own commodity. So in an account that holds a US fund and
a euro fund, a split, a transfer or a sale with no price that selects two lots
by date (`-10 VTI {2025-01-10}`), cost or label finds none. It is refused the
same way, with the currency of the lots each posting selects:

```text
--posting 1: the cost {2025-01-10} names no currency, and Assets:Broker holds
lots in USD and EUR: write '{USD, 2025-01-10}'. In posting 3, write
'{USD, 2025-02-10}'.
```

Where the currency alone would not single a lot out (two lots bought that day,
or an account booked `"NONE"`), the refusal gives the lot's whole cost, or each
lot the transaction balances with. A cost that matches no lot is answered with
the lots the account holds, and a transaction that would still fail with those
costs (one that does not balance, say) is told why.
A `@@` total is written back with `@@` and its exact total, never divided
into a repeating unit price. A cost is written whole: a total cost keeps its
total (`{0 # 250.00 USD}`, the same lot as `{{250.00 USD}}`), a currency-only
or date-only lot selector keeps its constraint (`{EUR}`, `{2026-03-01}`)
instead of relaxing to `{}`, and the JSON answer reports the same constraint —
`number`, `number_total`, `currency`, `date` and `label`, with `null` for the
parts you left open — so it can be fed straight back to
`bea add transactions`. In bulk input a `cost` with a `number_total` and a `null`
`number` is that total cost, and `units` with a `null` `number` leaves the
number for booking to interpolate, as the `--posting` spelling does
(`HOOL {100 USD}`), and so does a `units` marked `"inferred": true` as
`list transaction` reports one, after checking its stated number against the
interpolation; only one posting per row may leave its number open, and
the `amount` shorthand cannot spell one — use structured `units`. JSON
remains useful for batches and metadata.
Open `Assets:Brokerage` in AAPL and `Assets:Cash` in USD before applying this purchase:

```json
[
  {
    "date": "2026-08-02",
    "narration": "Buy AAPL",
    "meta": {"bank_id": "trade-001", "cleared": true},
    "postings": [
      {
        "account": "Assets:Brokerage",
        "units": {"number": "10", "currency": "AAPL"},
        "cost": {"number": "100", "currency": "USD", "date": "2026-08-02"}
      },
      {"account": "Assets:Cash", "units": {"number": "-1000", "currency": "USD"}}
    ]
  }
]
```

For a sale, use negative units with the existing cost and optionally
`"price": {"number": "120", "currency": "USD"}` on that posting, plus the cash
proceeds and realized gain postings. Use `"price_total"` instead of `"price"`
for a total price; the two are mutually exclusive. The account must hold the lot named (below).
Cost dates are optional; specify one to select a particular acquisition lot.
Bulk `amount` shorthand accepts the same lot spelling: `"amount": "5 HOOL
{10 USD}"`, with optional date, label, and `@`/`@@` price, and the partial
selectors `{USD}`, `{2026-01-02}`, `{"label"}` and `{}` for a sale. The shorthand
cannot spell a total cost (`{{...}}`); use `units` with a structured `cost`
carrying `number_total` instead. A plain two-token amount reads the same
numbers as the flag too: comma grouping (`"1,234.56 USD"`) and arithmetic
(`"84/2 EUR"`) are written as `1234.56 USD` and `42 EUR`.

A sale names its lot. A leg that takes away units its account holds at cost
with a price but no cost (`-5 HOOL @ 120 USD`) is what Beancount books as a
new short beside the lot: the lot stays whole and no gain is booked. A
`--posting` like that is refused (exit **2**, nothing written) with the sale
form at the price given, `'Assets:Broker -5 HOOL {} @ 120 USD'` and an income
account with no amount to take the gain; under `STRICT` booking with several
lots it names the oldest lot that covers the sale, and where no single lot
does, one leg per lot, oldest first, until the sale is covered (a `@@` total
becomes each leg's unit price when it divides exactly, and a placeholder
otherwise). A lot with no label that shares its cost and date with a labeled
lot, such as an ESPP purchase beside an RSU vest on the same day at the same
price, is never named alone, since that cost and date with no label match both:
the advice names the labeled lot, both lots in one leg when the sale takes them
all, or the unlabeled lot only in a split after the labeled lots before it. Only lots costed in the price's currency count, since Beancount
reduces a lot only at a price in its cost currency: where the account holds
the commodity only at a cost in another currency, the refusal says so and
names no lot, and the sale is priced in that currency with the proceeds at
their rate in it. A sale whose cost, date or label does pick its lot, `{}`
included, is told the same when only its price is in another currency
(`-0.1 BTC {} @ 50000.00 EUR` beside a lot costed in USD): the refusal (exit
**1**) says so instead of `No position matches`, and with the lot's cost typed
(`{30000.00 USD} @ 50000.00 EUR`) the advice follows `Cost and price currencies
must match` (exit **2** from `--posting`). Where several lots would still
match, it names the one to sell, or gives one leg per lot. A sale no lot
matches, or one larger than the lots it matches, is refused as before, and so
is a `{}` sale from an account that also holds a lot in the price's currency.
Bulk input rejects the row as `Row N, postings.<i>`, and `bea import`
marks it `invalid`. A `{}` sale
the write adds that `STRICT` booking finds ambiguous among several lots
(`Ambiguous matches`) is refused with the same lots named (a transfer, a split
or another corporate action gets its own form, below); a sale larger than
the whole holding is refused as before. `NONE` booking never fills `{}` from a
held lot, so advice for an account under it always names lots, the same way:
the oldest lot that covers the sale, or one leg per lot, oldest first. A `{}`
sale the write adds there whose cost is left to fill beside a leg with no
amount (`Too many missing numbers`) is refused with those lots named. One that
states every other amount loads, but booking fills its cost from those amounts
and dates it the sale's day, so it opens a short beside the lots instead of
reducing one: it is refused (exit **2**, nothing written) with the same lots
named, unless that cost and date key a lot bought the same day, which it then
reduces. A `{}` sale larger than the whole holding, or from an account holding
no lots, is written as before. A `{}` sale the write adds, under any booking,
from an account that holds none of the commodity on its date, beside a gains
leg with no amount, leaves both the lot's cost and the gains to fill
(`Too many missing numbers`). It is refused (exit **1**, nothing written) with
`<account> holds no <commodity> on <date>, so "<units> {}" has no lot to sell`,
then the accounts that hold the commodity in a lot costed in the sale's
currency, with their lots, and both ways on: the sale from that account, or
the cost stated (`{130.00 USD}`) with no gains leg, to open a short on
purpose. Bulk input says it under `Row N`. A lot named there by its date, label or
currency alone (`{2026-01-10}`, `{"cold"}`, `{USD}`) is told the same. An
`update transaction` that leaves an existing `{}` sale's account holding none of
it, such as one retargeting the purchase the sale reduces, is refused at the
sale's line as before, and the refusal names the sale's location, the account it
sells from and the transaction the change rewrites, so the sale moves with it in one
`bea update transactions` batch or the purchase stays. A transaction counts as
rewritten only when the update changes its own lines. One the lot went on
through, such as a transfer to a second wallet, is told the same way, with the
`OLD=NEW` that moves its leg and a row for each other one that has to follow. A
sale after it that fails only because that transfer no longer books says no more
than that. The refusal asks for a batch only when the ledger loads with it.
Where only every file changed at once would load, as a batch writes one file at
a time, it gives the edit to make by hand; where no way is known to load, it
says to leave the change out. An added sale that takes the lot from a
later one is told the same way. A price-only leg in a commodity the
account holds no lots of (a currency exchange, an uncosted holding, a
deliberate short) and an account under `NONE` booking are written as before;
one that is short of it at a cost is told how to cover or to add to that short
(below).
In a ledger that already holds such a short, the next purchase at cost is
refused for want of a position to match, and that refusal names the line of
the sale that opened the short and the form to rewrite it in.

A sale posts its gain or loss, too. Beancount weighs a lot at its cost, whatever
its price, so four shares sold at 250 USD from a lot at 200 USD put 800 USD in a
cash posting that was given no amount, not the 1000 USD that they brought in, and
`bea check` passes. Where the posting with no amount is money and nothing takes
the gain, the transaction is refused (exit **2**, nothing written; `Row N,
postings.<i>` in bulk input) with every amount filled in:

```text
--posting 1 'Assets:Broker -4 VTI {} @ 250 USD' sells VTI for 1000.00 USD that
cost 800.00 USD, but no posting takes the gain of 200.00 USD: Beancount weighs a
lot at its cost, so it filled Assets:Cash, which was given no amount, with 800.00
USD. At that price, write the amount of Assets:Cash, and let a gains leg take the
rest: 'Assets:Broker -4 VTI {} @ 250 USD', 'Assets:Cash 1000.00 USD' and
'Income:Gains' with no amount. Nothing was written.
```

The cash is the units times the price, less the fee, the tax and whatever else
the other postings take. Where nothing is left for it, as when one fund is
switched into another, the refusal says to leave that posting out. The gains
account is the one that the ledger's last sale used, or one named for gains. The
forms for a sale that names no lot (above) give the cash the same way, and a
short bought back is treated as a sale is. With the cash typed and the gain
forgotten, the transaction does not balance, and the refusal (exit **1**) adds
that the amount left over is the gain at that price.

Money means an account that is named for cash, a bank or a card, that has paid for
lots or taken the proceeds of a sale before, or that holds the lot itself.
Anything else may be right, so the transaction is written with a warning that
gives the form of the sale: units handed to a company, a partner or a debtor at
their cost (leave the price out, and nothing is said), an income posting for a
part of the gain only, a coupon that may have a bond's discount in it, and a fee
or tax posting left without an amount. Nothing is said where a posting takes the
gain, alone or with others, under any root, or a plugin adds one; where the price
is the cost, or the cost rounded; where an equity or expense account takes the
units, as a gift does; or where the units go on at their cost, to another account
or into shares that keep the lot's date. `bea import` writes all of them, and
gives the form under `validation_warnings`. An entry that is already in the
ledger is not looked at, and neither is one that `bea update` changes.

A purchase entered late can reach a sale that is already there. A forgotten buy,
a reinvested dividend, a vest or a transfer in, dated before a `{}` sale, leaves
that sale with more lots than it had to choose from, so Beancount fails the old
sale, not the new entry. The write is refused (exit **1**, nothing written), and
after Beancount's line the refusal says which new lot is the reason and gives the
line to write in place of the old one, with the lot that the sale takes today:

```text
This write adds 0.5 VTI {250.00 USD, 2024-03-20} to Assets:Broker before the sale at main.bean:14 "Sell VTI" dated 2024-11-15, so "-10 VTI {}" there no longer says which lot it takes. Name the lot it takes today, so that its gain stays as it is, then run the same command again.
In place of main.bean:15, write:
  Assets:Broker  -10 VTI {200.00 USD, 2024-02-15} @ 280.00 USD
```

A sale that took several lots gets one line for each. A transfer and units used
up as a cost are told the same way. The edit is made by hand, as no `bea` command
changes the cost of a posting that is already in the ledger. Under `FIFO`,
`LIFO` or `HIFO` booking the method picks the lots again: a sale that states its
gain then no longer balances, and the refusal gives both ways on, the lots it
took, which keep the gain as it was filed, and the gain that the method now
makes. A sale that leaves its gain blank is listed with the others only where
naming their lots would leave the new one to it. A refusal names at most 20
transactions, and the next run names the next. `bea add transactions` and
`bea import` also name the rows that bring the lots in.

Goods sold, used up or written off state their cost, not a gain. Where an
expense is just what the lots cost, that is the amount to change, and the sales
stay as they are. Of a carton broken in February and entered in March, when ten
mugs had been sold:

```text
This write takes 95 MUG {3.50 GBP, 2024-01-10} out of Assets:Stock before the sale at main.bean:17 "Market" "10 mugs at 10.00" dated 2024-03-01, which under FIFO booking then takes other lots than until now and no longer balances. State the cost that FIFO booking now makes, then run the same command again.
In place of main.bean:19, write:
  Expenses:COGS         36.50 GBP
```

Several articles can share one cost or have one each. Where the entry does not
say which amount depends on the lots, as with a cost over two accounts, one that
an asset account takes, or one with freight in it, the refusal says what the
lots cost now and before (`at a cost of 36.50 GBP and not 35.00 GBP`) and gives
no line for it.

With a new cost or gain stated, the ledger does not balance until the write is
made. `bea update` and `bea import` then need `--allow-errors`, and the refusal
says so.

Where every sale the new lot reaches leaves its gain blank, the ledger still
balances, so the write goes through (exit **0**) and the gain of an old sale
changes, perhaps of a year already filed. A warning, on stderr or under
`warnings` in `--json`, then names each such sale with its gain before and
after, and gives the line that keeps the old one:

```text
This write adds 5 VTI {150.00 USD, 2024-01-20} to Assets:Broker before the sale at main.bean:14 "Sell VTI" dated 2024-11-15, which now takes other lots under FIFO booking: its gain goes from 800.00 USD to 1050.00 USD. The write is made.
To keep the gain as it was, edit the file by hand to name the lot it took until now.
In place of main.bean:15, write:
  Assets:Broker  -10 VTI {200.00 USD, 2024-02-15} @ 280.00 USD
```

Leave the line out if the new gain is the right one. `bea import` (under
`validation_warnings` in JSON) and `bea update` say it in their preview, before
anything is written. A gain that `report capital-gains` moves between "one year
or less" and "more than one year" counts as changed, and so does another amount
that Beancount fills in, such as the cost of units given away. A sale that takes
other lots at the same gain is not mentioned, nor is a transfer, but a sale that
a transfer then hands other lots to is. A write that takes a lot from an older
sale, as a sale entered late does, is told the same way; no line can give that
lot back, and the warning says so. Where the old entry states the cost of goods
and leaves another amount blank, such as its sales, the warning gives the line
with the cost that brings that amount back.

A lot is named where it is held. Beancount reduces a lot only in an account that
holds the commodity: in one that holds none,
`Assets:Kraken -0.05 BTC {60000.00 USD, 2026-01-10} @ 80000.00 USD` opens a new
short at that cost and books the gain, while the lot stays whole in the account
that has it and `report capital-gains` lists no sale. A write that adds one is
refused (exit **1**, nothing written, `--allow-errors` or not) with
`Assets:Kraken holds no BTC on 2026-08-01, so "-0.05 BTC {60000.00 USD, 2026-01-10}" has no lot to sell`,
then the accounts that hold the commodity, the lot named first, and the sale or
the transfer to write from there. Where no account holds it, the advice is the
entry that records how it came, or, where an earlier transaction gave the lot
up, which one: `Assets:Kraken had 0.05 BTC {60000.00 USD, 2026-01-10}, which row
1 of this batch "Sell" takes. Leave this transaction out if it repeats that, or
correct the lot it names.` Where a row of an import brings the commodity in on
that day, but below the sale, and no order of the day books, the advice names that
row: `Row 2 of this import "Vest" brings 91 ACME into Assets:Broker on the same
day: it has to stand above the sale.` It is refused where the cost is dated
before the transaction; where the cost, `{}` included, comes to another price
than the posting sells at and an income account takes the difference; and where a
posting with no price only moves the units to another account at the same cost. An
account holds what the booked ledger says it does at the end of that day, so
rows of the same batch, entries of the same day in any order, included files,
pads and plugins all count. These are written as before: a short opened on
purpose, whose cost is the price it sells at, with no earlier date and no gains
leg; more of a short, its cover, and a short moved to another account; a short
that an entry opens in place of one it closes, as an assigned naked call, a roll
or a split does; units given up by a liability; an entry with an equity account,
such as a position brought in from other books; and `NONE` booking. An update
that leaves a sale or a transfer with no lot this way, by moving the purchase,
the transfer that brought the lot in, or the sale itself, is refused like one
that leaves a `{}` sale so; a `bea update transactions` batch that moves both is
written. A new entry that takes the lot from a sale or transfer dated after it,
such as a transfer recorded late, is written with a warning that names the later
one. A sale that opened a short has no lot to lose, so it is not named when the
short is covered and sold again on that day. A ledger that already holds such a
short loads, checks and takes other writes as before.

The same holds for a transaction that puts units of the commodity back into the
account: a stock split, a return of capital, an improvement added to a
property's cost, or shares sold and bought back. Beancount matches a posting
only against what the account held before its transaction, never against what the
transaction adds, so in an account that holds none the old units open a short
beside the new ones. It is refused with
`Assets:Vanguard holds no HOOL on 2025-08-01, so "-10 HOOL {100.00 USD, 2025-02-10}" has no lot to split`,
then the accounts that hold the lot and the same transaction written there, each
posting on this account with its own: a split, a return of capital, a ticker
change or a merger with no price and no income account, a sale with its price as
typed. Old units with no date, or a `{}` Beancount fills from the other
postings, are dated the transaction's own day, as a short is, so they are
refused only where something says they were bought before: the new units carry an
earlier date; units change hands at one total cost with no money or price
beside them; or another account holds the lot at that very cost. Units that come
in and go out again in one transaction as the same lot (cost, date and label) are
written, and so is a day trade with its cost typed or its gain stated, a short
sold and covered in one transaction, and a short's own split. An update that
moves the purchase and leaves the split behind is refused at the split's line,
with the `bea update transactions` batch that moves both. What the split made
moves along, so a sale or a transfer of the new units is given a row of that
batch as well.

A short is closed where it is open. In an account that is not short in the
commodity, `Assets:RH 1 PUT155 {150.00 USD} @ 40.00 USD` opens a long lot and
books the gain, while the short stays open under its own strike or at the other
broker. What says the same as a purchase is written; the rest depends on the
ledger. The write is refused (exit **1**, nothing written, `--allow-errors` or
not) with
`Assets:RH is not short in PUT155 on 2026-06-15, so "1 PUT155 {150.00 USD}" has no short to close`,
then the short at that cost, the posting that closes it, and the sale to record
first if none of them is meant:

- a contract closed at a price, or expired, at the very cost of a short that is
  open under another name in the account, or under its own in another account;
- an assignment or a roll that names as its lot's date the day, more than a week
  back, on which such a short was opened;
- a transaction that repeats, to the cent, one that closed the short before;
- a posting that sells, or lets expire, what the account holds, with the minus
  sign left out.

Where less speaks for a slip, such as a contract covered before the sale that
opened it is entered, the transaction is written with a warning that says what to
record or change, and that nothing is missing if the units are new. A contract is
known by its name (`AAPL_PUT_20260620_00150000`, `AAPL260620P00150000`,
`AAPL-20260620-C160`). Shares, funds, bonds and coins are refused only for an exact
repeat or a sale without its sign. A purchase of them can say all that a cover
says, as an employee plan does with the market value as cost and the price paid
behind `@`, so they are warned about only where the ledger has such a short at that
cost. Written with no warning: a vest, a reinvested dividend, a rebate, accrued
interest, swapped coins, a put bought with its shares, the new lot after a wash
sale, an entry with an equity account, a liability, and `NONE` booking.
Put a short's sale before its cover: in one batch any order does, and with
`--partial` a cover waits for the sale that is refused. `bea import` never
refuses a transaction for this; it warns under `validation_warnings`.

Shares given up on the day they came in take two transactions for that reason:
those withheld for tax at a vest, or sold at once from an ESPP purchase or an
option exercise. What comes in goes first. The second names the lot by its cost
and date, and needs an income account only where the shares went at another
price than their cost:

```bash
bea add transaction "Vest" --date 2026-08-15 \
  -p "Assets:Brokerage 100 AAPL {160.00 USD}" -p "Income:Stock-Awards -16000.00 USD"
bea add transaction "Shares withheld" --date 2026-08-15 \
  -p "Assets:Brokerage -37 AAPL {160.00 USD, 2026-08-15} @ 160.00 USD" -p "Expenses:Taxes 5920.00 USD"
```

One transaction can hold all of it only with the cost typed on the shares given
up, in an account that had no such shares before, as at a first vest, or under
`NONE` booking. A purchase of an earlier day entered after it breaks it there.
Any other is refused with the two to record, made from what was typed: as
commands, or as two rows for bulk input. So is a
first vest or purchase whose shares go at a price alone
(`-37 AAPL @ 160.00 USD`), which would leave a short with no cost beside the
whole lot, and the gain in no account; the same goes for a currency or points
bought at a cost and spent in one transaction. A short of more than comes in,
and units that another posting takes in or that the account holds with no cost,
are written. A cost with no number (`{}`, `{USD}`, or a date or a label alone)
names no lot where none was held either: Beancount takes the number from the
other postings, and it is the lot's only where the shares went for what they
cost, or where the gain is stated. Such a line is written, and any other is
refused with the same two. One that misses the lot's cost by the rounding of the
amounts alone (37 shares at `150.123` for `5554.55 USD`) is written with a
warning that has the two, since the short it leaves stops the next purchase.
`NONE` booking writes them all, with a warning where a short is left. Where the
shares may as well be older ones (a gains leg, a price other than the cost, only
cash paid), those two come first, and the form for
`a sale of AAPL held before this transaction` after them. A vest that books by
taking an older lot, as `{}` does, is written with a warning that names that
lot. A sale beside a purchase is read as one of older shares, and gets the sale
form alone, where it names their lot, gives up more than comes in, or has a
gains leg while cash paid for a purchase at the sale's own price.

A purchase of more of a holding kept at cost records its cost. A leg that adds
units to an asset account already holding lots of them at cost, with a price
but no cost (`5 HOOL @ 120 USD`), is what Beancount books as units with no
cost basis beside the lot: `report holdings` leaves them out of the basis and
a sale at cost cannot reduce them. It is refused the same way, with the price
as the cost, `'Assets:Broker 5 HOOL {120 USD}'`; a `@@ 600 USD` total becomes
the cost per unit when it divides exactly and a `{{600 USD}}` total cost
otherwise. A first purchase at a price, a currency exchange, a leg outside the
assets root such as a foreign-currency expense, and `NONE` booking are written
as before. In a ledger that already holds such units, a sale at cost the lots
cannot cover is refused "Not enough lots", and that refusal names the line of
each purchase that added them and the cost form to rewrite it in.

The same holds for a leg with neither a cost nor a price that another leg,
given no amount, balances. When an account's open names no currency, as every
`bea init --preset` account does, Beancount fills such a leg with whatever the
other legs leave over: `-3 VTI` beside `390.00 USD` and `Income:CapitalGains`
with no amount puts `3 VTI` and all the proceeds into the gains account, and
`5 VTI` beside a bare `Assets:Bank` leaves the bank at `-5 VTI`. A sale like
that is refused (exit **2**, nothing written) with the sale form worked from
the cash, from the lots costed in its currency,
`'Assets:Brokerage -3 VTI {} @ 130.00 USD'` and
`'Income:CapitalGains'` with no amount (or the proceeds to write, when the
leg given no amount was the cash), and a purchase with its cost per unit.
When the leg given no amount is another asset account and no cash is stated,
the refusal gives the transfer form below as well. Bulk input and `bea import`
are refused as above. A commodity the account holds no lots of
and `NONE` booking are written as before; an open that lists only other
currencies refuses the fill with its own message, as before.

A short option or shares sold short are bought back with the lot named, too. The
ticket of a cover shows the contract and its price, but
`Assets:RH 1 PUT150 @ 40.00 USD` in an account with `-1 PUT150 {150.00 USD}`
books a contract with no cost beside the short: the short stays open and no gain
is booked. A leg like that is refused (exit **2**, nothing written) with the
cover, `'Assets:RH 1 PUT150 {} @ 40.00 USD'`, and an income account with no
amount to take the gain: the one typed, else the one that the last trade closed
in the account used, else one named for gains or premiums. An expiry at
`@ 0 USD` gets the same form, and so does a leg with neither a cost nor a price
that another leg balances. Under `STRICT` booking with several lots it names the
oldest, or one leg per lot, oldest first; where more is bought back than is
short, the rest is a purchase at cost beside the cover. For a short in another
currency than the price, it gives the price and the money with that currency to
fill in. Where the shares of an assignment take the premium into their cost, the
contract is named with no price and no income account.

More of the same contract sold at a price alone, `-1 PUT150 @ 180.00 USD` beside
that short, is one that no cover at cost can reduce, and is refused with the
price as its cost, `'Assets:RH -1 PUT150 {180.00 USD}'`. The money decides where
the sign says otherwise: cash paid for `-1 PUT150` is read as a cover. Every leg
of a spread that lacks its lot is named in one refusal, and bulk input names
every row, each allowing for what the rows before it close; a cover may stand
before its sale in a batch. Written as before are a short with no cost, which a
price alone does close, a contract that the account is not short of, units that
take out one booked beside a short earlier, a currency that the account also
holds with no cost, a liability such as a margin loan in coin, both legs of a
transfer, and an account under `NONE` or `AVERAGE` booking. `bea import` writes
such a transaction and gives the form under `validation_warnings`. In a ledger
that already holds a contract with no cost beside its short, a cover or sale
that Beancount refuses for it names the line it comes from and the form to
rewrite that line in.

Units held at cost that an expense takes are either goods used up or a payment in
kind, and a refusal gives a form for each. `Assets:Inventory -20 MUG` beside
`Expenses:COGS`, blank or with an amount, writes nothing (exit **2** for a blank
expense whose open lists no currency, else **1**). Goods sold, written off or
given away are an expense at what they cost, so the first form names the lot with
no price, `'Assets:Inventory -20 MUG {}'` and `'Expenses:COGS'` with no amount:
Beancount fills in the cost, 70.00 GBP for 20 mugs bought at 3.50, and no gain is
booked. The money the goods fetched goes in the same transaction, as
`Assets:Bank 200.00 GBP` and `Income:Sales -200.00 GBP`. A fee or a purchase paid
in tokens or shares is an expense at their value, so the second is the sale form,
with that value as the expense. An amount that is what the units cost
(`Expenses:COGS 70.00 GBP`), of the lots the booking takes or of one other lot,
gets a single form: the same entry with the lot named. Where Beancount would not
find the lots from `{}`, the form names them, one posting for each when it takes
several, oldest first, and under `AVERAGE` booking, which reduces nothing, it
comes after the open directive to edit. Units the account's lots do not cover get
no form, only what the account holds on that date, and units held with no cost
are given up at a price alone. Bulk input and `bea import` say the
same.

Goods that a customer brings back take the cost and date of the lot they left,
never the price they were sold at. Beancount fills `{}` only for units that leave,
so the sale typed the other way round, `Assets:Stock 2 MUG {}` with `Expenses:COGS`
blank, `Assets:Bank -20.00 GBP` and `Income:Sales 20.00 GBP`, is refused with the
posting to write, `'Assets:Stock 2 MUG {3.50 GBP, 2023-10-10}'`, and the entry that
took those mugs. The rest stays as typed, and the cost of goods goes down by 7.00 GBP.
The same goes for a lot named by its date alone, a price (`@ 10.00 GBP`) and
neither. The lot is the one the last sale took, one at the price given back before
the others; where it is another one's, name that. Units over several sales get one
posting for each lot, units returned before are not returned twice, and more than
are still out are said to be so. Goods moved to another account, sent back to the
supplier or made into others are not sold, and stock written off comes back only
where the entry gives back no income or the sales do not cover it.

The answer is the same once the article is sold out, though Beancount would book
such an entry then: `Assets:Stock 2 MUG @ 10.00 GBP` as two mugs with no cost,
which no later sale at cost can reduce, and `Assets:Stock 2 MUG {}` with every
other amount typed at what those leave over, 0.00 GBP where no posting takes the
cost. It is refused (exit **2**) where it can only be a return: it gives income
back or other goods go out, and nothing in it pays for what comes in. So are units
typed with neither a cost nor a price that an expense gives back, unless the ledger
has a price for them. Where the units may be new, as for a price beside
`Expenses:COGS -7.00 GBP` and no income, or only their date would be another one,
as for `{}` beside that amount and the 20.00 GBP given back, the entry is written
with a warning that names the lot. A purchase, a reinvested dividend and an entry
that the ledger already has are told nothing.

One entry may do both, as a shop types its market day: five mugs sold, and two of
an earlier day's brought back. `Assets:Stock -5 MUG {}` and `Assets:Stock 2 MUG {}`
beside `Assets:Bank 30.00 GBP` and `Income:Sales -30.00 GBP` are refused (exit
**2**), since Beancount would open a lot of that day at what is left over, and are
told `'Assets:Stock 2 MUG {3.50 GBP, 2023-10-10}'` and `'Expenses:COGS'` with no
amount, which then takes what five cost less the two. Goods sold in no earlier
entry may be of those that this one sells. It is read so where an earlier sale of
such goods booked to one of its accounts and had their cost in an expense, or where
its own amounts say so: an expense or the income has just that cost in it. A shop
that books only its margin has nothing that tells such an entry from a lot
rewritten at another cost, so it is told both. A split, a reverse split, a move to
another account and a fee in units are answered as moves, with the date and the
whole cost of the lot, and a split with cash for a fraction of a share with the two
entries to write.

Where the customer takes other goods for them and pays the difference, the expense
is what those cost less the cost of what came back. `Assets:Stock -2 MUG` beside
`'Assets:Stock 1 PLATE {4.00 GBP, 2023-10-10}'`, `Expenses:COGS`, `Assets:Bank 8.00
GBP` and `Income:Sales -8.00 GBP` is told only the lot of the mugs, and Beancount
fills in 3.00 GBP. The plate is no money received, so no income is asked for it.
Stock bought for cash in the same entry takes nothing off that cost.

Units made from others are not sold either: a gift set packed from mugs and
plates, a set taken apart, funds merged into one. `Assets:Stock -10 MUG` and
`Assets:Stock -5 PLATE` beside `'Assets:Stock 5 SET {11.00 GBP}'`, with no price,
no income account and no money coming in, are refused with the lots to name and no
price, `'Assets:Stock -10 MUG {}'` and `'Assets:Stock -5 PLATE {}'`, so no gain is
booked. The new units cost what was given up for them, with the money paid beside
it and less what went to an expense. New units with no cost get that one in the
form, as `'Assets:Stock 2 SET {3.33 GBP}'` and `'Assets:Stock 1 SET {3.34 GBP}'`
for 10.00 GBP over three sets; where several have none, how they share it is yours
to say. A cost off only by its rounding per unit gets the exact one. Where the
costs differ by more, or are not there, the refusal gives the sale form too. That
comes first when the ledger has a market price for one of the commodities, as for
shares and coins, and when one commodity is given up for one other, which may be a
swap. Bulk input and `bea import` say the same.

Rows of one file that are refused together are told lots that fit together. Each
is given what the rows before it leave, by date and then by their place in the
file, and a refused row counts as if it took the lots it is told to take. After
`-20 MUG {}` a row of 90 mugs is told the next lot, and its advice ends with
`This allows for the 20 MUG that row 1 takes first.` So every row can be
corrected at once. Where you name another lot for one of them, send the file
again before you correct the rows after it. A row that the lots left do not cover
is told how many units are left and names no lot, a row refused for another
reason counts only what it books, and a lot that a later row names itself is not
kept for that row. `bea import` does the same for the rows of a statement.

Units held at cost that pay for something else name their lot too. An exchange
quotes a swap in the coin paid (`2 ETH @ 0.05 BTC`, or `{0.05 BTC}`, beside
`-0.1 BTC`), and a stock can be bought in euros held at a cost in dollars
(`10 SAP {100.00 EUR}` beside `-1000.00 EUR`). Beancount reduces no lot for the
posting that pays, so the lot stays whole beside a short and no gain is booked.
Where the account gives up more units than it holds with no cost, and holds lots
of them at cost, that is refused (exit **2**, nothing written) with the sale form
in the lot's own currency: `'Assets:Exchange -0.1 BTC {30000.00 USD, 2025-01-10} @
PRICE USD'`, `'Assets:Exchange 2 ETH {COST USD}'` and an income account with no
amount. Both sides are worth the same, so 0.1 times `PRICE` is 2 times `COST`.
Where the entry says what the units fetched in that currency (`1100.00 USD @@
1000.00 EUR`), the price is worked out. A fee in the coin paid becomes an expense
at its value, units sent to another account in the same transaction take their lot
with them, and a posting given no amount counts as what Beancount fills in. Bulk input
and `bea import` are refused the same way. Units held with no cost,
a commodity the account holds no lots of, a deliberate short and its cover, and
accounts under `NONE` or `AVERAGE` booking are written as before.

The side that receives records its cost. `0.1 BTC` beside `-6000.00 USD @@ 0.1
BTC`, or beside `-2 ETH @ 0.05 BTC`, balances, but Beancount books the BTC with
no cost basis beside the lots the account holds, as a price alone would. That is
refused (exit **2**, nothing written) with the purchase form in the lots' own
currency: `'Assets:Exchange 0.1 BTC {60000.00 USD}'` and `'Assets:Cash -6000.00
USD'`. What was paid in that currency gives the cost, per unit when it divides
exactly and as a `{{1000.00 USD}}` total otherwise. For the ETH, the form has
`{COST USD}` and `'Assets:Wallet -2 ETH @ PRICE USD'`, and 0.1 times `COST` is 2
times `PRICE`. A posting given no amount counts as what Beancount fills in, and
bulk input and `bea import` are refused the same way.

A fee taken out of the coin bought is given its value. `0.099 BTC` and
`Expenses:Fees 0.001 BTC` beside `-6000.00 USD @@ 0.1 BTC` is told
`'Assets:Exchange 0.099 BTC {60000.00 USD}'`, `'Expenses:Fees 60.00 USD'` and
`'Assets:Cash -6000.00 USD'`, and so is the entry with no amount on
`Expenses:Fees`. Where that does not come out in cents, the parts are totals that
add up to what was paid. A rebate in the coin gets its value too
(`Income:Rebates -30.00 USD`), and so does coin with no cost that another account
gives up beside the purchase (`Assets:Wallet -0.1 BTC @ 60000.00 USD`); coin that
account holds at cost moves with its lot, as a transfer below does. Units
received by an account that holds no lots of them, that cover a short, or that
only pass through are written as before, and so are `NONE` booking, the sale of a
lot costed in the units received, and coin that comes in with no purchase beside
it: a reward, a refund, a transfer.

A purchase is stated once. With the cost on the coin, `-6000.00 USD @@ 0.1 BTC`
says it a second time, and Beancount fills a posting given no amount with both
halves: beside `0.099 BTC {60000.00 USD}`, a blank `Expenses:Fees` would take 0.1
BTC and -5940.00 USD. That is refused (exit **2**, nothing written), whatever the
account holds and under any booking, and the refusal says to drop the BTC price
from `'Assets:Cash -6000.00 USD'` and what the blank posting takes then, 60.00 USD.
Where nothing is left for it, it says to leave the posting out. A posting given no
amount that takes several currencies with nothing stated twice (an opening
balance, a trip paid in two currencies, an exchange's trading account) is written
as before, and so is a purchase with every amount stated. Two deals in the same
coin and currency settled through one blank posting can read the same as one
stated twice; give that posting its amounts.

A sale is stated once too. The lot has its cost, so `7000.00 USD @@ 0.1 BTC`
beside `-0.1 BTC {} @ 70000.00 USD` gives up the coin a second time, and a blank
`Income:Gains` would take the lot's 3000.00 USD and -0.1 BTC, a loss where `report
capital-gains` has a gain. That is refused the same way: drop the BTC price from
`'Assets:Cash 7000.00 USD'`, and `Income:Gains` takes -4000.00 USD, as in the
report. A sale with no price is given one, what the cash says each unit fetched
(`'Assets:Exchange -0.1 BTC {30000.00 USD, 2025-01-10} @ 70000.00 USD'`), or an
`@@` total for each lot where that does not divide exactly. A fee in the coin is
given its value, and a gain already stated in money sets the price. Proceeds in
another currency, a swap written in the lot's own currency, a sale with every
amount stated, and a short or its cover stated once are written as before. So are
proceeds in a second coin (`2 ETH @ 0.05 BTC`) beside a lot sold at a cost in
dollars, which leave the same two halves in a blank posting: write those in
dollars.

A transfer names its lot in both postings. `Assets:OldBroker -4 VTI` beside
`Assets:NewBroker 4 VTI` balances, but Beancount reduces no lot for it: the old
account keeps its whole lot beside `-4 VTI`, and the new one gets shares with no
cost and no purchase date, so their sale never reaches `report capital-gains`. A
transaction that moves more units out of an account than it holds with no cost,
where it holds lots of them at cost, is refused (exit **2**, nothing written)
with the postings to write: `'Assets:OldBroker -4 VTI {100.00 USD, 2025-01-10}'`
and `'Assets:NewBroker 4 VTI {100.00 USD, 2025-01-10}'`, one group of postings
per lot when it takes several. Lots are taken in the order of the account's
booking, oldest first under `STRICT`; name others if those are the ones that
moved. A network fee paid in the same units (`-0.2 BTC` out, `0.1999 BTC` in,
`0.0001 BTC` to `Expenses:Fees`) carries the same lot cost, and so do units
given or spent with no amount in money. A posting given no amount counts as what
Beancount fills in. Bulk input rejects the row as `Row N, postings.<i>`, with
the lots the rows before it leave, sales as well as transfers, and `bea import`
marks it `invalid`. Units held with no cost (cash, points,
shares recorded without one) move as before, as do a commodity the account holds
no lots of, a transfer undone from the account it went to, a move into an
account that is short of the commodity, and accounts under `NONE` or `AVERAGE`
booking, which match no lot. Transfers a ledger already holds in this form are
not reported; [correct](#correct-a-transaction-already-written) one by undoing it
and recording it with its lot.

A transfer that names the lot in only one posting, or as `{}`, writes when
Beancount finds that lot (`Assets:OldBroker -4 VTI {}` from an account's one lot,
or from the oldest under `FIFO`, beside `4 VTI {100.00 USD, 2025-01-10}`). Where
it does not, the refusal gives the same form (exit **2**, nothing written) and
says why: `STRICT` finds `{}` ambiguous among several lots, `FIFO` takes another
lot than the one the other posting names, `NONE` never fills `{}` from a held
lot, or a posting with no cost cannot take the lot's. The lot a posting names is
the one moved, a fee comes out of the same lot, and units with no lot named leave
in the order of the account's booking. A transfer is a transaction whose units
leave one account and all arrive in others, with no price. One that also takes
in money, for a gains leg or from the account the units go to (as with trading
accounts), is a sale, and keeps the sale form above.

A stock split gives up the old units and takes the new ones back into the same
account for the same total cost, so its old units name their lot and its new
units keep that lot's date: `'Assets:Broker -10 VTI {100.00 USD, 2025-01-10}'` and
`'Assets:Broker 20 VTI {50.00 USD, 2025-01-10}'`. With `{}` on the old units it
writes when Beancount finds the lot: an account's one lot, the whole holding, or
the oldest under `FIFO`. Where it finds none, or another one, the refusal gives
those postings (exit **2**, nothing written) and says why. The lot is the one
whose cost, or date, the new units carry; where neither tells lots apart they are
taken in the order of the account's booking, and the refusal says so. New units
keep the cost as typed, take the lot's date over any other, and are given the
lot's own cost where a rounded one (`30 VTI {33.3333 USD}` for 1000.00 USD) would
not balance; one posting for several lots becomes one for each. New units may be
rounded, or cut, as a statement prints them: of a 4-for-3 split, `9.333333` and
`34.666667` are the lots of 7 and 26, and what the rounding leaves over is given
no posting of its own. Bulk input and `bea import` are refused the same way. A
split has no price and brings in no money: a transaction with either or with an
income account is a sale beside a purchase, and keeps the sale form above, unless
it is a return of capital or a spin-off, next.

A return of capital takes the units back at a lower cost beside the cash it paid,
a spin-off beside the new company's shares, and a ticker change or a
share-for-share merger gives the lot's whole cost and its date to another
commodity. None is a sale, so the old units name their lot and get no price:
`'Assets:Broker -10 VTI {100.00 USD, 2025-01-10}'` beside
`'Assets:Broker 10 VTI {95.00 USD, 2025-01-10}'` and `'Assets:Cash 50.00 USD'`, or
beside `'Assets:Broker 5 NEWCO {200.00 USD, 2025-01-10}'`. Where they name none (no
cost, or a `{}` for which Beancount finds no lot, or another one) and the
transaction balances with a lot held at its cost, the refusal names that lot
(exit **2**, nothing written), and rewrites the new units only to give them the
lot's date or a cost that balances. When several lots balance it says which, and
takes them in the order of the account's booking. Some transactions read as a sale
too, and are given both forms: shares of another commodity with no cost, or with
one that carries no lot's date; and cash left to fill beside new units with no
date. When units come back and no lot balances, the refusal says what the lot would
have cost and which comes nearest. Bulk input and `bea import` are
refused the same way. The sale form stands alone where money comes in and no units
do, and wherever a posting has a price or an income account (record a dividend paid
the same day on its own) or an expense takes the difference, unless the new units
have the date of a lot, next.

An amortization, an accretion and a write-down give a lot another cost, and income
or an expense takes the difference: a bond's premium for the year, or the interest
that a savings bond or a CD keeps. As many units come back as are given up, with
the date (or the label) of a lot the account holds, and that is the lot given up. So
the old units name it, with no price and no posting for a gain:
`'Assets:Broker -5 NOTE {1012.00 USD, 2025-02-05}'` beside
`'Assets:Broker 5 NOTE {1009.00 USD, 2025-02-05}'` and `Income:Interest` with no
amount, alone or beside the coupon. Where they name none, or have a `{}` that
Beancount fills from another lot, the refusal names that lot (exit **2**, nothing
written) and leaves the other postings as typed. `bea import` still writes the
second kind, with a warning that says the same. Of two lots of that date the typed
amounts say which. Where they do not, the sale form above stands, as it does for new
units with no date or the transaction's own, which were bought that day, and where
both cash and an income account for gains take a part.

New shares of another commodity written with no lot date are dated the
transaction's own day, as a purchase is. `'Assets:Broker -10 FB {}'` beside
`'Assets:Broker 10 META {100.00 USD}'` is a ticker change that keeps the day FB
was bought, or a swap at exactly its cost that does not, and nothing in it says
which. So it is written, with a warning on stderr (in `--json`, under
`warnings`) that gives the day the new lot is dated and, for when the holding
period carries over, the posting to write instead
(`'Assets:Broker 10 META {100.00 USD, 2024-01-10}'`), one for each lot given up.
Where the transaction does not say which lot became which units, the warning
lists the lots with their dates. Where several commodities become one, or one
becomes several, they may be goods made that day, and the warning says that their
date is then right. To [correct a transaction already
written](#correct-a-transaction-already-written), undo it and record it with
those postings. Bulk input says it under `Row N`, as `bea import` does in the
preview and with `--apply` (in `--json`, under `validation_warnings`). There is
no warning when the new lot has a date, even the transaction's own, or when the
lots given up are of that day. Nor is there one for a sale or a purchase: a
posting that gives units up has a price, one has no cost (cash, an income or an
expense account), or either side is money held at cost, which is a currency, or
units that cost exactly one each, as a money market fund or a stablecoin does.

Round-trip guarantee: the `units`, `cost`, `price`, and `price_total` shapes
in `add transaction --json` output are valid `add transactions` input, so a
returned posting pipes back into `--from -` unedited. A `@@` total is
answered as `price_total` with `price` null, never as its divided unit price.
Transaction and posting `meta` preserve text and booleans; numeric, date and
amount metadata use tagged objects: `{"kind":"number","value":"1.125"}`,
`{"kind":"date","value":"2026-08-03"}`, or
`{"kind":"amount","number":"5.25","currency":"USD"}`. A JSON float in a
tagged `value` or `number` rejects the row, because the float cannot hold the
decimal exactly; send a decimal string. An untagged float (`"rate": 0.3`) is
refused the same way, naming the tagged number to send, while an untagged JSON
integer is exact and is written as is. An array, an untagged object, a tagged
object with other keys, the reserved keys `filename`/`lineno`, or a key that
does not match `[a-z][A-Za-z0-9_-]+` (`Category`, `a.b`, `__x`) likewise
reject their row, reported as `Row N, meta.<key>` (or
`postings.<i>.meta.<key>`), so `--partial` still writes the others. A row
`date`, a cost `date` and a tagged date `value` must be `YYYY-MM-DD` strings,
like every `--date` flag; Unix timestamps, `20260201`, week dates
(`2026-W05-7`) and times are refused. JSON listing includes
`source.filename`/`source.lineno` separately; those locations are never written
back as transaction metadata.

## Updating directives

An import parks rows it cannot categorize on `Expenses:Uncategorized` with
flag `!`. List that review queue and recategorize each row with `bea update
transaction`, and the queue drains without a hand edit:

```bash
bea add transaction "Mystery" --date 2026-08-02 --flag '!' --posting "Expenses:Uncategorized 5" --posting "Assets:Checking" --meta 'import-id:demo-1'
bea list transaction --flag '!' --details
bea update transaction --id demo-1 --account Expenses:Dining --flag '*'
bea update transaction --id demo-1 --account Expenses:Dining --flag '*' --apply
bea list transaction --flag '!'
```

`--id` takes the row's import-id, a `ref` metadata value, the bank's own
transaction ID, or `file:line`; an id shared by two rows is refused rather
than guessed at. A bank ID is what a CSV import keeps from its `id` column as
`bank_id` (and an OFX import from FITID as `fitid`, a Python importer as
`transaction_id` or `imported_id`), so the ID printed on the statement finds
the row whose import-id reads `bank:TX-1001` without the prefix. A transfer
merged from two statement rows (a beancount-migrate pair) also answers to the
second row's ID it keeps as `import-id-2`, the one importing that account
reports as already in the ledger. An import-id wins over a `ref`, and a `ref`
over a bank ID, when they spell the same value. A bare `--account` retargets the queue's leg, while `OLD=NEW`
retargets every posting to OLD, and a batch row's DETAIL counts them (`account: … (2 postings)`) when there
are several. An entry that posts to the holding account more than once, such as a split receipt with two
`Expenses:Uncategorized` legs, refuses a bare `--account` when `--id` names the entry rather than one leg,
and lists each leg's `file:line`: pass one of those as `--id` and only that posting moves, with a bare
account or with `OLD=NEW`.
An `--id` on a posting that already posts to the new account changes nothing, and neither does `OLD=NEW`
on an entry that posts to NEW and not to OLD: it exits **0** and says so, as a finished row of a batch does
(below). A retarget
onto the entry's only other account is refused when the amounts cancel out
there: the queue leg of a row imported from `Assets:Checking`, moved to
`Assets:Checking`, would post against its own source. It exits **2** and
writes nothing, as `bea import` refuses that account; a batch rejects that
row, or both of two rows that only together move every leg there. An entry
that leaves something on the account writes: a stock split, lots merged at
their average cost, dollars changed into euros, shares bought with the
account's own cash. Lots put back at the cost they had cancel out unless the
cost writes the new date. Merging the leg into another
account the entry splits to beside its source still writes. An entry with
no postings, such as a dated reminder, has no leg to retarget: either form of
`--account` on it exits **2** and writes nothing, and a batch rejects that
row. `--flag`, `--tag`, and `--narration` retouch the header, of that entry
too. Every form previews a diff and
writes only with `--apply`, and only the entry's own lines change. A
retargeted posting line is written the way `add` writes a new one: aligned
where `bea format` would put it in the edited file, so a formatted file stays
formatted after a recategorization and the `bea-format` pre-commit hook keeps
passing. Two cases are out of reach without touching other entries: a new
account wider than any before it, and retargeting away the file's widest
posting prefix, after which `bea format` narrows the whole file's column. In
both, the retargeted line already sits where `bea format` puts it, so a later
format realigns only the older lines. The line's flag, amount and comment keep
their text, every other line keeps its bytes, and the preview diff shows the
line as it will be written. The preview
validates the edit as the apply does: one the ledger would refuse (an unknown
account, say) prints its diff and the ledger error and exits **1**, and
`--json` keeps the diff in `error.result`. With `--allow-errors`, an error the
edited transaction already had is tolerated only while it reads word for word
as before: moving a leg off a closed account onto a misspelled one is refused
as a new error, as the same misspelling on a transaction with no error is.

A new narration is written on one line. Where the old one ran over several, the
lines below the entry move up, and an error that the ledger already had there
stays an old one. Messages name each line as the file has it: as written after
`--apply`, and as it was in a preview or where nothing was written. A
`file:line` id that you noted for an entry further down then names another line:
look it up again, as with `SELECT location` below.

The line in `file:line` may be any of the transaction's own lines: its
header, a metadata line, a posting, or a posting's metadata. So the location
`bea query "SELECT location WHERE account = 'Expenses:Uncategorized'"` prints
for the review-queue leg, such as `/home/me/books/main.bean:30:`, works as
`--id` (or a batch's `id` cell) exactly as printed, Beancount's trailing colon
included. A line on no transaction (a blank line, a comment between entries,
another directive) is refused. A posting's own line also names that leg
when the entry posts to the retargeted account more than once, as above.

An account change is matched against the entry's posting lines as the file
writes them, because those are the lines it rewrites. A plugin that renames a
posting's account, such as a payee categorizer that turns the
`Expenses:Uncategorized` leg `bea import` writes into `Expenses:Food`, or
`rename_accounts`, therefore changes nothing about which leg an update finds:
the bare form, `Expenses:Uncategorized=NEW` and the leg's own line all retarget
the written line. `bea list` and reports show the plugin's name, so naming that
one as OLD is refused with exit **2**, naming the line, the account it writes,
and the `OLD=NEW` to use instead; other refusals list the written accounts,
each followed by what the plugin reads it as. The edit is still validated with
the plugins, and when they read a retargeted line as another account after
the edit (moving that categorized leg back to `Expenses:Uncategorized`, say),
the preview and the apply warn that reports will show that account instead.

An update is planned and checked against the loaded ledger, so a transaction
a plugin held back (see `list --on-disk`) cannot be updated: its id or any of
its lines is refused with exit **2**, naming the line it is written at and the
plugin that keeps no copy of it, such as a `fava.plugins.amortize_over` entry
dated after today. Edit that entry in the file instead. It is never reported
as missing from the ledger.

A relative path in `file:line` is read from the working directory first and
then from the root ledger's folder, the base `--into`, `include` lines and
the `WRITTEN IN` listings use: run from the folder holding `books/`,
`bea --file books/main.bean update transaction --id 2026/jan.bean:5` finds
`books/2026/jan.bean`. When both places hold such a file, the one the ledger
loads wins. An id shaped `file:line` that names a file in neither place is
looked up as an import-id, `ref`, or bank ID, and its refusal names where
it looked. A `\` in its file is a folder separator only on Windows: on macOS
and Linux, when the `/` spelling names a file, the refusal says so and gives
that id (`2026/jan.bean:2` for `2026\jan.bean:2`), for `--id` and a batch
row's `id` alike.

Both update commands accept `--into FILE` to explicitly select the existing
file the entries must belong to. Keep `--file` on the governing root;
`--into` resolves relative to that root's directory and skips automatic root
discovery, including when its search budget is exhausted. Repeat the same
`--id` and change options, or the same `--from` mapping:

```bash
bea --file main.bean add transaction "Review selection" --date 2026-08-02 --posting "Expenses:Dining 5" --posting "Assets:Checking" --meta 'import-id:selection-demo' --into 2026.bean
cat > selection.json <<'EOF'
[{"id":"selection-demo","narration":"Reviewed"}]
EOF
bea --file main.bean update transaction --id selection-demo --narration Reviewed --into 2026.bean
bea --file main.bean update transactions --from selection.json --into 2026.bean --apply
```

This constrains updates in place: it never moves entries or creates a file.
An `--into` typed with `\` whose `/` spelling is the entry's file is refused
with exit **2** and given that spelling, as `add --into` is.
Lookup and validation still use the whole selected ledger, so duplicate ids
remain ambiguous and a root's balance assertions still govern an included
file's edits. A batch row outside the selected file is rejected; valid rows
in that file retain the normal batch behavior. Without `--into`, entries keep
their existing locations across the include graph.

An update rewrites the file its entry lives in, as `add` writes: for a root or
include reached through a symbolic link, that is the file the link points to,
and the link stays a link. The diff, each row's `target` and the success line
name the file written; the batch line lists every file it wrote.

A longer queue goes through one mapping file, previewed and then applied in a
single write per file; a rejected row never aborts the valid ones:

```bash
bea add transaction "First" --date 2026-08-02 --flag '!' --posting "Expenses:Uncategorized 5" --posting "Assets:Checking" --meta 'import-id:demo-1'
bea add transaction "Second" --date 2026-08-03 --flag '!' --posting "Expenses:Uncategorized 7" --posting "Assets:Checking" --meta 'import-id:demo-2'
cat > queue.csv <<'EOF'
id,account,flag
demo-1,Expenses:Dining,*
demo-2,Expenses:Groceries,*
EOF
bea update transactions --from queue.csv
bea update transactions --from queue.csv --apply
bea list transaction --flag '!'
```

A mapping saved from a spreadsheet reads as it was saved: the header row
decides the separator, so a file separated by semicolons (what Excel, Numbers
and LibreOffice write as "CSV" where the comma is the decimal mark), tabs (a
TSV download) or pipes reads like the comma form, and cells may then hold
commas. Header names ignore case and surrounding spaces, so `ID;Account;Flag`
is `id,account,flag`; a header that names any other column is refused, and
nothing is written. A column without a name is passed over while it is empty,
and refused if one of its cells holds something.

An entry with both accounts wrong takes two rows with its id, one for each:

```csv
id,account
demo-1,Assets:Checking=Liabilities:Card
demo-1,Expenses:Dining=Expenses:Groceries
```

Every row is read against the entry as it was before the run, so the order of
the rows does not matter, and the same mapping run again finds both finished.
Their ids may be of different kinds. Give the flag, tags and narration on one
of the rows, or the same on each. The legs of a split entry, which posts to one
account more than once, each take a row with the leg's own line as the id:
`main.bean:10,Expenses:Food,*` and `main.bean:11,Expenses:Dining,*` split a
receipt's two `Expenses:Uncategorized` legs. A row naming that entry whole, by
its import-id for example, beside such rows is refused with the legs no row
names yet, each by the line to use as its id.

Rows of one entry that go against each other are all rejected, and each reason
says what to do. They move one posting to two accounts, ask for two different
headers, or together put every leg on one account where the amounts cancel
out. By the entry's id, so do two rows that exchange its accounts (`A=B` and
`B=A`) or follow one another (`A=B` and `B=C`): run again, they would move a
posting once more. Name each posting by its own line, and they are written. A
row that repeats another one is rejected, since its id may be a mistake. Where
one row is wrong by itself, such as one to an account that is not open, the
others are written and its reason says so: correct it and run the same mapping
again.

Whenever two rows name one entry, even when one of them is rejected, the
summary line counts rows and names the transactions they changed, `Updated 2
of 2 rows (1 transaction)`, where it otherwise reads `Updated 2 of 2
transactions`; under `--json`, `written` and the other counts are always rows.

JSON rows use the single-row fields; pass `--from -` to read either form from
stdin. A JSON mapping is an array even for one row, and its `id` may be a whole
number, as `bea --json list` shows a numeric `transaction_id`. With `--apply`, any rejection exits **1** with per-row results, as `bea
add transactions --partial` reports. A preview writes nothing and exits 0 even
when it rejects rows: each rejection shows in its row status and in the
`rejected` count (`data.rejected` under `--json`), so a script that previews
before applying checks that count, not the exit status. A rejected row's
`reason` says what failed and its `details` list the located ledger errors
behind it, which the text preview prints beneath the row. Rows are judged in
the order apply writes them: file by file in path order, and in mapping order
within a file. When rows each pass alone but break the ledger together (two
currencies in a `onecommodity` account, two moves past a toleranced balance
assertion), the row that breaks the rows kept before it is rejected, and its
reason names the kept rows it fails with; every row outside the conflict still
writes. Rows of one entry are tried together there, as one may hold only with
the other, and where only the two together fail, neither is written. Fix the
rejected rows and run the same mapping again: a row it already applied reports
`unchanged`, so the rerun exits 0 once every row is valid.

A finished `OLD=NEW` row finds a posting to NEW and none to OLD. A row with the
wrong id or the wrong OLD can find the same, so DETAIL says what was there:
`no posting to Expenses:Dining; already posts to Expenses:Groceries`. Under
`--json` that is the row's `note`. Read these on the first run of a mapping,
when no row should be finished yet. The row's flag, tags and narration are
applied all the same, and it is `ok` where they change something. It is
rejected where the entry posts to neither account, and where OLD is no account
of the ledger but nearly the name of another one in the entry
(`Expenses:Dinning` beside `Expenses:Dining`). Name rows by an import-id, `ref`
or bank ID, not by `file:line`, when one of them replaces a narration written
over several lines: the lines below it move up, and the next run would read
other ones.

An edit an editor saves while the batch runs stops it with exit **4** and is
kept, as in any write: files already written stay written, the message and
`result.written_rows` name their rows, and the same rerun applies the rest.
A stop, or a later file bea cannot write (read-only, hard-linked, a full disk),
ends the batch the same way with its own exit status, and also lists the rows it
did not write in `result.unwritten_rows`.

### Correct a transaction already written

`bea update` changes no date, payee, price, amount or lot. Where one is wrong, a
second entry undoes the transaction and a third records it right. Write them in
one batch, the undoing first, both dated the transaction's own day. The entry
that undoes a sale puts the units back into the lot they left, named with its
date, at the price they were sold at, and turns the other postings round. Here a
sale took the lot of January instead of February's:

```bash
cat > correction.json <<'EOF'
[
  {"date": "2026-08-01", "narration": "Undo: wrong lot", "postings": [
    {"account": "Assets:Coinbase", "amount": "0.03 BTC {60000.00 USD, 2026-01-10} @ 80000.00 USD"},
    {"account": "Assets:Checking", "amount": "-2400.00 USD"},
    {"account": "Income:Gains"}]},
  {"date": "2026-08-01", "narration": "Sell", "postings": [
    {"account": "Assets:Coinbase", "amount": "-0.03 BTC {70000.00 USD, 2026-02-10} @ 80000.00 USD"},
    {"account": "Assets:Checking", "amount": "2400.00 USD"},
    {"account": "Income:Gains"}]}
]
EOF
bea add transactions --from correction.json
bea report capital-gains --time 2026
```

Where the day itself is wrong, undo it on the day it has and record it on the
right one. The batch matters where a `balance` of an account they post to comes
later: either entry alone breaks it, and after an undoing dated past it the right
entry no longer fits, until that date is changed in the file. The day matters for
prices too: under `implicit_prices` a wrong price undone a month later becomes
the newest one. A year whose books are closed is the exception: it keeps the
wrong entry, and both are dated in the open year, which takes the old gain back
and books the right one.

## Reports

Human tables round each currency to the finest precision the ledger itself
uses for it, so a whole-dollar ledger prints `10 USD` rather than `10.00`.
That precision comes from posting amounts and balance assertions (or
`option "display_precision"`), not from price quotes or cost numbers, so a
`price AAPL 191.559998 USD` does not make a cents ledger print six decimals.
An amount Beancount inferred for an omitted leg — units times a cost or a price
— counts only for a currency the ledger never writes with decimals itself, so
an omitted cash leg on a `{191.559998 USD}` purchase leaves a cents ledger in
cents, while an inferred `31.5 USD` in a whole-dollar ledger is not rounded away.
Only its value's digits count: `2.5 FUND {10000 JPY}` infers `-25000.0 JPY`, a
whole number, so a whole-yen ledger still prints whole yen. A padding
transaction is computed the same way, as the balance assertion less the booked
balance, so after a preset ledger books the cash leg of `Expenses:Food 30` at
`-30.000 USD`, a pad to `965.50 USD` that inserts `-4.500 USD` leaves the
reports in cents. Its precision is bounded by the transaction's written numbers: division noise
from a total price such as `3 HOOL @@ 1000 JPY` does not add decimal places.
An inferred amount can widen a currency but never narrow it. In a currency
no posting amount or balance assertion writes, the floor is the digits of the
costs and `@` prices its transactions write in it (not `price` quotes), up to
two decimals: after `10 VT
{90.05 EUR}` (or `{90.00 EUR}`) with the cash leg omitted, the euro account
reads `-900.50 EUR` (`-900.00 EUR`) and a conversion into euros keeps its
cents (`1,636.36 EUR`), as native `bean-query` prints them, while `2.5 FUND
{10000 JPY}` in a ledger that never writes yen still prints `-25,000 JPY`.
A currency no posting names — usually a `--conversion` target — has no
precision to infer and renders with two decimals, widened until every nonzero
figure the report prints in it keeps two significant digits, the rule `bea
query` follows. With `price BTC 95000.00 USD`, `-x BTC` prints a 12.30 USD
lunch as `0.00013 BTC` rather than `0.00 BTC`, and every BTC figure in that
report, totals included, shares those five decimals; a `-x EUR` report stays
in cents. A register also keeps each row's move visible: its BALANCE column
widens until every change from the row before keeps two significant digits
too, so after `0.10526 BTC` that lunch reads `0.10513 BTC`, not a second
`0.11 BTC`. `--json` and `--format csv` keep the exact value either way. The per-unit figures, `report holdings`' AVG COST and
`report register`'s COST column, also keep the digits their lots were costed in,
so a `{0.0042 USD}` lot shows `0.0042 USD` rather than `0.00 USD`, and a
`{0.30 USD}` lot in a whole-dollar ledger shows `0.30 USD`. A per-unit cost
Beancount divided out of a total `{{100 USD}}`, a compound `{100.00 # 9.95 USD}`
or an interpolated `{USD}` cost that does not divide evenly adds no digits: over
3 units those show at the display precision (`33.33 USD`, `103.32 USD`), not the
28 digits of the quotient. An average that does not divide evenly still rounds
to that finer precision.

Report interval breakdowns cover the complete requested period, including more
than 100 daily or monthly intervals. The interval selects the aggregation
grain, not a limit on the returned history.

No series point is dated after the report's as-of date. Without `--time` the
last bucket ends on the as-of date — a ledger whose last entry is `2026-02-10`
closes its `-i yearly` series on `2026-02-10`, not `2026-12-31` — and earlier
buckets end on their interval boundary.

When `--time` starts or ends partway through an interval, the first or last
bucket is a fragment of it — `-t 2020-03 -i weekly` starts on Sunday
`2020-03-01`, the last day of an ISO week, and ends on the Monday–Tuesday tail
of one that runs into April. Flow series (income statement periods, the
overview's income and expense series) drop such a fragment when no
transaction in it posts to an income or expense account (within `--account`),
so a clipped boundary does not read as one more quiet week. A fragment with
such a transaction stays, a plugin's included (a transaction on `2020-12-31`),
and so does the only bucket of a short filter. A balance assertion, a price or
an open on the boundary day does not keep an empty row. Balance series (net worth, assets, liabilities, equity) keep
every bucket, because their value is real whether or not the fragment saw
activity and the series must still reach the as-of date.

```bash
bea report overview
bea report income-statement
bea report balance-sheet
bea report trial-balance
bea report holdings
bea report register Assets:Checking
bea report capital-gains
bea balance Checking
```

`bea balance [ACCOUNT…]` prunes the trial balance to the subtrees whose
account names contain any argument (case-insensitive, and insensitive to
Unicode normalization), keeping ancestors for structure. Accounts closed by the `--time` end date that
hold no balance are excluded from filtered views; a closed account still holding
money stays, so totals agree with the trial balance. With no argument it prints the trial balance; `--conversion`, `--time`, and `--allow-errors`
work as in reports. Under `--json` the terms are listed one by one in
`account_filters` (`["food", "cash"]` for `balance food cash`, `["food cash"]`
for `balance "food cash"`) beside the space-joined `account_filter`, and with
several terms the text heading quotes each one (`'food' or 'cash'`). Quote a
`--time` range (`-t '2026-01 - 2026-03'`): unquoted, the shell splits it into
words, and an argument that is a lone `-` or `to` (any case) between two ends
of a period — `--time` counting as the first — is refused (exit 2, before the
ledger loads) with the quoted range to pass, as `bea report` refuses the same
extra words. So `bea balance food -t 2026-01 - 2026-03` answers `quote the
range: -t '2026-01 - 2026-03'`, and `bea balance 2026-01 to 2026-03` answers
`-t '2026-01 to 2026-03'`, whatever accounts the ledger holds. A lone en or em
dash there (`2026-01 – 2026-03`, as a document or a chat reply types the range)
is refused the same way, with the range spelled with the hyphen `--time` reads:
`quote the range with a plain hyphen: -t '2026-01 - 2026-03'`. Without a period
on both sides the term is an ordinary substring: `bea balance -- -` matches
hyphenated accounts and `bea balance to` matches `Assets:Stock`.

All seven accept `--time / -t` and `--allow-errors`. All but
`capital-gains` also accept `--conversion / -x`: conversion defaults to the
ledger's single operating currency, and with zero or multiple operating
currencies it defaults to `units` and keeps currencies separate.
`capital-gains` takes no conversion — gains stay in each lot's cost currency
so the rows tie to the booked gain postings. All but `trial-balance`,
`holdings`, `register`, and `capital-gains` accept `--interval / -i`
(`monthly`, `quarterly`, `yearly`, `weekly`, `daily`, `fiscal_year`,
`fiscal_quarter`; default `monthly`). As in Fava, `fiscal_year` and
`fiscal_quarter` group by the ledger's `fiscal-year-end` option (see fiscal
periods below): under `"03-31"`, `-i fiscal_year` closes its buckets on March
31, and under `"01-31"`, `-i fiscal_quarter` closes them on April 30, July 31,
October 31 and January 31. A ledger whose fiscal year is the calendar year
(no option, or `"12-31"`) refuses both names (exit 2) naming the option, and so
does `fiscal_quarter` on a year that does not start on the first of a month
(`"04-05"`); an invalid option refuses them as it refuses a fiscal `--time`
(exit 1).

`holdings` lists every non-cash position with units, average cost, cost
basis, and market value, grouped by account or — with `--group-by commodity`
— by commodity across accounts; `--account / -a` narrows the positions. A
group stays while any of its lots is held, even when long and short lots net
to zero units; such a group has no average cost (`null` under `--json`).
Under a currency conversion, lots of one commodity costed in different
currencies (`10 VT {100 USD}` and `10 VT {90 EUR}`) are one group once
valued into that currency: `20 VT` at an average `104 USD`. Under `units`,
`at_cost` and `at_value`, or when a cost currency has no rate into the
target, each cost currency keeps its own group, which its average cost's
currency tells apart.
Cash is told apart by its commodity: an uncosted balance in an operating
currency, or in a currency lots are costed in (EUR beside `{140 EUR}` lots), is
cash and left out. Being quoted in does not make a commodity money: with
`price ETH 0.05 BTC` or `2 ETH @ 0.05 BTC` in a USD ledger, a BTC balance is
still a holding, and so is an uncosted `500 EUR` that no lot is costed in
(valued at its quote) unless EUR is declared with
`option "operating_currency" "EUR"`. Only a ledger that declares no
`operating_currency` also treats every posting-price and `price`-directive
quote currency as cash. Only balance-sheet accounts hold positions: a balance
under Income, Expenses or Equity is a flow and never a holding, with a cost (the
`Expenses:Fees 0.001 BTC {60000.00 USD}` a transfer paid in coin) or without one
(`Expenses:Travel 100 EUR @ 1.1 USD`), so units that were spent are neither
listed nor valued, and `--account Expenses` answers `No holdings.`;
`bea balance Expenses --conversion units` shows them. Every other
uncosted position — shares bought as `3 AAPL @ 200 USD` — is a holding with an
unknown basis: it joins the costed group of the same commodity when there is
exactly one and a period-end quote (in the requested currency, or in that
group's cost currency under `units`, `at_cost` and `at_value`) values it, and
its group's average cost and cost basis are
`null` (text `—`). With no such quote it keeps its own row in its units, as it
would in another account, beside the costed lots valued at cost (`2 HOOL` and
`90.00 USD`; "costed lots valued at cost, the rest shown in units"), so the
grouping never changes the totals. As on the balance sheet, only a lot steps
through a second currency, the one it was costed in: with `price KES 0.0070
EUR` and `price EUR 1.10 USD`, an uncosted `100,000 KES` has no USD value until
the ledger holds a `price KES … USD`. The cost-basis total then leaves those
groups out, and `cost_basis_complete` is `false` (text: "excludes positions
without a cost basis").
`register` takes the account as a positional argument instead of `--account`
and lists one subtree's dated postings oldest first with the running balance,
each row valued at its own date (a later quote never values an earlier row;
a row before the first quote follows the missing-price policy below and
names its own date in `missing_price_dates`). Its last row is the
trial-balance total: when a market conversion values the holdings
differently at the as-of date than at the last posting, one closing row
(`entry: "closing"`, dated the as-of date, no amount, text description
`Valued at the as-of date`) carries the end-date valuation. Under `units`
and `at_cost` there is no closing row. An income or expenses register
follows the statements' flow rule instead: each posting is valued at the
price on its own date, the running balance is the sum of those values, and
no later quote revalues it, so it has no closing row and its last row is
the trial-balance total (two 100.00 EUR trips at 1.00 and 2.00 USD read
100.00, then 300.00 USD). A posting with no quote on its day stays in its
own commodity and names that day in `missing_price_dates`. A `balance` assertion in the subtree
is a row too (`entry: "balance"`), and it moves nothing: its `amount` is
`null` (blank AMOUNT, empty CSV `amount` cell), so the amount column still
sums to the balance. The asserted figure is `asserted`; text reads
`Balance check: 70.00 USD`. A failed assertion (shown with
`--allow-errors`) reads `Balance check failed: 80.00 USD asserted`, and its
`difference` is Beancount's accumulated minus asserted (`-10.00 USD` when the
account held 10.00 USD less); a passing one has `difference: null` and
`checked: true`. Under `option "plugin_processing_mode" "raw"` without
`plugin "beancount.ops.balance"`, Beancount checks no assertion, so each reads
`Balance assertion (not checked): 70.00 USD` whether or not the account meets
it, with `difference: null` and `checked: false`. CSV carries these in the
trailing `asserted`, `asserted_currency`, `difference` and `checked` columns;
rows that are not assertions have `checked: null` (an empty CSV cell). COST
names the lot behind a posting as `list transaction` does: the per-unit cost,
then its date and label
(`100.00 USD (2024-02-01, "grant-1")`), so lots with the same cost and date,
such as two grants vested on one day, read apart. `--json` carries
`cost.date` and `cost.label` (`null` without a label), CSV `cost_date` and
`cost_label`. The text table adds an ACCOUNT
column whenever a row posted below the requested account, even when every
row hit the same subaccount. A market value from a stale
managed quote reads `1,700 USD (stale)`; under `--json` each group names the
source behind its quotes in `price_source` / `conversion_source`.
`capital-gains` lists one row per closed lot — acquired and sold dates,
quantity, proceeds, basis, and gain — with `--from-date / --to-date`
bounding the sales (both ends inclusive). `--account / -a` selects the account
that held what was sold (`Assets:Broker`), not the one that took the gain, the
cash or a fee. When it finds no sale there, but sales in the period (or
reductions without a price, below) do post to an account it matches, the report
says so and names up to five accounts to ask for: `No sales from
Income:Gains:Taxable: --account selects the account that held what was sold.
Sales that post to Income:Gains:Taxable are listed under Assets:Broker.` Text
has this line in place of `No sales.`, `--json` has it in `warnings` (otherwise
empty), and with CSV it goes to stderr. A lot's label follows its acquired
date, spelled as in `list transaction` (`2024-02-01 "grant-1"`), so sales
from two lots with the same cost and date, such as two grants vested on one
day, are told apart; `--json` and CSV carry it as `label` (`null` or empty
without one). Gain is proceeds minus basis,
positive for a gain and negative for a loss: the opposite of the Beancount
sign on the booked gains posting (`Income:Gains -300.00 USD` books a 300 USD
gain). No figure in the report is an account balance, so the text heading
states this convention instead of the Beancount-signs line, and JSON carries
`gain_signs: "positive_for_gain"` and no `balance_signs`. Rows bucket into held one year or
less vs more than one year by calendar date, with no tax rules attached: a
lot is more than one year only when it sold after its acquisition date's
anniversary (29 February's is 28 February), so a lot held exactly one year
stays short even across a leap day, and `held_days` stays the plain count.
A sale priced with a `@@` total reads that total as written: `-0.333 AAA
{100 USD} @@ 5.00 USD` has proceeds of `5.00 USD`, and a sale booked against
several lots gives each its share by quantity. Beancount keeps only the
total over the units, which `0.333` does not divide, so multiplying it back
read `5.000000000000000000000000002`. The lots of one `@@` line share its
total exactly: when the units divide every share (two 0.333 lots of `@@
10.00 USD` read `5.00` each) each lot's share is the total times its
quantity over the line's units; when they do not, a lot's share is the
line's share through that lot less its share before it, in booking order,
each rounded half-even to the total's written decimal places. Three 1-unit
lots sold `@@ 1000.00 USD` read `333.33`, `333.34` and `333.33 USD`, which
sum to the total and so tie to the booked gain; a cover shares its total
the same way as basis.
A lot bought at a total cost, `{{1000.00 USD}}` or a compound
`{300.00 # 10.00 USD}`, keeps only the per-unit cost Beancount divided out
of it, which three units do not divide. A sale's basis (a cover's
proceeds) is its quantity times that cost, rounded only as the sale's own
gain is booked. When the sale leaves an amount to booking (a bare
`Income:Gains`), Beancount rounds it to the decimal places the sale's
amounts are written in, and the basis is rounded there too. A sale written
in whole numbers rounds nothing, so its basis and gain keep the 28 digits
its gain is booked with (`266.6666666666666666666666667` in `--json` and
CSV), and text prints them at the ledger's places. When the sale writes
every amount, the basis is rounded to the most decimal places any of them
is written with, so a gain written `-266.667` beside `600.00` reads
`266.667`. A whole `{{1000.00 USD}}` lot sold for `1700.00` reads
`1000.00`; three separate 1-unit sales for `600.00` read `333.33` each,
and their `266.67` gains are the `-266.67` each sale books. The compound
lot reads `910.00`, as `{{910.00 USD}}` does.
A sale's row reads the same whether `--time` or the date bounds select it,
even when its lot was bought before the period.
A closed lot is whatever a priced posting actually reduced, long or short:
covering a short (or settling a costed foreign-currency payable) reports the
opening cost as proceeds and the cover price as basis, and opening a short
realizes nothing. An account booked `"NONE"` matches no lot, so a sale that
names a lot's cost but not its date (`-5 ABC {100 USD} @ 200 USD`) is dated
its own day and closes no held lot by key; it is read as reducing the
account's net holding of that commodity in that cost currency, up to that
holding (any excess still opens a short), at the posting's own cost and
price, the gain the transaction booked. Its acquired date and label are those of the one
held lot at the same cost number (and label, when named); with none, as for
an average cost such as `{125 USD}`, or several, `acquired` is empty and the gain
totals under holding unknown. Name the lot's date (`{100 USD, 2025-01-10}`)
to keep the acquisition date. A sale of a lot dated after the sale, which only
a hand edit writes (`bea add` refuses one), has no holding period rather than a
negative one: its HELD reads `unknown`, `held_days` and `long_held` are `null`,
CSV's `term` is `unknown`, its gain totals under holding unknown, and the text
ends with `1 sale reduces a lot dated after it, so its holding period is
unknown: main.bean:15 (correct the lot's date where the lot was acquired).`
`--json` lists each such sale under `lots_dated_after_sale` (date, `file`,
`line`, account, commodity, acquired and label).

A sale recorded wrong is undone and recorded again, [in one
batch](#correct-a-transaction-already-written). `capital-gains` lists the entry
that undoes it as a row that takes the sale back: its quantity, proceeds, basis
and gain are negative, and it is dated the day of the undoing. Its acquired date, days held and total are the undone sale's, so the two cancel
in one total, even when the lot's anniversary came between them. A sale undone
the next year stays in its own year and is taken back in the next, as in the
books. An entry takes a sale back when it names a lot (cost, date and label)
the account sold units of by the end of that day, and gives the sale back:

- It takes the gain back: at its price, it debits the account that took the gain
  or credits the one that took the loss. That is an account the sale posted to
  or, beside a cash leg, any income account (or, for a loss, any expense account).
- A sale at cost has no gain to take back. There the entry is at the sale's
  price and takes the cash back out of an account the sale paid it into.
- On the day the lot was bought, a purchase opens the same lot. There the entry
  has to take both the gain and the cash back from the accounts of that sale, so
  shares bought back the same day stay a purchase.

Any other units that come into a sold lot take nothing back: a purchase, a
transfer (out and back too), a split, a return of capital, a lot carried through
equity. No more units are taken back than were sold. When several sales of the
lot fit, the one nearest in price is taken back, then one whose accounts are all
the entry posts to, then one of as many units, then the latest, since a mistake
is mostly found soon. A cover of a short is undone the same way. An entry that
leaves out the lot's date (`{60000.00 USD}`) on a later day buys a new lot, and
the sale stays.

A reduction without a price states no proceeds, so it is never a row. Splits, own-account transfers and
returns of capital are such reductions, and the same transaction takes the commodity back in
with the basis it had, less any capital paid back, so they stay out, also beside a dividend, a fee or a cent of rounding. So do a
ticker change, a share-class conversion and a stock-for-stock merger
(`-10 OLDCO {100.00 USD, 2025-01-02}` beside `5 NEWCO {200.00 USD, 2025-01-02}`):
every posting of the transaction is a lot held at cost and one runs the other
way, so it balances lot for lot, carries the basis over and books no gain. Any other
one has a leg outside the lots, such as a sale to cash written without `@ PRICE`
or a merger paid partly in cash, and may have booked a gain,
so the report names it instead of totalling short: text ends with
`1 lot reduction without a price is not counted: main.bean:25 (add @ PRICE to
report it as a sale).` (never a bare `No sales.`), `--json` lists each under
`unpriced_reductions` (date, `file`, `line`, account, commodity, acquired,
label, quantity and per-unit `cost`), and CSV adds it as a row with empty proceeds,
basis and gain and its location in `unpriced_at`.

A transaction can also take the commodity back in and book a gain or a loss on
it. So the report compares the cost the lots left at with the cost they come
back at, and names the reduction, in the same three places, when income or an
expense takes the difference. A price is not the way on for each of them, so
text says what to do:

| What the transaction did | The way on |
| --- | --- |
| Sold a lot and bought it back at another cost, in the same account or another one | Add `@ PRICE`, the price it was sold at, to the posting that gives it up |
| Sold a part: a split with cash for a fraction, or a transfer that sells some units on the way | No price there, which would report every unit as sold. Record the split or the transfer whole, then sell the part `@ PRICE` in an entry of its own |
| Paid out more than the lot cost, so that it comes back at no cost | Add `@ PRICE`, the cash received per unit, to the posting that gives it up |

So a 3-for-2 split of 15 shares with 35.00 USD for the half share is:

```beancount
2025-06-02 * "3-for-2 split"
  Assets:Broker   -15 VTI {90.00 USD, 2024-01-02}
  Assets:Broker  22.5 VTI {60.00 USD, 2024-01-02}

2025-06-02 * "Cash for half a share"
  Assets:Broker  -0.5 VTI {60.00 USD, 2024-01-02} @ 70.00 USD
  Assets:Bank   35.00 USD
  Income:Gains
```

`add` and `import` refuse such a split typed as one entry with no date on the new
shares, and give the two entries to write.

Two entries that book a gain look the same as one that carries the basis along,
so the report does not name them: as many units back in the same lot at a lower
cost, with cash and income, which reads as a return of capital and a dividend;
and units bought back at exactly the cost they left at.

An entry that undoes a purchase is listed there too: it posts only to lots and
accounts of that purchase, with the signs turned round. It is no sale, and a
price would report one that never happened, but a sale at cost is written the same
way. So text says `1 lot reduction without a price books no gain and is not
counted: main.bean:25 (leave it as it is if it undoes a purchase; if it is a sale
at cost, add its cost as @ PRICE).` An entry that undoes a sale but has no price
leaves the sale counted. Its quantity is negative in the list, and text says `1
undone sale without a price is not taken back above: main.bean:25 (add @ PRICE,
the price it was sold at).`

`cash-flow` is a direct-method statement at cost: operating, investing and
financing rows explain the change in cash and cash equivalents over `--time`
intersected with `--from-date / --to-date` (both inclusive), and cash held
before that window is opening cash, never a flow. Only a transaction with a
posting to a cash account is cash activity, as on the dashboard: a purchase
charged wholly to a card, or hours taken from an accrued vacation balance,
moves no cash and adds no row; paying the card from a cash account is the cash
event, a financing outflow. A transaction that does touch cash still reports
all of its other legs. `--account` narrows the rows and the cash accounts
together, so it has to keep each cash transaction in the window whole: a filter that keeps a cash leg but drops the income that paid it,
or one side of a transfer between cash accounts, is refused (exit **2**, even
with `--allow-errors`) naming the transactions and the accounts the filter
would also need. Drop `--account`, or widen it to a balanced filter.
Opening, closing and per-account cash balances use native Beancount arithmetic,
including when a payment amount was inferred. Opening and closing cash list the
same currencies: one the period spends down to nothing closes at `0.00`.
Activity rows are reconciled at higher precision; `rounding_residual` discloses the rounding each
transaction's tolerance accepted and any difference from native cash
accumulation, so the rows explain the actual cash movement. JSON preserves these decimal amounts exactly.
A price on a leg that is not cash weighs that leg, and the report reads it at
that weight, the cash it moved: a hotel bill stated as
`Expenses:Travel 20.00 EUR @ 1.10 USD` and paid from checking is an
operating outflow of 22.00 USD, and a EUR invoice paid into a USD account is
an inflow of the dollars received. A price on a cash leg is a currency
exchange of cash (`Assets:Bank:Euro 100 EUR @ 1.10 USD` against checking):
the cash account changes in units no weight states, so the rows cannot
explain it, and such a period is refused the same way, naming the
transactions; choose a window without them or read the balance sheet.
Cash accounts are the Assets accounts named like cash (`Cash`, `Checking`,
`Savings`, `Bank`) and their children, plus any account whose `open` declares
`cash-flow-role: "cash"` — under any root, so an overdraft declared cash counts
its negative balance in opening and closing cash. A declared operating,
investing or financing role takes an account out of cash and into that section.
Every other account goes by its root: income and expenses are operating, assets
investing, liabilities and equity financing. So an invoice collected through
`Assets:AccountsReceivable` reads as investing and a bill paid through
`Liabilities:AccountsPayable` as financing, until their `open` declares
`cash-flow-role: "operating"`. The text report names the investing and
financing rows placed by their root below `Cash accounts`; in JSON each row's
`role_source` is `declared` or `heuristic`.
A bank named after its institution (`Assets:Revolut`, `Assets:Wise`) is not
cash until its `open` declares the role. When no account counts as cash, no
transaction is cash activity: the text and CSV reports say so on stderr, with
the rule and the fix (add `cash-flow-role: "cash"` under the account's `open`
by hand; `bea add open --meta 'cash-flow-role:cash'` declares it only for an
account not yet open), instead of reporting a quiet
period. Under `--account`, the note names the filter, because the ledger may
still have cash accounts that the filter leaves out. JSON carries
`cash_accounts: []`.

```bash
bea report income-statement --time 2026 --interval quarterly
bea report balance-sheet --conversion EUR
bea report holdings --group-by commodity --time 2026
bea report register Assets:Checking --time 2026-01
bea report capital-gains --from-date 2026-01-01 --to-date 2026-12-31
```

### Budgets

`bea report budget` compares budget with actual per account and period. Budgets
are Fava's `custom "budget"` directives, which the dashboard's Budget page reads
too:

```beancount
2026-01-01 custom "budget" Expenses:Food "monthly" 300.00 USD
```

`bea add custom` writes that line:

```bash
bea add custom --date 2026-01-01 -t budget \
  -v account:Expenses:Food -v text:monthly -v 'amount:300.00 USD'
```

A budget on a whole root, such as all spending, names it in quotes, since an
account in Beancount has at least two parts: `-v text:Expenses` writes
`custom "budget" "Expenses" "monthly" 3200.00 USD`, the line the app writes for
it. The name is the ledger's own (`"Gastos"` under `option "name_expenses"
"Gastos"`). `bea` 0.5.0 and older ignore such a line, and the report says so.

It refuses (exit **2**, nothing written), in the words the report would use for
the line, a budget the report would ignore: a first value that is not an
account, an interval other than daily, weekly, monthly, quarterly or yearly
(or, as in Fava, `fiscal_year` and `fiscal_quarter` on a ledger whose
`fiscal-year-end` is not 12-31; see fiscal periods below), or a third value
that is not an `amount:NUMBER CURRENCY`. It also refuses a budget
on an account the ledger does not open, directly or as the parent of an opened
account (`Expenses:Home` while only `Expenses:Home:Rent` is open is accepted),
naming the nearest opened accounts, because no spending would ever match it.
For the same reason it refuses a budget in a currency no account at or under
the budgeted one may hold: when every such account's `open` names its
currencies and none is the budget's (`300.00 USDD`, or USD on an account opened
for EUR only), the report, which never converts, could only ever read 0 actual
against it. The refusal names each limiting `open`, where it is, and the
currencies it allows. A subtree with any account opened without a currency list
takes a budget in any currency. An account closed on or before the budget's
date, and not opened again later, counts as not open for both checks, since
Beancount refuses every posting to it after its `close`: a budget dated then on `Expenses:Dining`, closed
`2025-06-30`, is refused naming that `close` and where it is, and one on
`Expenses:Home` still needs an account under it open on that date.
`--allow-errors` records any of these anyway, with a warning, as hosted
`allowInvalid: true` does for an unopened account. A ledger without budgets
says so above the table, with a `bea add custom` command for an account it
opens and never closes (else one it has not closed by the command's date, when
it closes every one later), in its operating currency when
it has exactly one that account may hold (`budget_example` in `--json`, null
once any budget exists). A ledger that opens no expense account yet (a
`blank@1` preset, an empty file, only income so far), or has closed every one
by then, gets a `bea add open` command for `Expenses:Food` (under a renamed
`name_expenses` root, that root's `Food`; another name when that account was
opened before, since an account opens once) before the budget, so the two run
in order as printed; `budget_example.open` then carries that open, and is null
otherwise. Neither command invents a currency: with no operating currency,
the first currency the ledger names is used, and a ledger that names none gets a
`CURRENCY` placeholder the report tells you to replace (`currency` null in
`--json`).

An income target is stored negative, as the Budget page and the app store it:
they read a budget's sign as its direction, negative for an amount to earn and
positive for a spending cap. So `bea add custom` stores a budget on an account
under the income root (`name_income`) negative and any other budget positive,
whatever sign was typed, and says so in a warning when it changed the sign; a
zero stays unsigned. `amount:5000.00 USD` and `amount:-5000.00 USD` on
`Income:Salary` both write the same line, and a repeat of it in either spelling
is reported as already recorded:

```beancount
2026-01-01 custom "budget" Income:Salary "monthly" -5000.00 USD
```

The report reads a budget under the income root as an amount to earn whichever
sign it is written with, so a positive line written by hand or by an older
`bea` still reads as a target: a month that earned 4,000.00 against either line
shows `5,000.00 USD  4,000.00 USD  -1,000.00 USD`. Expense budgets read as
written.

- A budget applies from its date until a later line for the same account and
  currency replaces it, or until it ends at a `close`: once its account and
  every account opened under it are closed, it counts through the last of
  those close days and not after, since Beancount refuses every posting to a
  closed account. The period holding that day gets its share up to it, and a
  later period has no row for the budget, as the income statement leaves the
  closed account out; nothing else needs writing to end it. It is spread by
  day, so a period shorter than its
  interval (the ledger's first or last month, or `--time` starting or ending
  mid-month) gets its share; a `"fiscal_year"` or `"fiscal_quarter"` line is
  spread over the ledger's fiscal periods, so under `"06-30"` a 21,600.00
  fiscal-year budget dated 2026-01-01 reads 10,711.23 for FY2026 (181 of its
  365 days) and 21,600.00 for FY2027; exact day shares are accumulated before one final half-up rounding,
  using at least the fractional digits of its declared budget. A whole month
  reads as declared even when actuals use whole units. Explicit display
  precision still controls human tables;
  JSON and CSV keep the calculated value.
- A budgeted account's actual is its whole subtree (`Expenses:Food` includes
  `Expenses:Food:Dining`), in the currencies it posted, never converted. Income
  reads as earned, so both sides are positive. JSON labels this with
  `actual_signs: "positive_as_spent_or_earned"` and carries no `balance_signs`,
  since no row is an account balance.
- `variance` is actual minus budget: a positive expense variance is
  overspending, a positive income variance is earning ahead of plan.
- A currency with no budget keeps `budget` and `variance` null (`no budget` in
  the table): absent is never zero. A declared `0.00` budget is a budget. Income
  and expense accounts that no budget covers are listed `unbudgeted`.
- When `--account` selects an account but leaves out the ancestor whose budget
  covers it (`-a Expenses:Food:Dining` under a budget on `Expenses:Food`), the
  account's actual is still reported, with `budget` and `variance` null and
  status `covered`. `covered_by` names the nearest budgeted ancestor, and the
  table's BUDGET cell reads `in Expenses:Food`; widen the filter to see that
  budget's row. While the budgeted ancestor is in the filter, the child stays
  rolled into its row. `covered_by` is null on every other row.
- A budget line Fava cannot read (an unknown interval or an amount without the
  `NUMBER CURRENCY` shape) is reported on stderr and
  under `budget_errors` in `--json`, and its account falls to `unbudgeted`.
  Each diagnostic names its line the way a ledger error does, then the account
  and the refused value, quoted when it is a string so a typo or a trailing
  space shows:
  `budgets.bean:2: Budget for Expenses:Rent ignored: unknown interval "montly" (use daily, weekly, monthly, quarterly or yearly)`.
  The list names the intervals the ledger reads: under a `fiscal-year-end`
  other than 12-31 it adds `fiscal_year`, and `fiscal_quarter` when that year
  starts on the first of a month. A fiscal name the ledger has no periods for
  is not called unknown but refused for that reason, as `--interval` refuses
  it: under `"04-05"`, `"fiscal_quarter"` reads `budgets per fiscal quarter,
  but this ledger's fiscal year ends on 04-05 (…), so it does not start on the
  first of a month and has no fiscal quarters`, and on a ledger without the
  option `"fiscal_year"` names the missing `fiscal-year-end`. `bea add custom`
  refuses such a line in the same words.
  A first value that is not an account name (a number, a date, an amount, or a
  quoted word such as `"Food"`) is refused the same way, and the report still
  prints every valid budget:
  `budgets.bean:5: Budget ignored: first value 42 is not an account (custom "budget" ACCOUNT INTERVAL NUMBER CURRENCY)`.
  A quoted account name (`"Expenses:Food"`) budgets that account.
- It takes `--time`, `--interval`, `--account`, `--format csv`; there is no
  `--conversion`.

### Reports as CSV

Every `bea report` command takes `--format csv` for a spreadsheet, a script, or
`-o FILE` (a `.csv` name implies the format, and a workbook name such as
`.xlsx` or `.ods` is refused with exit 2; `--spreadsheet-safe` prefixes text
cells that start with `=`, `+`, `-`, `@`, tab or CR with `'`; both as for `bea query`).
The table holds the figures `--json` carries, with these rules:

- Amounts are exact decimal strings: no rounding, thousands separators or
  currency symbols in the cell. Currency is its own column.
- A balance in several currencies is one row per currency. A balance that
  cannot be valued (a missing price, with `--allow-errors`) keeps its row with
  an empty `amount`, never zero; an empty balance is one row with empty
  `currency` and `amount`. The advisory notes go to stderr.
- Tree reports write each account's own balance, so the rows of a section add up
  to its total. `overview`, `income-statement`, `balance-sheet`,
  `trial-balance` and `cash-flow` share the columns
  `section,item,date,currency,amount`; `holdings`, `register` and
  `capital-gains` have their own, one row per holding, posting (repeated per
  currency of its running balance, `line` identifies the posting) and lot
  (negative where it takes an undone sale back, then one per reduction without
  a price, located by `unpriced_at`).
- An empty period prints the header alone and exits 0. `--json` and
  `--format csv` cannot be combined.
- A redirect, a pipe and `-o FILE` receive the same bytes. Printed straight to
  a terminal, a cell's control characters (an escape sequence in a payee or a
  lot label) show as a visible `\xNN`, as for `bea query`.

```bash
bea report income-statement --time 2026 --format csv -o income-2026.csv
bea report register Assets:Checking --time 2026-01 --format csv --spreadsheet-safe
```

Each report states its period, as-of date, account filter, and valuation.
Invalid intervals, dates, reversed ranges, and malformed account filters exit
**2**, as does a `--from-date / --to-date` window that shares no day with the
`--time` period. `--account` takes a parent account (`Expenses:Food`) or a regular
expression (`'Expenses:(Food|Rent)'`). A value spelled as an account name,
or a bare root (`Income`, or the ledger's renamed root), matches that account
and its children only, counted from the start of the name. So `Expenses:Food`
does not pick up `Expenses:FoodTruck` or `Assets:Reimbursable:Expenses:Food`,
and `Income` leaves out `Expenses:Taxes:Income`. Anything else is a
case-insensitive regular expression search. It selects transactions involving
matching accounts, then reports only the postings to those accounts — totals,
trees, and the interval breakdown all describe the accounts you asked for, not
the counterparties they happened to face. As in `list`, an empty or
whitespace-only `--account`, `--time`, or `--conversion` — or a blank `bea
balance` argument — is refused (exit 2) naming the flag, or the position of
the empty `ACCOUNT` argument, rather than silently
falling back to the unfiltered default.

`--time` takes a period, one relative to today, or a range of two. On Tuesday
2026-12-29:

| Period | `--time` | Covers |
| --- | --- | --- |
| A year | `2025` | 2025-01-01 through 2025-12-31 |
| A quarter | `2025-Q3` | 2025-07-01 through 2025-09-30 |
| A month | `2025-01` | 2025-01-01 through 2025-01-31 |
| A week | `2025-W01` | 2024-12-30 through 2025-01-05 |
| This month | `month` | 2026-12-01 through 2026-12-31 |
| Last month | `month-1` | 2026-11-01 through 2026-11-30 |
| Last week | `week-1` | 2026-12-21 through 2026-12-27 |
| Last quarter | `quarter-1` | 2026-07-01 through 2026-09-30 |
| Last year | `year-1` | 2025-01-01 through 2025-12-31 |
| This year to date | `'year - day'` | 2026-01-01 through 2026-12-29 |
| The last 30 days, today included | `'day-29 - day'` | 2026-11-30 through 2026-12-29 |
| Several months | `'2025-01 - 2025-03'` | 2025-01-01 through 2025-03-31 |

`month`, `quarter` and `year` run to the end of the period, not to today, and
are calendar periods whatever the ledger's fiscal year. A week starts on Monday.
An offset (`month-1`, `year+1`) has at most three digits. A range includes both
its ends, so `'day-30 - day'` is 31 days, and needs quotes. A filter `--time`
cannot read exits **2**. For a period said another way (`last month`,
`Q3 2025`, `2025/01`) the error names the spelling to pass; for anything else,
such as `Q3` or `01/2025`, it lists the forms. `bea list` and `bea query` have
no `--time`: for November 2026 use `--from-date 2026-11-01 --to-date 2026-11-30`,
or in BQL `WHERE date >= 2026-11-01 AND date <= 2026-11-30`.

A fiscal period (`--time FY2026`, `FY2026-Q1`, `fiscal_year`, `fiscal_quarter`)
follows the ledger's `custom "fava-option" "fiscal-year-end" "MM-DD"`, and the
calendar year when none is declared. As in Fava, a month from 13 to 24 is a
year end in the following calendar year: `"15-31"` runs FY2026 from 2026-04-01
through 2027-03-31, where `"03-31"` ends it on 2026-03-31. If that option is
declared but is not a real month and day (`"06-31"`, `"6-30"`, `"00-31"`,
`"99-31"`), a fiscal period is refused (exit 1) naming the option, with or
without `--allow-errors`, rather than reporting another year under the fiscal
label. With several declarations the last one is in effect, as in Fava: an
invalid earlier line is passed over, and an invalid last one refuses fiscal
periods. So does a misspelled name such as `fiscal-year-ends` when no
`fiscal-year-end` is declared, naming its line. Fiscal quarters need a
fiscal year that starts on the first of a month: with a year end such as
`"04-05"`, `FY2027-Q2` and `fiscal_quarter` exit **2** naming the option and
its line, while `FY2027` still reports the whole year. Calendar periods are
unaffected. `fiscal-year-end` is the only Fava option bea reads: every other
`custom "fava-option"` value, and every `fava-extension`, is ignored, and
`bea check` does not validate them. `bea add custom` refuses to write a
`fiscal-year-end` these periods would refuse (see Custom directives).

A parent whose children cancel under the conversion — a long and a short lot at
the same cost, two funds whose cost bases offset, or a 10.00 USD expense and its
-10.00 USD refund — reports an explicit zero, in filtered views too,
(`0.00 USD` / `{"USD": "0"}`) rather than the `—` / `{}` of an account with no
balance. An inventory drops a position the moment it nets to zero, which would
otherwise render a real cancelling rollup as missing data beside the children
that produced it.

Account trees retain Beancount signs: income, liabilities, and equity are
normally negative. `net_profit` is `-(income + expenses)`, so a gain is positive
and a loss negative. The income statement includes actual period rows with
the same signed income and expenses as the account trees. Under a currency
conversion (the default) or `at_value`, each income and expense posting is
valued at the price on its own date, in the trees and the rows alike, so the
rows add up to the headline at every interval: a 100.00 EUR trip in January
at 1.00 USD and another in February at 2.00 USD read 300.00 USD by month,
week or year, not 400.00 at the February rate. Balances (assets,
liabilities, equity, net worth) are valued at the as-of date. Net profit remains
positive for a gain; JSON labels this with `net_profit_signs: "positive_for_gain"`.
Older versions returned positive revenue in the period rows; consumers should
now use `-(income + expenses)` consistently. Overview JSON income/expense series
are interval flows; asset/liability series are balances as of each date.

Balance sheets include signed `current_earnings`, a derived
`valuation_adjustment` and `rounding_residual`, and `equity_total` so
converted assets, liabilities, and total equity reconcile. A balance
sheet's `net_profit` (and `current_earnings`, its credit-signed twin) follows the income statement's
rule, so the two reports always give the same `net_profit`: under a currency
conversion it names that currency, `null` when part of it could not be valued
and `"0"` when there is no income or expense. These are report values and do not create ledger
directives. Prices after the report date do not affect its valuation.
Unconverted `units` reports, and `at_cost` or `at_value` reports whose net
worth or adjustment still spans more than one commodity (foreign cash has no
cost), do not claim an equity reconciliation or invent a valuation adjustment
across unlike commodities. `equity_reconciled` states
whether the derived reconciliation is available.

The two derived lines carry different things. Valuation/translation is what
valuing moves: a holding's unrealized gain and a currency's translation,
including that of the period's income and expenses, valued on their own
dates while balances take the as-of rate. With the two trips above, earnings
read 300.00 USD, the EUR left in the account 1,600.00 USD, and the
adjustment 100.00 USD.
Rounding is what Beancount's tolerance accepted when a transaction balanced
only within it: two `3.333 USD` legs against `-6.67 USD` leave 0.004 USD, and
`bea check` passes. It is each price-free transaction's remainder at cost, as
in the cash flow's `rounding_residual`, valued like the trees; a priced
exchange's remainder stays translation. The balance sheet prints
`Rounding residual (credit):` after the valuation line when it is not zero,
and JSON and CSV carry it beside `valuation_adjustment` whenever that line is
derived. On books whose transactions all balance exactly it is zero.

A trial balance (`report trial-balance`, and `bea balance` with no argument)
nets to zero at every valuation but `units`. Valued at market, a holding's
unrealized gain and a currency's translation leave the five trees unbalanced
(Income and Expenses are valued on their own dates, as on the income
statement), so the report derives the same residual the balance sheet does,
split the same way. Valuation is the `Valuation/translation adjustment:` line after
Equity in text (shown when it is not zero), `valuation_adjustment` in JSON,
and a `valuation_adjustment` row in CSV. Accepted rounding is the
`Rounding residual:` line after it (shown when it is not zero),
`rounding_residual` in JSON, and a `rounding_residual` row in CSV. At cost
the valuation line is the conversion a priced exchange such as
`90 EUR @ 1.10 USD` leaves (`-90 EUR 99 USD`), so unlike the balance sheet's
it may span commodities. As on the balance sheet, the conversion booking that
`--time` closes a period with folds into this line instead of showing as
`Equity:Conversions:Current`. The opening entries it starts the period with
fold in too: each account opens at its own balance, so foreign cash or shares
bought with `@` before the period leave their translation here, not in
`Equity:Opening-Balances`. A period therefore splits equity the same way
with and without `--time`, with one difference in what the earnings line
holds: under `--time`, income and expenses from before the period are
`Equity:Earnings:Previous`, an equity balance valued at the as-of date like
every balance, so their translation sits there rather than in the valuation
line; total equity is the same. One exception: when earlier earnings hold a
commodity no account held at the period start, such as foreign cash spent on
a trip, and the report has no price for it at the as-of date,
`Opening-Balances` keeps the offsetting amount, so the period needs no price
for that commodity. A spent commodity that has a price changes nothing.
Both lines are `null` under `units`, with `--account`
or `balance` terms (the residual belongs to the whole ledger), with loader
errors, and while a balance holds a commodity the report could not value.
On books that already net, both are zero. Under a currency conversion,
the operating-currency default included, JSON spells a zero line `{"USD": "0"}`, as
it spells the balance sheet's lines and the other headline totals.
Under `at_cost` and `at_value` it is `{}`. The hosted trial balance (REST,
GraphQL and MCP) drops a currency that nets to zero from every balance map,
so it reads `{}` under every conversion. The two spellings are deliberate
and mean the same zero: read a missing currency as zero instead of comparing
keys. The hosted trial balance returns both lines too, as
`valuation_adjustment` and `rounding_residual`.
Only `units` can leave a residual: lots at cost and foreign cash do not net in
their own units, so there the equity tree keeps the conversions row and no
line is derived.

Reports run with loader
errors also carry `ledger_valid: false` and `ledger_errors` in JSON.
Every report lists `unrooted_accounts`: posted accounts outside the root
ledger's five account roots. They arise when an include sets its own
`option "name_assets"` and its siblings, which Beancount applies only while
parsing that file. No report section can hold them, so stderr names them;
`query` still lists their balances. The trial balance and the balance sheet
total them on a line of their own, valued like the trees and in Beancount
signs: `Accounts outside the roots:` in text (after the rounding line on a
trial balance, after total equity on a balance sheet, shown when it is not
zero), `unrooted_balance` in JSON, and an `unrooted_balance` row in CSV when
there are any. Neither residual line holds that balance and total equity
leaves it out, so the sections, the derived lines and it net to zero. It is
`null` wherever the derived lines are.

Reports convert what has a price and keep the rest in units. Each interval
row is valued at its own date, so a later quote cannot value an earlier
interval: earlier rows stay in the source commodity while later rows convert.
Income and expenses are valued at each posting's own date, so one dated
before its commodity's first price stays in that commodity in its row and in
the headline alike, and `missing_price_dates` names the posting's date: add
a price on or before it.
A missing price never fails a terminal report — stderr carries one summary
line per commodity, for example `VACHR has no USD price at any date; shown in
units` or `EUR → USD has no price before 2026-08-31; earlier rows shown in
EUR`. A holding valued through its cost currency (a USD-cost stock in a EUR
ledger) gets the dated wording from the first date both legs are quoted.
A cost currency routes only rows holding a lot at that cost: one sold
before the row, or bought after it, leaves the undated wording.
When other currencies do price the commodity, the undated line names them and
the price that would value it: `KES has no USD price at any date; shown in
units (KES is priced in EUR only; add a direct KES price in USD)`. Lots that
wait only for their cost currency's rate get no such advice, since that one
rate values them all.
Under `--json`, with piped stdout, under `CI`, or with `--strict`, a
missing price exits **1** unless `--allow-errors` is passed; the error's
`details` carry the same per-commodity summary, and `error.result` keeps the
dated triples in `missing_price_dates` (`from`, `to`, `date`) alongside
`missing_prices` for automation (a null date means no quote at any date).
Partial JSON marks `valuation: "partial"`, lists `missing_prices`, retains
amounts in their source currencies, and sets combined net profit/net worth to
`null` in the requested currency when that total itself, at the report's
as-of date, still holds a commodity it could not value. A gap only in an
earlier row (a holding bought before its first quote) leaves the headline
valued; `valuation: "partial"` and `missing_price_dates` still describe the
rows. Net profit is the sum of its postings' values, so a flow that could not
be valued on its own date leaves it `null` in the headline as in its row. The same rule applies row by row: an income
statement period and a net-worth series point whose balance still holds a
commodity the report could not value read `null` too, so no interval series
contradicts the headline above it with per-unit amounts. Rows that did convert
keep their number. The balance sheet's derived equity adjustment and equity
total are as-of figures and follow the headline: they are withheld
(`equity_reconciled: false`) only when a balance at the report's as-of date
still holds a commodity it could not value, never for a gap only in an earlier
row, so the interval chosen does not decide whether the sheet reconciles. Text
shows the source amounts and says the total is unavailable.
`--conversion units` shows quantities; `at_cost` shows acquisition costs and
`at_value` uses market values with Fava's cost fallback when no price exists.
Holdings without a cost basis (cash, `@`-priced lots) keep amounts already in
an operating currency, are valued into the first operating currency that has a
price, and otherwise stay in their units. Other values must be valid uppercase Beancount currency symbols. Misspellings
such as `at-cost`, `usd`, and `US D` exit **2** before loading the ledger, in
terminals and automation alike. Valid symbols need not already appear in the
ledger: an unpriced target such as `GBP` follows the partial-valuation policy
above. The same rule holds for the ledger's own `option "operating_currency"`
wherever a command falls back to it — a report or `balance` without
`--conversion`, a bare `add` amount, a CSV import with no currency column: a
value such as `"usd"` exits **2** naming the option line and suggesting `USD`.

The conversion decides how an interval row spells itself, and a quiet row keeps
its place in the series either way. A currency conversion names that currency in
every row, so a month with no activity reads `0.00 USD` / `{"USD": "0"}` and a
month that could not be valued reads `Unavailable USD` / `{"USD": null}`. A
per-unit conversion (`units`, `at_cost`, `at_value`) names only the commodities
a row actually holds, so the same quiet month reads `—` / `{}` — absent amounts,
not an absent period. Compare rows by date, not by the presence of a currency
key.

Text amounts are rounded to the display precision the ledger uses for each
currency (half up, so `4.9050 USD` of converted dining reads `4.91 USD`);
an amount that rounds to zero prints unsigned (`-0.40 USD` at whole-dollar
precision reads `0 USD`). JSON keeps the full-precision decimal string
(`"4.9050"`, `"-0.40"`).

Text totals are footed from the printed figures, per currency, so a statement
adds up digit for digit even where rounding each figure on its own would miss
by a cent. `Net Profit` is `-(income + expenses)` as printed, in the headline
and every interval row; `Net Worth` is assets plus liabilities as printed; the
`Valuation/translation adjustment` and `Rounding residual` together net the
printed lines of the trial balance (and `bea balance`) and of the balance
sheet; `Total equity` is the sum of the printed equity lines; and the
balance sheet's earnings line is income plus expenses as the income statement
prints them. The cent that rounding each figure leaves goes on the valuation
line in a currency whose exact adjustment is not zero, and on the rounding line
where it is zero: on a USD ledger with no prices, `89.995 USD` and `10.005 USD`
print `90.00 USD` and `10.01 USD`, so the trial balance reads `Rounding
residual: -0.01 USD` with no valuation line, and the balance sheet's
valuation line reads `0.00 USD`. Cash flow's section totals sum their rows, `Net change in cash`
sums the section totals, and its `Rounding residual` is what takes the printed
opening cash and net change to the printed closing cash. Holdings' `Cost
basis` and `Market value` sum the printed figures in their columns, and
capital gains' `One year or less`, `More than one year` and `Holding unknown`
sum the printed GAIN of their rows. Account rows keep their own rounding, and
so does each holdings and capital-gains row. With `price VTI 95.45 USD` on 2.5 shares, the trial balance
prints assets `9,988.63 USD`, equity `-10,000.00 USD` and an adjustment of
`11.37 USD`, while `--json` keeps `"9988.625"` and `"11.375"`. JSON and CSV
carry the exact figures, which foot on their own.

## Managed price includes

One line values a holding at market in every command — no quote provider to
configure and no recurring download chore:

```beancount
include "https://beancount.io/prices/BTC-USD"
```

`check`, `list`, `query`, `report`, `import`, and write validation all see
the same resolved prices. Resolving the include parses a temporary copy beside
each ledger file, so these reads need the ledger's directories to be writable;
in a read-only one they exit **3** naming the include and the directory. A
`bea price export` snapshot has no such need. The URL is a registered price request, not a
general remote include: only allowlisted origins and exact
`/prices/<ALIAS>` paths resolve, redirects are refused, and the request
carries no ledger name or ledger content. Sign in with `bea cloud login` or
set `BEA_TOKEN` before fetching Beancount.io prices. The frontend relays the
credential to the helper, which removes it from its environment before any
plugin or importer runs; only the exact HTTPS
`beancount.io/prices/<ALIAS>` endpoint receives a bearer header. Additional
allowlisted origins and redirects never receive it. `BEA_TOKEN` is relayed
only while `BEA_API_URL` names the managed service (unset, or
`https://api.v3.beancount.io` however it is spelled): a token minted for a
self-hosted server stays with it, and the fetch carries a stored login the
managed service issued, or no bearer. Offline reads and ordinary
ledgers do not require login. Select supported pairs at
[Live Prices](https://beancount.io/live-prices).

A feed's quotes value holdings; they are not ledger activity. A feed backfills
years of quotes, but a report's period still starts at the ledger's own first
dated fact, so a ledger begun in 2026 does not report from the feed's first
quote or open its series with empty months. The period's end still reaches the
feed's newest quote, so a report values holdings at the latest market price
with no new entry. Only a ledger with no dated fact of its own takes its start
from the feed. A `bea price export` snapshot is an ordinary local file you
keep, and its prices bound the period like any `price` you write, so the
exported ledger's reports may start earlier.

A price you declare yourself wins: a ledger-authored price for the same date
and pair shadows the managed point, and the shadowed count is reported. Feed
entries are read-only — a write targeting one fails naming the managed
source, and `--into` naming the include's URL fails with exit 2 — and your
files are never rewritten to accommodate a feed.
`bea add price` writes your supplied quote even when it matches a managed
point, pinning that price in your ledger. A different supplied quote also
shadows the managed point without `--force`; the result names the managed
source. Duplicate detection and the `--force` conflict rule apply to prices
already authored in the ledger, including its local included files.

```bash
bea price status            # freshness, revision, latest price date, errors per source
bea price refresh           # re-resolve now; reports which sources changed
bea --offline balance       # resolve from the cache only; never fetch
bea --strict-prices check   # fail when a source is stale, unavailable or failing
```

Freshness is computed at read time from the date of the feed's newest price:
`recent` while it is at most seven days old (UTC dates), `stale` beyond it,
`unavailable` when no revision ever validated. One week holds every feed's
normal quiet spell, so a stock or FX source stays `recent` over weekends and
exchange holidays; `observed-at` plays no part. A newest price dated more than
one day ahead of today reads `stale`. Because a week-old price is still
`recent`, `--strict-prices` also fails while a source serves its cached
revision after a failed refresh, until the next refresh succeeds.
A URL include the origin policy refuses (managed price includes disabled, an
origin not in `MANAGED_PRICE_ORIGINS`) is no source and is never fetched;
`price status` lists it under `Refused URL includes` with its reason (JSON:
`refused`, one `{url, reason}` each) beside the load error that names its line.
A failed refresh never replaces the last good revision. `--offline` never writes
the price cache. A cache that cannot be written still loads its prices, with a
`price cache not writable` warning and source error. Explicit `price refresh`
exits 1 if any source fails (including when a cached revision can still serve).
Text errors describe every source; JSON errors carry all `sources` and `changed`
records under `error.result`. `--strict-prices` also rejects stale refresh results.
`--offline price refresh` exits 2 without fetching or changing refresh windows.
Ordinary `balance` and `report` text warns about stale or unavailable sources
and failed refreshes. JSON includes `price_sources` with the revision,
latest price date, freshness and error from the same load that calculated
the report. Freshness does not change the separate missing-price valuation
rules; use `--strict-prices` to reject stale sources.
Missing/rejected login points to `bea cloud login` or `BEA_TOKEN`; under a
`BEA_API_URL` that names another server, whose login and `BEA_TOKEN` are not
sent, it says to run `bea cloud login` with `BEA_API_URL`, `BEA_DASHBOARD_URL`
and `BEA_TOKEN` unset, or to keep the prices in a local file with
`bea price export`. 403 means
account access is denied, 404 means an unknown source, and 5xx means the service
is unavailable. A proxy setting that cannot be used (a URL missing a slash, or a
port that is not a number) is a network failure naming the variable, never its
value. A failed fetch waits a minute before the next load tries again,
except that a login failure is retried at once by a run with a different
credential: a new `BEA_TOKEN`, a `bea cloud login`, or a `bea cloud logout`.
A ledger may load at most 500 distinct managed sources: one past that
is not fetched and is reported as unavailable — the load error names its
include, file and line and the limit, and `price status` lists it. `status`
and `refresh` take no arguments; anything else after `bea price` still
forwards to `bean-price`, so name a quotes job file `status` by path
(`./status`) if you ever have one. With no source named and no `-e`, the
forward's source is the ledger every other command reads (`--file`,
`BEA_FILE`, or `./main.bean`), as bean-check's `FILENAME` is: `bea price -n`
lists the jobs its commodities' `price:` metadata declares, and
`bea price main.bean` or `-e USD:yahoo/VTI` still name their own sources.

`price export` snapshots a self-contained copy for stock tools: each feed
lands at `prices/<ALIAS>.beancount` as a `custom "bea-managed-source"`
marker directive plus the exact effective text the load parsed, and every
include is rewritten relative. `bea` reads past two things stock Beancount does
not, so the copies, never the sources, are written without them: a leading
UTF-8 byte-order mark is dropped, and an account name is spelled in Unicode
NFC, also where a root-name option, a `plugin` line or a `query` repeats it.
Payees, narrations, comments and the paths of includes and documents keep
their exact bytes, and encrypted files stay as they are. Each copy keeps its source's permission bits
whatever the umask — a `0600` ledger, include or receipt stays `0600`, a feed
file takes the root ledger's — and directories the export creates are `0700`.
An existing output directory must be readable and searchable as well as
writable; a refused permission exits 3 naming the directory.
When the ledger includes a file of its own
named `prices`, or copies a plugin package of that name, the feeds go in
`prices-managed/` instead; likewise an include from outside the ledger's
directory, copied to `_shared/`, goes to `_shared-files/` beside a plugin
package named `_shared`, so neither becomes a resource of a copied package. A feed never
replaces a file the ledger already keeps under that name: it lands at
`<ALIAS>-managed.beancount` instead, and names that differ only by letter case
count as the same name, since they are one file on a case-insensitive volume.
`document` attachments under the root's
directory are copied to the same relative place, under the name the
directive uses — a path through a symlinked file or folder becomes a plain
copy at that path; one outside that tree (including a symlink pointing out of
it), or named by an absolute path, refuses the export before anything is written.
So does a `document` whose file is missing, naming the directive's file and
line, with or without `--allow-errors`.
Each `option "documents"` folder under the root's directory is created at the
same relative place, empty when no document travels in it, since Beancount
fails a load whose documents folder is missing; one the copy would resolve
outside the export (`"../statements"`) refuses the export naming the option.
With `option "insert_pythonpath"` (in the root or any included file), a plugin
module or package that sits beside a ledger file setting it is copied to the
same relative place too, with any module or package under those directories
that the plugin imports, so the snapshot's `plugin` lines still resolve. A
package travels whole — its data files, such as a `settings.json` read through
`importlib.resources`, and its directories, empty ones included, as well as
its modules — leaving only bytecode caches behind; a package entry that cannot be copied as a plain file (a linked
directory, a named pipe, a file this user cannot read) refuses the export
naming it. A plugin installed elsewhere is not copied, while a module or
package file outside the ledger tree refuses the export naming it. An encrypted ledger member (`.gpg`, or an armored `.asc`) is copied as it is,
never decrypted to disk, so its include lines travel unchanged: the export
copies every file they reach, and refuses, naming the include, one whose copy
would not find the same files, such as a URL, an absolute path, or a file
outside the root's directory that would land in `_shared/`. An
unavailable source refuses the export unless `--allow-errors` carries its
marker alone, and a URL include the load refused (an origin that is not
allowlisted) refuses it unless `--allow-errors` writes it as a
`; refused URL include:` comment. The destination follows
[Output destinations](#output-destinations): a file already at any path the
export would write refuses it with exit 2, naming the collision and writing
nothing, and `--force` is the opt-in that overwrites — which is what
re-exporting into a previous snapshot needs. Under `--json` the answer's
`overwritten` list names every path `--force` replaced. A file or directory an
earlier copy left inside a copied plugin package that the source package no
longer holds — a retired resource the plugin would still read — refuses the
refresh naming it (exit 2, nothing written): remove it or export to a fresh
directory.

The default destination leaves `[`, `]`, `*` and `?` out of the root's name
(`ledger [2026].bean` exports to `ledger 2026-export/`): Beancount would read
them in the copy's folder as a glob pattern. A destination in a folder whose
name it reads that way, where none of the copy's relative includes could
match (`-o "snap [dec]"`), refuses the export with exit 2, naming the folder
and writing nothing.

```bash
bea price export                    # <ledger>-export/ beside the ledger
bea price export --output audit     # a chosen directory instead
bea price export --force            # refresh a snapshot this ledger already exported
```

A managed URL include resolves only in `bea` (and Beancount.io hosted
tools). Upstream Beancount, Fava, and `bean-query` read plain file includes,
so give them the exported local line instead:

```beancount
include "https://beancount.io/prices/BTC-USD"   # bea: fetched, cached, refreshed
include "prices/BTC-USD.beancount"              # stock tools: the exported snapshot
```

## Cloud: authentication

Hosted commands need a session. `bea cloud login` prints a one-time code and opens the dashboard's device page; enter the code there, check that the device shown is this machine, and approve. The link itself carries no secret, so a device page opened from anywhere else cannot authorize this CLI. The credential is stored as `credentials.json` in the configuration directory — `$BEA_CONFIG_DIR` when set, else `$XDG_CONFIG_HOME/bea`, else `~/.config/bea` (mode 0600, in a 0700 directory).

```bash norun
# Needs a browser and hosted credentials.
bea cloud login
bea cloud status
bea cloud logout
```

The code and the address are written to stderr, so `bea cloud login | tee log`
still shows them while it waits, and stdout carries only the result. When stderr
is redirected and stdout is a terminal, they are shown on stdout.

While it waits for the approval, `cloud login` rides out a dropped connection,
a rate limit (for as long as `Retry-After` asks, up to a minute) and a server
error by asking again. It exits **1** with the last error once those have gone
on for about a minute.

The private code `cloud login` polls and redeems with goes to the server only
in request bodies (`POST /api-gateway/v1/cli-sessions/poll` and `…/consume`),
never in a URL. A self-hosted server older than these routes cannot complete
the login: `cloud login` exits **3** saying the server is older than this bea,
and asks you to upgrade it.

Only the dashboard of the server that issued a code can approve it, so
`BEA_API_URL` and `BEA_DASHBOARD_URL` name one deployment: both left at the
managed service, or both set to your stack. When one names another server and
the other is left at the managed service, `cloud login` exits **2** before
creating a session, naming the variable to set.

The configuration directory is checked before a session is created, too, so a
folder you have to fix never costs an approval: when it is on a read-only file
system, sits in a folder that is not writable, or is a file, `cloud login`
exits **3** naming `credentials.json` and the reason, as every other write of a
user file does, and opens no browser. So does a writable folder where
`credentials.json` itself cannot be replaced: a directory or another
non-regular file in its place, or a file marked immutable or append-only
(`chflags`, on macOS and the BSDs); the message names that file, never the
folder. A save that still fails after the approval leaves no partial file,
keeps the previous login, and names what refused it. Every save stages under
a name of its own beside the file, so two bea commands saving at once both
succeed and leave one whole file.

`bea cloud status` reports the credential source (`file` or `environment`),
the server it is for (`server` under `--json`), its expiry, and the account it
belongs to. For CI, set `BEA_TOKEN` instead of logging in — it is never written
to disk, and `cloud status` reports `source: environment`.

A login from `cloud login` works on your ledgers, not on the account itself.
The server refuses it with **403** when a script uses it to add an SSH key,
delete the account, change billing or change the profile: do those in the
dashboard. An API key created with it can hold only `ledger.read` and
`ledger.write` and must expire within 91 days, as the one `cloud git setup`
creates does. No `bea` command is affected.

A stored login belongs to the server that issued it, and bea sends it to no
other. `credentials.json` records that server (`apiUrl`) at login. When
`BEA_API_URL` names a different one, hosted commands send
nothing and exit **3** naming both servers: run `bea cloud login` to log in to
the server `BEA_API_URL` names, or unset or correct `BEA_API_URL` to use the
stored login. `cloud git setup` does the same once it has asked that server,
without the login, whether it is self-hosted; the managed service is refused
before any login (see
[Cloud: Git sign-in on a self-hosted server](#cloud-git-sign-in-on-a-self-hosted-server)).
One server spelled two ways is still one server: the case of the scheme and
host, an explicit default port (`:443`) and a trailing `/` make no
difference. A login stored by bea 0.5.0 or
earlier records no server and counts as the managed service's
(`https://api.v3.beancount.io`); if you logged in to a self-hosted server with
one of those, run `bea cloud login` once more with `BEA_API_URL` set.
`cloud login` keeps one login at a time: when it replaces a login for another
server it says so, and that session is not revoked, so revoke it from that
server's dashboard if you no longer need it. Managed price includes are fetched
from `https://beancount.io` alone, so they carry the stored login only when the
managed service issued it. `BEA_TOKEN` belongs to the server the shell's
`BEA_API_URL` names, and every command sends it there; a price include carries
it only when that is the managed service, and otherwise carries a stored login
the managed service issued, or none.

Plugins, importers, ingest scripts and price sources do not receive
`BEA_TOKEN` or the price credential: bea leaves both out of the environment
they run in. A script that calls Beancount.io itself needs its own variable,
under another name. This prevents accidental leaks and is not a sandbox: such
code runs as you and can read the files you can, `credentials.json` included.
The engine install and `bea upgrade` leave both out for `uv`, `pipx` and `brew`
too; proxy, package index, cache and certificate variables still reach them.

`cloud logout` revokes the stored session and deletes the credential file
after an attempted revocation, including when that attempt fails. It first
revokes the Git token `cloud git setup` minted, if any (see the next section). An invalid
endpoint is refused before any revocation attempt, keeping the credential. Failed attempts
say the session may still be valid and can be revoked from the dashboard.
Connection failures (including connection timeouts and failed proxy tunnel setup)
and ordinary server errors exit **1**. Other timeouts, connections lost after sending,
unreadable successful replies, and gateway HTTP **504, 520, 522, or 524** exit
**4** because the revocation outcome is unknown. Server request IDs are kept
in both JSON and human errors. A **401** answer from the server that issued
the login means the session was already revoked, so it exits **0**. Under a
`BEA_API_URL` that names another server, `cloud logout` sends nothing, keeps
the stored login and exits **3**, naming the server the login is for and how to
point bea back at it: another server's 401 says nothing about the session.

A credential file that exists but cannot be used — unreadable, not JSON,
missing its `token` or `expireAt`, or with an `apiUrl` that is not an http(s)
address — is never read as "not logged in": cloud
commands exit **3** naming the file and the reason, and `cloud logout` deletes
it and exits **1**, since a token it cannot read cannot be revoked.

When `BEA_TOKEN` is set, `cloud login` exits **2** before starting the browser
flow, since the new session would never be used, and `cloud logout` changes
nothing: it neither revokes the token (another job may share it) nor unsets it
in the shell — unset the variable yourself, or revoke the token from the
dashboard. This no-op also applies to malformed nonempty values: logout does
not validate or send the token, or read the stored credential. Commands that
use a malformed `BEA_TOKEN` exit **3** and tell you to fix or unset that variable.
An empty `BEA_TOKEN=` is treated as unset and falls back to the stored file.
A credential the server rejects is reported against the source
actually in use: `BEA_TOKEN` takes precedence over the stored file
unconditionally, so that failure tells you to correct or unset the variable
rather than to log in, which would not change which credential is sent.

## Cloud: Git sign-in on a self-hosted server

On a self-hosted server, `bea cloud git setup` makes plain `git clone`,
`git pull` and `git push` over HTTPS sign in through `bea`, the way
`gh auth setup-git` does for GitHub: no prompt, and no token to copy into a
URL, a `.git/config` or shell history. Run it once per machine, after
`bea cloud login`.

```bash norun
# Needs a self-hosted server, a login and Git.
bea cloud login
bea cloud git setup
git clone https://git.example.com/alice/books.git
```

What it does, and the decisions behind it (w22/m12):

- **Git's password is a personal access token `bea` mints for itself**, not
  the login. The token is named `bea git on <hostname>`, holds `ledger.read`
  and `ledger.write` and nothing else, and expires after 90 days. It is listed
  in the dashboard under Settings → Personal access tokens, where it can be
  revoked like any other. `bea` keeps it in `git-credential.json` beside
  `credentials.json` (`0600`). When it lapses, the next Git command gets a
  fresh one for as long as the login is valid. Git commands run side by side
  (parallel fetches, `git submodule update --jobs`, an editor's background
  fetch) share it: one mints the replacement while the others wait, then hand
  Git that same token, so `bea cloud logout` revokes every token Git was given.
  A configuration directory, or a
  `git-credential.json` in it, that cannot hold the token is refused before a
  token is minted, exit **3** as for `cloud login`, so no token is left valid
  on the server with no copy here; a save that still fails after the mint
  revokes the new token again and says so.
- **The Git address is read from the server**, from the `http_url` of the
  first ledger the account can reach, because Git may be served from another
  address than the API (`BEA_API_URL`). An account with no ledger yet exits
  **2** and says to create one first. An address that is not plain `https://`
  (no credentials in it; plain `http://` only on this machine) is refused, as
  is a host that is not one name by one spelling: only letters, digits, `-`
  and dots (or a bracketed IPv6 address), with no `*` wildcard, `%` escape or
  trailing dot. A Git host that is not plainly the server's own is asked
  about before anything is minted or written: the API's host, a subdomain of
  it, or a host sharing a parent of at least two labels with it
  (`git.example.com` beside `api.example.com`) goes ahead, and an IP address
  must be the API's exactly. Anything else (`https://github.com` from a
  server at `api.example.com`) asks, and without a terminal exits **2**
  unless `--yes` agrees. On the shipped deployments `BEA_API_URL` is the
  dashboard's address and Git is served from the API's beside it: on bex the
  two are siblings under one parent, so setup does not ask, and on Docker it
  does not ask when `APP_DOMAIN` and `API_DOMAIN` share a parent. Any two
  hosts that end in the same two labels count as siblings, as there is no list
  of public suffixes: `a.co.uk` beside `b.co.uk` goes ahead without asking.
  The success line names the Git address it wrote, so check it there.
- **The token has to fit Git's protocol.** A minted token that is not
  printable ASCII without spaces is revoked again and `setup` exits **1**,
  writing nothing; a stored one like it is never handed to Git, and the next
  Git command mints a replacement.
- **Only that address is touched.** `setup` writes two values to the global
  Git config under `credential.<git address>.helper`: an empty one, which
  resets Git's helper list for that address so a Keychain or Git Credential
  Manager entry cannot answer first with something stale, and
  `!<path to bea> cloud git credential`. The path is the `bea` you ran, so Git
  finds it whatever its own `PATH` holds. No other host's configuration
  changes, and helper values of your own for that address, an empty reset
  included, stay where they are. Running `setup` again changes nothing and
  mints nothing; run from another `bea` path, it replaces only its own pair.
- **The managed service is refused.** There Git signs in with an SSH key
  (Settings → SSH keys) and `bea cloud ledger clone` clones over SSH; `setup`
  exits **1**, writes nothing, and says so. A server too old to say whether it
  is self-hosted is refused the same way. The refusal comes before any login:
  whether a server is self-hosted is public, so `setup` asks that first and
  sends no credential with it. Signed out, the managed service gets this
  refusal rather than "Not logged in"; a self-hosted server gets exit **3**
  and `bea cloud login`, the next step there.
- **`bea cloud logout` signs Git out too**: it revokes the token before the
  session and removes it from this machine. If the server cannot be reached
  the local copy still goes, and the error names the token to revoke in the
  dashboard. A later signed-out logout has nothing left to remove: it says
  `Already logged out.`, exits **0**, and notes that token on stderr, which
  the next `bea cloud login` then `bea cloud logout` revokes. The Git config
  entry stays; signed out, the helper answers nothing and Git prompts as
  usual. After the next `bea cloud login` Git signs in again without another
  `setup`.
- **`bea cloud git setup --undo`** removes exactly the two config values and
  revokes the token. Signed out, it still removes the local setup, exits
  **1**, and names the token it could not revoke. It first checks that it can
  remove `git-credential.json`: in another user's folder it cannot write, on
  a read-only volume, or with the file marked immutable, it exits **3**,
  changes neither the Git config nor the server, and says "Nothing was
  changed". A removal that still fails at the end says what was undone and
  which file to delete, exit **3** (**1** when the token could not be revoked
  either).

One server at a time: `setup` for a second server exits **2** until the first
is undone. `BEA_API_URL` must name the same server in the shell where Git
runs, as for every `bea cloud` command; pointed elsewhere, the helper answers
nothing. One server spelled two ways is still one server, for `BEA_API_URL`
and for the clone URL's host alike: the case of the scheme and host, an
explicit default port (`:443`) and a trailing `/` make no difference to the
helper, `logout` or `--undo`, while another host, port or path does. Under
`--json`, `setup` emits `git_url`, `helper`, `config_changed`
and the token's `id`, `name`, `expires_at` and `minted`, never the token.

`bea cloud git credential get|store|erase` is the helper Git runs; it is not
listed in `--help`. It speaks Git's credential protocol on stdin and stdout,
answers only for the registered address, exits **0** whatever happens, and
reports a problem (signed out, server unreachable) as one line on stderr so
Git falls back to its prompt. `erase`, which Git sends when the server refused
the password, forgets the stored token so the next `get` mints another.

Minting, `erase`, `setup`, `setup --undo` and `logout` change Git's sign-in one
at a time, under a lock on `git-credential.json.lock` beside the token, and
each reads the token again once it holds the lock. Another `bea` can hold it
for tens of seconds, so one that finds it held says so after about a second:
`Waiting up to 90 seconds for another bea to finish with Git's sign-in (it
holds PATH) ...` on stderr, which the helper prints as a `bea:` line Git
shows (JSON mode stays silent, so stderr remains one object). A `bea` that
waits more than 90 seconds for another to finish gives up, changes nothing,
and says so: the helper on one more stderr line, so Git prompts; `setup`,
`--undo` and `logout` with exit **4**. A Git command whose token is still
valid takes no lock.

On macOS and Linux the lock needs only read access to
`git-credential.json.lock`, so one left read-only, or a directory in its
place, still serves and is left as it is. In a configuration folder bea can
write, a lock file it cannot open or lock at all (another user's it cannot
read, a named pipe) is never gone around: the change is refused, exit **3**,
naming the lock file, with nothing minted or changed (the helper says so on
its one stderr line, and Git prompts); move the file out of the way and retry.
Before it takes the lock, bea creates the configuration folder and makes it
owner-only (`0700`), as every write does, so a folder bea owns but left
`0500`, or one not created yet (signed in through `BEA_TOKEN` alone), is
locked like any other. A folder that still cannot be written (a read-only
volume, another user's folder) goes on without the lock as before; what the
change writes there is checked as every write is.

## Cloud: hosted ledgers

```bash norun
# Needs hosted credentials; delete also shows global-before-command order.
# Create a hosted ledger — private unless --public is passed
bea cloud ledger create my-books
bea cloud ledger create my-books --public --description "Shared books"

# Create and clone in one step
bea cloud ledger create my-books --clone
bea cloud ledger create my-books --clone --dir ./accounting/my-books

# List, inspect, clone, delete
bea cloud ledger list                         # --page 1, --limit 50 (API maximum 100)
bea cloud ledger show alice/my-books
bea cloud ledger clone alice/my-books
bea cloud ledger delete alice/my-books          # asks for confirmation
bea --yes cloud ledger delete alice/old-books   # global switches precede the command
bea cloud ledger delete alice/old-books --dry-run   # preview; deletes nothing
```

`bea cloud ledger delete --dry-run` asks the server for the destroy summary
without destroying anything: it runs the same permission checks, needs no
confirmation (so `--no-input` without `--yes` is fine), and prints the
ledger's name, visibility, size and whether it is empty, followed by one
`warning:` line per irreversible effect. Under `--json` the envelope's `data`
holds `dry_run: true` and that summary under `preview`.

The size, there and in `bea cloud ledger show`, is the Git server's storage
for the ledger's repository, whole history included, in KiB:
`size: 4,313 KiB (Git storage, history included)`. `--json` gives the same
number with no unit, under `size`. It is not the size your plan's ledger size
limit counts, which is the uncompressed bytes of the files on `main` (the
`bytes` that REST `GET /api-gateway/v1/ledgers/OWNER/NAME/size` returns), so
the two can differ widely in either direction.

A server built before the delete preview existed ignores the flag and would
delete the ledger, so `--dry-run` first reads the server's own contract
(`/api-gateway/v1/openapi.json`). When that contract cannot be read or lists no
`dryRun` field for the delete, the command exits 1 naming the server and sends
nothing. An answer that is not a preview (no `dryRun: true` echo, or no
summary) exits 4: the outcome is unknown, so check with
`bea cloud ledger show OWNER/NAME` before retrying.

`clone` and `create --clone` pass git only an `ssh://`, `https://` or
`user@host:path` remote, and clone into `./<name>` only when the server's
ledger name is a valid ledger name. Any other clone URL or name is an
unexpected server response (exit 1) and git is not run; pass `--dir` to choose
the directory yourself.

`bea cloud ledger show` renders booleans as `yes`/`no` and indents nested
permissions beneath their field name. Use `--json` for the complete structured
result with native booleans and objects.

`bea cloud ledger list`'s `CREATED` column is the day the ledger was created
in your time zone (set `TZ` to read another one). `show` and `--json` keep the
server's UTC timestamp, such as `2026-11-03T06:50:05Z`.

For `bea --json cloud ledger list`, `truncated` means another row was found after
the returned page. A full page triggers one additional request for that next
row; a short or empty page needs no extra request. The envelope keeps the
requested `page` and `limit`, and a full final page reports `truncated: false`.
If the additional read fails, the command reports the error instead of guessing
whether more rows exist. Human table output makes the same read and shows only
the requested page; when another row follows, a note on stderr says where it is
(`Showing page 1 (5 ledgers); more on --page 2 --limit 5.`). An empty page
prints no table: stderr says `No ledgers on page 99.`, or on page 1
`No ledgers yet; create one with bea cloud ledger create NAME.`, and the
command still exits 0.

A ledger name uses lowercase letters, digits and underscores joined by single
hyphens, with at least one letter or digit, at most 100 characters — the
service's own rule for a new ledger. `create` checks it before touching
credentials, so a malformed name exits **2** naming the rule and a slugified
suggestion rather than exiting **3** with "Not logged in", which would say
nothing about the name.

Cloning uses `git clone` over SSH, so it needs Git and working SSH access. It uses the SSH command git would (`GIT_SSH_COMMAND`, `core.sshCommand`, then `GIT_SSH`); unattended (`--json`, `--no-input`, no terminal) it only adds `-o BatchMode=yes` to that command and closes git's stdin, so a host-key or password prompt fails instead of hanging. A clone target git would refuse (`./<name>` or `--dir` naming a file or a non-empty directory) is refused with exit **2** before the ledger is created. If a clone fails after the ledger was created, the command exits nonzero and prints the manual `git clone` command, target included — the ledger exists either way. A ledger whose `ssh_url` is null (only a self-hosted deployment that serves no Git over SSH answers that) is not cloned: the command exits **1**, writes nothing to disk, says the server serves no Git over SSH, and explains the other way in: run `bea cloud git setup` once and `git clone` the ledger's HTTPS address (on a machine without `bea`, give git a personal access token from the dashboard, Settings → Personal access tokens, as the password), or have the operator turn on Git over SSH, which a bex deployment cannot. The `git clone` command is printed only for a plain `https://` address with no credentials in it. Under `--json` it is a `validation` error envelope with the explanation in `error.details`; `create --clone` also carries the created ledger in `error.result`. `bea` does not try another host or protocol itself.

## Updating

`bea upgrade` hands the update to whichever package manager installed this copy
— Homebrew, uv, or pipx — and never rewrites its own installed files. After the
manager finishes on a uv or pipx install that changed version, it also
provisions the new version's managed Beancount engine so frontend and engine
stay paired; Homebrew builds the keg's engine itself, and a no-op upgrade
leaves the engine alone. A failed engine provision exits **1** after the
upgrade and keeps the current engine; a later local command retries it.

```bash norun
# Needs network for the latest-version check; versions vary by machine.
# Report the installed and latest versions and the command that would run
$ bea upgrade --check
bea 1.2.3 (installed by: homebrew)
Latest release: 1.3.0
Would run: brew upgrade bea

# Run it
$ bea upgrade
```

| Install channel | What `bea upgrade` runs | Uninstall |
|---|---|---|
| Homebrew (`brew install bex-co/tap/bea`) | `brew upgrade bea` | `brew uninstall bea` |
| uv tool (`uv tool install beancount-io`) | `uv tool upgrade beancount-io` | `uv tool uninstall beancount-io` |
| pipx | `pipx upgrade beancount-io` | `pipx uninstall beancount-io` |
| A checkout (editable install) | Nothing; prints `git pull` and `uv sync --all-groups`, exits 0 | — |
| Anything else | Nothing; exits **2** naming both install channels | — |

Uninstalling the executable leaves ledgers and user state in place. The
downloaded Beancount engine (tens of megabytes under
`$XDG_DATA_HOME/bea/engine/<version>`, or `$BEA_ENGINE_DIR` when set) stays
too; delete that directory to reclaim it. Any Python `uv` downloaded for the
install lives in `uv`'s own cache outside `bea`'s directories.

If the manager itself fails, the command exits **1** and says so; nothing about
the installation is changed. `--check` reports and runs nothing; when the
index cannot be reached it exits **1** naming the host and the reason, still
listing the installed version and the command `bea upgrade` would run, and
caches nothing.

### The update notice

In a terminal, `bea` asks its installation channel at most once a day whether a newer release
exists, and prints one line on stderr after the command's own output:

```
bea 1.3.0 is available (you have 1.2.3) — run 'bea upgrade' to update.
```

It never runs at all under `--json`, `--no-input`, `--offline`, `CI`, or
`BEA_NO_UPDATE_NOTIFIER=1`, without a terminal on stderr, or from a checkout or
unrecognized install — those are the installs whose `bea upgrade` runs nothing,
so they stay silent in `--version` too. `bea upgrade --check` still asks, since
that check is the explicit request. Every outcome — including a failure — is
cached for 24 hours in `~/.config/bea/update-check.json` (or
`update-check-homebrew.json` for Homebrew), so an offline machine waits at most
once a day and prints nothing. The check gets 3 seconds in all, however slowly
an index or proxy trickles its answer, and `bea upgrade --check` reports a
check that ran out of time as a failure. When that directory cannot be written (left
root-owned by `sudo bea`, a read-only home), the outcome goes to
`~/.cache/bea/` instead, and with neither writable the check is skipped rather
than repeated by every command. `bea --version` adds the same line from that
cache only, and makes no network call.
Homebrew checks the published tap formula; PyPI-only releases are never
advertised to a Homebrew installation before the tap can install them.

## JSON output

Global `--json` provides structured results for `check`, local-file `query`, `list <type>`, `balance`, `report`, `price status`, `engine status`, and hosted reads such as `cloud status`, `cloud ledger list`, and `cloud ledger show`. `init`, `import`, `format`, `add`, `price refresh`, `price export`, `engine enable`, `cloud ledger create`, `cloud ledger delete`, and `cloud git setup` also emit an envelope so a script can confirm what was written (create returns the new ledger's metadata with the same fields as `cloud ledger show`, delete the deleted ledger's id, or with `--dry-run` the destroy preview). Usage failures, including unknown commands and missing global option values, follow the same JSON error contract.

The envelope is always:

```json
{
  "bea": "0.1.0",
  "target": {"file": "/home/alice/books/main.bean"},
  "data": "…",
  "truncated": false
}
```

`target` identifies the operation's scope:

| Shape | Scope |
|---|---|
| `{"file": "<absolute path>"}` | A resolved ledger, including formatting one file |
| `{"file": "<absolute path>", "into": "<absolute path>"}` | A write into the ledger: `add` and `import` (preview and apply) name the file appended to — the root itself unless `--into` names an include — and `price export` the directory written |
| `{"files": ["<absolute path>", "…"]}` | Formatting multiple named files or a root's include closure; paths are sorted and deduplicated |
| `{"directory": "<absolute path>"}` | Formatting a directory |
| `{"stdin": "-"}` | Formatting stdin to an explicit output file |
| `{"server": "<api url>"}` | Hosted commands |
| `null` | `bea --json --version`, which reads no ledger and calls no server |

Bounded lists also carry `limit`, and paged hosted lists (`cloud ledger list`) also carry the `page` that was served. Amounts use decimal **strings** — never floats — and dates are ISO `YYYY-MM-DD`.

These run in the `books/` directory the [README quick start](../README.md#quick-start)
builds: a 1000 USD opening balance in `Assets:Checking` and its 12.50 USD coffee
in `Expenses:Dining`. Transaction listings are newest first, and `net_profit` is
positive for a gain (`data.net_profit_signs` says `positive_for_gain`), so a
period of spending only is negative:

```bash
$ bea --json check
{"bea": "0.1.0", "target": {"file": "/tmp/books/main.bean"}, "data": {"valid": true, "errors": []}, "truncated": false}

$ bea --json list transaction --limit 2 | jq '.data[0].postings[0].units'
{
  "number": "12.50",
  "currency": "USD"
}

$ bea --json query "SELECT account, sum(position) AS total GROUP BY account" | jq -c '.data.columns'
[{"name":"account","type":"str"},{"name":"total","type":"Inventory"}]

$ bea --json report income-statement | jq -c '.data.net_profit'
{"USD":"-12.50"}
```

```bash norun
# Needs hosted credentials.
$ bea --json cloud ledger list --limit 10 | jq '.data[0].full_name'
"alice/my-books"

$ bea --json cloud status | jq '{source: .data.source, tier: .data.tier}'
{"source": "file", "tier": "free"}
```

Report JSON carries the same tree the text renderer walks — `account`, `balance`, `balance_children`, `has_txns`, `children` — not a rendering of it.

Commands that cannot produce JSON keep their own shapes: `doctor`,
`example`, `treeify`, `ingest`, `query --source`, and `price` when it forwards to
`bean-price` reject JSON mode (`price status`, `refresh` and `export` answer
with the envelope), `cloud login` requires interaction,
successful `cloud logout` and `cloud ledger clone` emit no JSON success object
(use their exit status), `cloud git credential` speaks Git's protocol only, and help and completion output stay textual.
`upgrade` can stream package-manager output to stderr even in JSON mode. The
[directive models](https://github.com/bex-co/beancount-io/blob/main/cli/src/bea_engine/ledger/models.py)
define the exact object fields for directive listings and bulk input.

## Environment variables

There is no general-purpose CLI configuration file. Environment variables
select targets, endpoints, and state directories:

| Variable | Default | Description |
|---|---|---|
| `BEA_FILE` | — | Ledger entry file, when `--file` is not passed |
| `BEA_TOKEN` | — | Hosted credential for unattended jobs; never written to disk, and not passed to plugins, importers, ingest scripts, or the programs that install the engine or upgrade bea |
| `BEA_CONFIG_DIR` | `$XDG_CONFIG_HOME/bea`, else `~/.config/bea` | Per-user state: credentials and importer settings. The query shell's history and init file stay at Beanquery's `~/.config/beanquery/` |
| `XDG_DATA_HOME` | `~/.local/share` | Root for the managed PyPI engine under `…/bea/engine/<version>` |
| `XDG_CACHE_HOME` | `~/.cache` | Root for ledger write locks under `…/bea/locks`, managed price feeds under `…/bea/managed-prices` and Beancount's load cache under `…/bea/load-cache` |
| `BEA_LOCK_TIMEOUT` | `60` | Seconds a write waits for another `bea` write on the same file before exiting 4; `0` does not wait, and anything but a number zero or greater is a usage error (exit 2) |
| `BEA_API_URL` | `https://api.v3.beancount.io` | API base URL; empty means the default, and a value that is not an `http(s)://` URL with a host, or that carries a query, a fragment or a `user:password@`, is a usage error (exit 2) that names the variable and never prints the password: bea signs in only with its own login or `BEA_TOKEN`. A stored login is sent only to the server that issued it; under another server, cloud commands exit 3 without sending it |
| `BEA_DASHBOARD_URL` | `https://beancount.io` | Dashboard URL, used by the device login flow; validated like `BEA_API_URL`. Whenever either is set, it must name the same server's dashboard as `BEA_API_URL` (on a self-hosted stack, the same address): when one names another server and the other is left at the managed service, `cloud login` exits 2 before any request, naming the variable to set |
| `BEA_NO_UPDATE_NOTIFIER` | — | Truthy disables the update notice entirely |
| `CI` | — | Truthy implies `--no-input`, and disables the update notice |
| `MANAGED_PRICE_ORIGINS` | `https://beancount.io` | Comma-separated origin allowlist for managed price includes; empty disables them. Each entry compares as its origin (`https://Beancount.io:443/` is `https://beancount.io`); one that is not an http(s) URL is ignored, and when every entry is, the refusal names them instead of saying includes are disabled |
| `MANAGED_PRICE_OFFLINE` | — | Truthy resolves managed includes from the cache only, like `--offline` |
| `MANAGED_PRICE_STRICT` | — | Truthy fails loads on stale, unavailable or failing sources, like `--strict-prices` |

`BEA_API_URL` and `BEA_DASHBOARD_URL` also validate Unicode and punycode
hostnames. An invalid endpoint exits **2** before any request; `cloud logout`
keeps the stored credential when endpoint validation fails. A plain `http://`
endpoint on another machine is used as given, but a login, `BEA_TOKEN` and ledger
data cross it unencrypted, so bea prints one `Warning:` line
on stderr per run naming the variable (none under `--json`, and none for
`localhost`, `127.0.0.1` or `::1`).

Hosted commands also use HTTP(S) proxies from `HTTP_PROXY`,
`HTTPS_PROXY`, and `ALL_PROXY` (including lowercase and mixed-case spellings).
Unsupported schemes, malformed proxy URLs (including one with no host, such as
`http:/proxy` with a slash missing), and SOCKS proxies without the client's
optional SOCKS support are refused with usage exit **2** before any request. The refusal
names the variables, omits their URL values, and shows how to clear every
unusable setting for one invocation. Use a valid HTTP(S) proxy instead.
`NO_PROXY=*` bypasses these proxy settings. Managed price includes use
`HTTP_PROXY` and `HTTPS_PROXY` too; there an unusable setting is a failed
refresh that names the variable, never its value, and a cached revision keeps
serving.

A relative `XDG_CONFIG_HOME`, `XDG_DATA_HOME`, or `XDG_CACHE_HOME` is ignored,
as the XDG Base Directory spec requires, and the default applies.
`BEA_CONFIG_DIR` names bea's own state directory, so a relative value is a
usage error (exit 2) instead: it would keep separate credentials and importer
settings in every working directory. `BEA_ENGINE_DIR` is checked the same way:
a relative value, or one that names an existing file, exits 2 naming the
variable rather than installing an engine there. `bea --help` and `bea --version` still
answer.

Homebrew sets `BEA_ENGINE_DIR` to the keg-local engine so installs never look
for a separately provisioned copy. bea builds an engine there only in a
directory that is missing, empty, or one it built before (it marks each with a
`.bea-engine` file); a directory holding anything else is refused by name and
left untouched, never replaced. `bea engine status` shows that refusal, and
`--json` carries it as `refused`. Advanced overrides (`BEA_ENGINE_PYTHON`,
`BEA_UV`) exist for tests and recovery tooling; ordinary installs do not need
them. Both are checked before use: one that names a path which does not exist,
a directory or a file without the execute bit, a program that is not a Python
able to load the engine, or an environment missing the tool being run,
fails with a message naming the variable and telling you to correct or unset
it; a write refused this way exits 1, since nothing ran. `bea engine status` reports
which engine would serve.

Python's own `PYTHONOPTIMIZE` (or `python -OO`) does not change what bea
prints or sends. Level 2 drops docstrings, which bea's help and completion
are written in, so `bea` starts once more without
it; the engine never inherits the setting.

Truthy values are `1`, `true`, `yes`, and `on`, ignoring case and surrounding
whitespace. The configuration directory holds `credentials.json` (mode 0600 on
POSIX), remembered importer paths and column
mappings under `importers/`, and channel-specific update-check caches.
Ledger plugins and importer configurations run their own Python code and
control any I/O they perform. What they print — including from a child process
or a raw write to descriptor 1 — never reaches bea's machine output: plugin
output goes to stderr and importer output to `importer_output`. Under `--json`
a successful command prints the plugin output on stderr after the envelope; a
failed one keeps stderr to its single error object and drops it.
