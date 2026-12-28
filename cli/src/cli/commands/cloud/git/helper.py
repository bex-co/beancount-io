"""Git's sign-in on a self-hosted server: one personal access token `bea` mints for itself.

`bea cloud git setup` registers `bea cloud git credential` as Git's credential
helper for one server's Git address, and Git then asks `bea` for a password
whenever it talks to that address over HTTPS. What `bea` answers with is a
personal access token it minted for this machine (`ledger.read` and
`ledger.write`, 90 days), kept in `git-credential.json` beside the login. The
user sees it under Settings → Personal access tokens and can revoke it there;
`bea cloud logout` revokes it too.

The login itself is never handed to Git: it can do everything the account can,
and the Git proxy takes only tokens and passwords.
"""

from __future__ import annotations

import contextlib
import errno
import json
import os
import re
import shlex
import stat
import sys
from collections.abc import Callable, Iterator
from dataclasses import asdict, dataclass
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import TYPE_CHECKING

from cli.errors import BeaError, UsageError
from cli.paths import find_program, program_to_start
from cli.servers import same_server, server_identity

if TYPE_CHECKING:
    from cli.api.rest_client.client import AuthenticatedClient

#: How long a minted token lasts. `credential get` mints the next one when it
#: lapses, for as long as the login is valid.
TOKEN_LIFETIME = timedelta(days=90)
#: A token this close to its expiry is replaced now, not partway through a push.
_EXPIRY_MARGIN = timedelta(minutes=5)
#: The arguments Git appends its `get`, `store` or `erase` to.
_HELPER_ARGUMENTS = "cloud git credential"
#: A helper value `setup` wrote, whatever path to `bea` it recorded.
_OURS = re.compile(rf" {re.escape(_HELPER_ARGUMENTS)}$")
#: Where a token `bea` could not revoke is revoked by hand.
REVOKE_REMEDY = "Revoke it in the dashboard under Settings → Personal access tokens."
#: How long a change to Git's sign-in waits for another `bea` to finish one:
#: past the two 30-second requests a mint or a logout holds it across, short
#: of hanging Git for good behind a helper that is stuck (w1/535).
LOCK_WAIT = 90.0
#: How long a change waits on that lock before it says so, as bea's other
#: bounded locks do: a holder's requests can take tens of seconds (w1/537).
LOCK_NOTICE = 1.0
#: A token Git can be given: printable ASCII with no spaces, as every minted one
#: is (`bcio_<base58>`). It goes into Git's line protocol, where a newline would
#: start another line of the answer.
_TOKEN_FORM = re.compile(r"[!-~]+")
#: A host name Git's helper may be registered for: letters, digits and `-` in
#: dot-separated labels. Git reads `*` in a config URL as a wildcard and decodes
#: `%` escapes, and a trailing dot names the same host under another spelling.
_HOST_NAME = re.compile(r"[a-z0-9-]+(?:\.[a-z0-9-]+)*", re.IGNORECASE)


def _is_git_token(token: object) -> bool:
    """Whether `token` can be handed to Git as a password line."""
    return isinstance(token, str) and _TOKEN_FORM.fullmatch(token) is not None


@dataclass
class GitSignIn:
    """What `setup` registered, and the token Git is given for it."""

    api_url: str
    """The server the token was minted on; the helper answers only while `bea` still talks to it."""
    git_url: str
    """The Git address the helper is registered for: scheme, host and port, no path."""
    key_id: str | None = None
    """The newest token `bea` minted. Kept after the token is forgotten, so it can still be revoked."""
    key_name: str | None = None
    token: str | None = None
    expires_at: str | None = None

    def live_token(self) -> str | None:
        """The stored token, unless there is none or it is about to lapse."""
        from cli.auth.credentials import grant_expiry

        if not self.token:
            return None
        try:
            expiry = grant_expiry(self.expires_at)
        except ValueError:
            return None
        return None if expiry - _EXPIRY_MARGIN <= datetime.now(tz=UTC) else self.token

    def is_current_server(self) -> bool:
        """Whether `bea` is talking to the server this was set up for.

        A shell pointed at another server (`BEA_API_URL`) holds another login,
        which can neither mint nor revoke this registration's token.
        """
        from cli.config import settings

        return same_server(settings().api_url, self.api_url)

    @property
    def token_label(self) -> str:
        """The token as the dashboard lists it, safe to print."""
        from cli.utils import single_line

        return f"'{single_line(self.key_name or self.key_id or '')}'"


def state_path() -> Path:
    from cli.config import config_dir

    return config_dir() / "git-credential.json"


def load_state() -> GitSignIn | None:
    """What `setup` stored, or None when it never ran here or the file is not one it wrote."""
    from cli.auth.credentials import read_private
    from cli.errors import AuthError

    try:
        text = read_private(state_path())
        data = json.loads(text) if text is not None else None
    except (AuthError, ValueError, RecursionError):
        return None
    if not isinstance(data, dict):
        return None
    fields = {name: data.get(name) for name in GitSignIn.__dataclass_fields__}
    if not all(value is None or isinstance(value, str) for value in fields.values()):
        return None
    if not fields["api_url"] or not fields["git_url"]:
        return None
    if fields["token"] is not None and not _is_git_token(fields["token"]):
        # Never handed to Git; the key it names stays, so it is still replaced and revoked.
        fields["token"] = None
    return GitSignIn(**fields)  # type: ignore[arg-type]


def lock_path() -> Path:
    """The file every change to `git-credential.json` locks. Never removed, so every waiter locks the same one."""
    path = state_path()
    return path.with_name(f"{path.name}.lock")


@contextlib.contextmanager
def state_lock(announce: Callable[[str], None] | None = None) -> Iterator[None]:
    """Hold Git's sign-in still: the read, mint and save of the token, and every other change to its record (w1/535).

    Git runs a helper per Git command, so parallel fetches after the token
    lapsed all read the lapsed record at once. Each minted its own token, Git
    was handed tokens bea never recorded, and `cloud logout` revoked only the
    one saved last. Whoever holds this reads the record again first, so a
    helper that waited hands Git the token the first one stored.

    The configuration folder is first created and made private (0700), as
    every write makes it: a folder bea owns but made `0500`, or one not
    created yet, looked unwritable here and went on without the lock, then
    the save made it writable and succeeded, so parallel helpers each minted
    (w1/538). On POSIX the lock needs only read access to its file, so a
    read-only one or a directory in its place still holds Git commands back.
    A lock file that cannot be created because the folder still cannot be
    written (a read-only volume, another user's folder) goes on without it,
    as before: what the change writes there meets the checks every write
    makes (w1/533). In a folder bea can write, a lock it still cannot take
    refuses the change instead, with nothing changed and the lock file named
    (`AuthError`): the record could be saved there, so going on let parallel
    helpers each mint a token again (w1/536). A wait past `LOCK_WAIT` ends in
    a `ConflictError`, with nothing changed.

    A wait that lasts `LOCK_NOTICE` says so once, through `announce`:
    `output.note` by default, which `--json` keeps silent (w1/537).
    """
    from cli import output
    from cli.auth.credentials import private_directory
    from cli.errors import AuthError, ConflictError
    from cli.utils import LockBusy, exclusive_lock

    lock = lock_path()
    say = announce or output.note
    # A folder no chmod makes writable is left to `_lock_trouble` and to the checks of the write itself.
    with contextlib.suppress(BeaError):
        private_directory(lock)

    def waiting() -> None:
        say(f"Waiting up to {LOCK_WAIT:g} seconds for another bea to finish with Git's sign-in (it holds {lock}) ...")

    with contextlib.ExitStack() as held:
        try:
            held.enter_context(exclusive_lock(lock, wait=LOCK_WAIT, notice=waiting, notice_after=LOCK_NOTICE))
        except LockBusy as exc:
            raise ConflictError(
                f"Timed out after {LOCK_WAIT:g} seconds waiting for another bea to finish with Git's sign-in "
                f"(it holds {lock}). Nothing was changed; retry once it has finished."
            ) from exc
        except OSError as exc:
            if (trouble := _lock_trouble(lock, exc)) is not None:
                raise AuthError(f"Cannot take the lock on Git's sign-in: {trouble}") from exc
        yield


def _lock_trouble(lock: Path, exc: OSError) -> str | None:
    """What kept `exc`'s lock on `lock` from being taken, or None when no chmod makes its folder writable."""
    from cli.utils import on_read_only_file_system

    folder = lock.parent
    if (
        exc.errno == errno.EROFS
        or not folder.is_dir()
        or on_read_only_file_system(folder)
        or not os.access(folder, os.W_OK | os.X_OK)
    ):
        return None
    reason = exc.strerror or type(exc).__name__
    try:
        found = os.stat(lock)
    except OSError:
        return f"{lock} cannot be created ({reason}). Nothing was changed."
    what = "cannot be opened" if isinstance(exc, PermissionError) else "cannot be locked"
    if (kind := _not_a_file(found.st_mode)) is not None:
        what = f"is {kind} and {what}"
    elif hasattr(os, "geteuid") and found.st_uid != os.geteuid():
        # A helper once run under `sudo` with the same HOME leaves one like this.
        what = f"belongs to another user and {what}"
    return f"{lock} {what} ({reason}). Nothing was changed; move it out of the way, then retry."


def _not_a_file(mode: int) -> str | None:
    """What sits at a path instead of a regular file, or None when it is one."""
    if stat.S_ISREG(mode):
        return None
    if stat.S_ISDIR(mode):
        return "a directory"
    if stat.S_ISFIFO(mode):
        return "a named pipe"
    return "not a regular file"


@contextlib.contextmanager
def lock_if_set_up() -> Iterator[None]:
    """`state_lock()` when Git is set up here; a machine it never was gets no lock file."""
    if not os.path.lexists(state_path()):
        yield
        return
    with state_lock():
        yield


def save_state(state: GitSignIn) -> None:
    from cli.auth.credentials import write_private

    write_private(state_path(), json.dumps(asdict(state), indent=2))


def clear_state() -> None:
    state_path().unlink(missing_ok=True)


def git_address(http_url: str) -> str:
    """The address Git's helper is registered for: a ledger's `httpUrl` without its path.

    The value comes from the server and goes into the user's Git config, so
    anything but a plain address is refused: no credentials in it, no option
    look-alike host, and HTTPS only, since the token is the request's password
    (a server on this machine may use plain HTTP). The host is one host by one
    spelling: a name of letters, digits, `-` and dots, or a bracketed IPv6
    address, with no `*` wildcard, `%` escape or trailing dot.
    """
    from cli.commands.cloud.ledger.manager import plain_https_address

    parts = plain_https_address(http_url, loopback_http=True)
    address = None
    if parts is not None and _plain_host(parts.netloc, parts.hostname or ""):
        address = server_identity(f"{parts.scheme}://{parts.netloc}")
    if address is None:
        from cli.utils import single_line

        raise BeaError(
            f"Unexpected server response: the ledger's Git address {single_line(http_url)!r} is not a plain "
            "https:// address; refusing to register a credential helper for it. Nothing was changed."
        )
    return address


def _plain_host(netloc: str, hostname: str) -> bool:
    """Whether `hostname` (from `netloc`) is a plain host name or a bracketed IPv6 address with no zone."""
    import ipaddress

    if not netloc.startswith("["):
        return _HOST_NAME.fullmatch(hostname) is not None
    try:
        ipaddress.IPv6Address(hostname)
    except ValueError:
        return False
    return "%" not in hostname


def related_hosts(git_url: str, api_url: str) -> bool:
    """Whether the Git address is plainly the API server's own, so setup may register it without asking.

    It is when its host is the API's, a subdomain of it, or shares a parent
    of at least two labels with it (`git.example.com` beside `api.example.com`,
    `example.com` above it). An IP address, in any spelling a resolver takes
    (`127.1`), has to be the API's exactly. With no Public Suffix List, two
    sites under one shared hosting suffix still pass. Ports do not count.
    """
    import ipaddress
    from urllib.parse import urlsplit

    git_host, api_host = urlsplit(git_url).hostname or "", urlsplit(api_url).hostname or ""
    if not git_host or not api_host:
        return False
    if git_host == api_host:
        return True

    def numeric(host: str) -> bool:
        try:
            ipaddress.ip_address(host)
        except ValueError:
            return host.rsplit(".", 1)[-1].isdigit()
        return True

    if numeric(git_host) or numeric(api_host):
        return False
    if git_host.endswith(f".{api_host}"):
        return True
    # The labels both end in, compared from the right.
    return len(os.path.commonprefix([git_host.split(".")[::-1], api_host.split(".")[::-1]])) >= 2


def helper_command() -> str:
    """The `credential.<url>.helper` value: this `bea`, by absolute path when it has one.

    Git runs a helper that starts with `!` through the shell, with its own
    `PATH`, which need not hold the directory a Homebrew or `uv tool` install
    put `bea` in. The path is the one `bea` was started by, not its resolved
    target: Homebrew's `bin/bea` survives an upgrade, the versioned directory
    behind it does not.
    """
    started = Path(sys.argv[0])
    if started.is_absolute() and started.stem == "bea" and started.is_file():
        program = str(started)
    else:
        program = find_program("bea") or "bea"
    return f"!{shlex.quote(program)} {_HELPER_ARGUMENTS}"


def _config_key(git_url: str) -> str:
    return f"credential.{git_url}.helper"


def _git_config(*arguments: str, accept: tuple[int, ...] = (0,)) -> str:
    """Run `git config --global`, raising for any exit status not in `accept`."""
    from cli.engine import launch

    try:
        # Stopping `bea` stops git too, rather than leave it holding the config's lock.
        result = launch.run_captured([program_to_start("git"), "config", "--global", *arguments], stdin_closed=True)
    except OSError as exc:
        raise BeaError(f"Could not run git to change its global configuration ({exc}).") from exc
    if result.returncode not in accept:
        from cli.utils import single_line

        raise BeaError(f"git could not change its global configuration: {single_line(result.stderr.strip())}")
    return result.stdout


def configured_helpers(git_url: str) -> list[str]:
    """Every helper the global Git config lists for this address, in order."""
    # Exit 1 is "no such key"; `--null` keeps an empty value apart from no value.
    listed = _git_config("--null", "--get-all", _config_key(git_url), accept=(0, 1))
    return listed.split("\0")[:-1]


def install_helper(git_url: str) -> bool:
    """Register `bea` as the helper for `git_url` alone. False when it already was.

    Two values are written. The empty one resets Git's helper list for this
    address, so a Keychain or Git Credential Manager entry configured for every
    host cannot answer first with something stale; the second is `bea`.
    """
    wanted = ["", helper_command()]
    configured = configured_helpers(git_url)
    if configured[-2:] == wanted:
        return False
    remove_helper(git_url, configured)
    for value in wanted:
        _git_config("--add", _config_key(git_url), value)
    return True


def _written_by_setup(configured: list[str], index: int) -> bool:
    """Whether `configured[index]` is half of a pair `install_helper` wrote: bea, or the empty value just before it."""
    value = configured[index]
    if _OURS.search(value):
        return True
    return value == "" and index + 1 < len(configured) and bool(_OURS.search(configured[index + 1]))


def remove_helper(git_url: str, configured: list[str] | None = None) -> bool:
    """Take out exactly what `install_helper` wrote for `git_url`. False when nothing was there.

    The user's own values stay, in order, including an empty reset of their
    own: removing every empty value would let a helper configured for every
    host answer for this address again (w1/310). `git config` can only unset
    by value, not by position, so when anything is ours the key is rewritten.
    """
    if configured is None:
        configured = configured_helpers(git_url)
    kept = [value for index, value in enumerate(configured) if not _written_by_setup(configured, index)]
    if len(kept) == len(configured):
        return False
    # Exit 5 is "no such key", which a concurrent edit can produce.
    _git_config("--unset-all", _config_key(git_url), accept=(0, 5))
    for value in kept:
        _git_config("--add", _config_key(git_url), value)
    return True


def require_self_hosted() -> None:
    """Refuse on the managed service, where Git signs in with an SSH key.

    Asked without a credential: the flags are public, so the refusal comes
    before any login, and a signed-out user is not sent to sign in only to be
    refused afterwards (w1/608).
    """
    from cli.api.client import call, make_client, unwrap
    from cli.api.rest_client.api.ledger_v_1 import get_api_gateway_v1_feature_flags as feature_flags
    from cli.config import settings
    from cli.errors import UnreadableSuccess
    from cli.utils import single_line

    server = single_line(settings().api_url)
    try:
        flags = unwrap(call(feature_flags.sync_detailed, client=make_client()))
    except UnreadableSuccess as exc:
        raise BeaError(
            f"{server} does not say whether it is self-hosted, so it cannot be set up as Git's sign-in. "
            "A self-hosted server needs updating to a release that reports it; the managed service uses SSH keys. "
            "Nothing was changed.",
            request_id=exc.request_id,
        ) from exc
    if not flags.self_host:
        raise BeaError(
            f"'bea cloud git setup' is for self-hosted servers, and {server} is the managed service, where Git "
            "signs in with an SSH key. Nothing was changed.",
            details=[
                "Add your public SSH key in the dashboard under Settings → SSH keys.",
                "Then clone with: bea cloud ledger clone <owner>/<name>",
            ],
        )


def first_ledger_address(client: AuthenticatedClient) -> str:
    """The server's Git address, read from the first ledger the account can reach.

    Every ledger on one server is cloned from the same address, and it can
    differ from the API's (`GIT_PUBLIC_URL`, a custom domain), so it is read
    from a ledger rather than guessed from `BEA_API_URL`.
    """
    from cli.api.client import call, unwrap
    from cli.api.rest_client.api.ledger_v_1 import accessible_ledgers

    ledgers = unwrap(call(accessible_ledgers.sync_detailed, client=client, limit=1))
    if not ledgers:
        raise UsageError(
            "This account has no ledger yet, and a ledger's address is how bea learns where this server serves "
            "Git. Create one with 'bea cloud ledger create <name>', then run 'bea cloud git setup' again. "
            "Nothing was changed."
        )
    return git_address(ledgers[0].http_url)


def _device_name() -> str:
    import socket

    try:
        name = socket.gethostname()
    except OSError:
        name = ""
    # Shown in the dashboard's token list: printable, and well inside the 200-character limit.
    name = re.sub(r"[^\x20-\x7e]", "", name).strip()[:100]
    return f"bea git on {name or 'this machine'}"


def mint_token(client: AuthenticatedClient, state: GitSignIn) -> None:
    """Mint this machine's Git token and store it, then retire the token it replaces.

    Callers hold `state_lock()` and read `state` under it, so one lapse mints one token.
    """
    from cli.api.client import call, unwrap
    from cli.api.rest_client.api.ledger_v_1 import post_api_gateway_v1_api_keys as mint_api_key
    from cli.api.rest_client.models.create_api_key import CreateApiKey
    from cli.api.rest_client.models.create_api_key_scopes_item import CreateApiKeyScopesItem
    from cli.auth.credentials import require_private_destination

    # Before the server mints it: a token bea could not store would stay valid,
    # with nothing on this machine to revoke it by (w1/533, w1/534).
    require_private_destination(state_path())
    expires_at = datetime.now(tz=UTC) + TOKEN_LIFETIME
    body = CreateApiKey(
        name=_device_name(),
        scopes=[CreateApiKeyScopesItem.LEDGER_READ, CreateApiKeyScopesItem.LEDGER_WRITE],
        expires_at=expires_at,
    )
    minted = unwrap(call(mint_api_key.sync_detailed, client=client, body=body))
    replaced = state.key_id
    state.key_id, state.key_name = minted.key.id, minted.key.name
    state.token, state.expires_at = minted.plaintext, expires_at.isoformat()
    try:
        if not _is_git_token(state.token):
            raise BeaError(
                "Unexpected server response: the Git token the server minted is not printable text without spaces, "
                "so it cannot be handed to Git. Nothing was changed."
            )
        save_state(state)
    except BeaError as exc:
        # A token Git cannot be given, or one the check above passed that the
        # save still failed: take it back, rather than leave it valid with no
        # record here (w1/534).
        unrevoked = try_revoke(client, state)
        outcome = (
            "The Git token the server had just minted is revoked again."
            if unrevoked is None
            else f"The Git token {state.token_label} the server had just minted could not be revoked ({unrevoked}). "
            f"{REVOKE_REMEDY}"
        )
        raise type(exc)(f"{exc} {outcome}") from exc
    if replaced:
        # A token Git reported as refused may only have been revoked or lapsed,
        # but if it is somehow still good, it must not outlive its replacement.
        try:
            revoke_token(client, replaced)
        except Exception:  # noqa: BLE001 - the new token is stored; the old one is best effort
            pass


def revoke_token(client: AuthenticatedClient, key_id: str) -> None:
    """Revoke a token `bea` minted. One that is already gone counts as revoked."""
    from cli.api.client import call, unwrap
    from cli.api.rest_client.api.ledger_v_1 import delete_api_gateway_v1_api_keys_id as revoke_api_key

    try:
        response = call(revoke_api_key.sync_detailed, key_id, client=client)
    except BeaError as exc:
        # A 404 whose body is not the v1 envelope surfaces from `call` itself.
        if exc.http_status == 404:
            return
        raise
    if response.status_code != 404:
        unwrap(response)


def try_revoke(client: AuthenticatedClient | None, state: GitSignIn) -> str | None:
    """Revoke the stored token for `logout` and `setup --undo`, which go on either way.

    Returns None when it is revoked, or there was none, and otherwise why it
    may still be alive. `client` is None when there is no session to revoke with.
    """
    from cli.errors import to_bea_error

    if not state.key_id:
        return None
    if client is None:
        return "there is no session for its server"
    try:
        revoke_token(client, state.key_id)
    except Exception as exc:  # noqa: BLE001 - the caller reports it and carries on
        return str(to_bea_error(exc)).rstrip(".")
    return None


def forget_token(state: GitSignIn, *, revoked: bool) -> None:
    """Drop the stored token, keeping the registration so the next login signs Git in again."""
    state.token = state.expires_at = None
    if revoked:
        state.key_id = state.key_name = None
    save_state(state)
