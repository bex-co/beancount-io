from __future__ import annotations

import contextlib
import errno
import json
import os
import re
import shlex
import stat
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path

from cli.config import credentials_path, settings
from cli.errors import AuthError, BeaError
from cli.servers import DEFAULT_API_URL, same_server, server_identity

ENVIRONMENT = "environment"
FILE = "file"

# A bearer token is printable ASCII without whitespace: HTTP header values
# reject control characters, and httpx encodes headers as ASCII. A pasted
# token with a trailing newline, a space, an accented letter or a zero-width
# space must fail here, as an auth error, rather than reach httpx/h11 and
# surface as a transport failure or a raw codec error.
_INVALID_TOKEN = re.compile(r"[^\x21-\x7e]")


def _validate_token(token: str, *, source: str) -> str:
    if _INVALID_TOKEN.search(token):
        label = "BEA_TOKEN" if source == ENVIRONMENT else "stored credential"
        remedy = "Fix or unset BEA_TOKEN." if source == ENVIRONMENT else "Run 'bea cloud login' to replace it."
        raise AuthError(f"Invalid {label} (contains whitespace, control or non-ASCII characters). {remedy}")
    if not token:
        raise AuthError("Not logged in. Run 'bea cloud login', or set BEA_TOKEN.")
    return token


def _parse_expire_at(expire_at: str) -> datetime:
    """Parse a stored expiry into aware UTC, or raise ValueError if unusable."""
    if not isinstance(expire_at, str):
        raise ValueError("expireAt must be a string")
    parsed = datetime.fromisoformat(expire_at)
    if parsed.tzinfo is None:
        raise ValueError("expireAt must include a timezone")
    return parsed.astimezone(UTC)


def grant_expiry(expire_at: object) -> datetime:
    """The aware-UTC expiry of a freshly granted session, or ValueError when it could not be read later.

    The same rules `Credentials.is_expired` applies to the stored file, so a
    grant is judged before it replaces the credential rather than refused by
    the next command (w5/894).
    """
    if not isinstance(expire_at, str):
        raise ValueError("expireAt must be a string")
    return _parse_expire_at(expire_at)


@dataclass
class Credentials:
    token: str
    expire_at: str | None
    source: str = FILE
    server: str | None = None
    """The server that issued a stored login, as `server_identity` spells it; None for `BEA_TOKEN`."""

    def is_expired(self) -> bool:
        # A token supplied by the environment carries no expiry we can read; the
        # server is the authority on it, so we do not pre-emptively reject it.
        if self.expire_at is None:
            return False
        try:
            return _parse_expire_at(self.expire_at) < datetime.now(tz=UTC)
        except (TypeError, ValueError):
            return True


def save_credentials(token: str, expire_at: str, *, api_url: str) -> None:
    """Store a login together with the server that issued it, which is the only one it is sent to (w1/487)."""
    token = _validate_token(token, source=FILE)
    server = server_identity(api_url) or api_url
    write_private(credentials_path(), json.dumps({"token": token, "expireAt": expire_at, "apiUrl": server}, indent=2))


def write_private(path: Path, payload: str) -> None:
    """Write a secret into the configuration directory, readable by its owner alone.

    Create the file as 0600 inside a 0700 directory from the start — a
    write-then-chmod sequence leaks the token under a permissive umask. A
    failure is refused in one sentence, exit 3 for the filesystem refusing,
    with the old file as it was and no staged copy left behind.
    """
    _private_directory(path)
    tmp_path = _staged_copy(path)
    try:
        tmp_path.unlink(missing_ok=True)
        fd = os.open(tmp_path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, stat.S_IRUSR | stat.S_IWUSR)
        try:
            with os.fdopen(fd, "w") as fh:
                fh.write(payload)
                fh.flush()
                os.fsync(fh.fileno())
            os.replace(tmp_path, path)
        finally:
            with contextlib.suppress(OSError):
                tmp_path.unlink(missing_ok=True)
    except OSError as exc:
        raise _unwritable(path, exc) from exc


def require_private_destination(path: Path) -> None:
    """Refuse now, as `write_private` would later, when `path` could not be written.

    Called before a write that cannot simply be repeated — a login the person
    already approved in the browser, a Git token the server already minted —
    so neither is spent on a file bea cannot save (w1/533). The folder is
    made private and checked, and so are the file and the name it is staged
    under, which a directory or an immutable file can block in a writable
    folder (w1/534).
    """
    _private_directory(path)
    if (problem := _in_the_way(path)) is not None:
        raise AuthError(f"Cannot write {path}: {problem}")


def require_removable(path: Path) -> None:
    """Refuse, with nothing changed, when `path` exists and could not be deleted (w1/534).

    For an undo that removes the file last, after steps a rerun cannot take
    back: it must not get that far and then fail on the file.
    """
    from cli.utils import on_read_only_file_system

    try:
        found = os.lstat(path)
    except FileNotFoundError:
        return
    except OSError as exc:
        raise AuthError(f"Cannot remove {path} ({exc.strerror}). Nothing was changed.") from exc
    directory = path.parent
    problem: str | None
    if on_read_only_file_system(directory):
        problem = "it is on a read-only file system. Nothing was changed; remount the volume read-write, then retry."
    elif not os.access(directory, os.W_OK | os.X_OK):
        problem = f"the directory {directory} is not writable. Nothing was changed."
    else:
        problem = _locked(path, found, "it", "Nothing was changed")
    if problem is not None:
        raise AuthError(f"Cannot remove {path}: {problem}")


def _private_directory(path: Path) -> None:
    """Make the directory `path` is written into private to its owner (0700), or refuse as every other write does."""
    directory = path.parent
    try:
        directory.mkdir(parents=True, exist_ok=True)
        directory.chmod(stat.S_IRWXU)
        if not os.access(directory, os.W_OK | os.X_OK):
            raise PermissionError(errno.EACCES, os.strerror(errno.EACCES), str(directory))
    except OSError as exc:
        raise _unwritable(path, exc) from exc


def _staged_copy(path: Path) -> Path:
    """The name `write_private` stages `path` under before renaming it into place."""
    return path.with_name(path.name + ".tmp")


#: BSD file flags under which a file can be neither replaced nor removed, with
#: what they mean and the name `chflags` clears each by. Only macOS and the
#: BSDs report them (`st_flags`).
_LOCKS = (
    (stat.UF_IMMUTABLE, "immutable", "uchg"),
    (stat.SF_IMMUTABLE, "immutable", "schg"),
    (stat.UF_APPEND, "append-only", "uappnd"),
    (stat.SF_APPEND, "append-only", "sappnd"),
)


def _locked(path: Path, found: os.stat_result, named: str, nothing: str) -> str | None:
    """Why `path`, as `lstat` `found` it, can be neither replaced nor removed; None when no flag forbids it."""
    flags = getattr(found, "st_flags", 0)
    for bit, kind, flag in _LOCKS:
        if flags & bit:
            return (
                f"{named} is marked {kind} (the {flag} flag). {nothing}; clear it with "
                f"'chflags no{flag} {shlex.quote(str(path))}', then retry."
            )
    return None


def _in_the_way(path: Path) -> str | None:
    """Why `path` could not be put in place by renaming a staged copy over it, or None.

    A writable folder is not enough: a directory or another non-regular file
    where the file goes, a flag that forbids replacing it, or a leftover
    staged copy that cannot be cleared refuses the write too (w1/534). A
    symbolic link is fine, since the rename replaces the link.
    """
    staged = _staged_copy(path)
    for entry, named in ((path, "it"), (staged, f"{staged}, where bea stages it,")):
        try:
            found = os.lstat(entry)
        except OSError:
            continue
        if stat.S_ISDIR(found.st_mode):
            return f"{named} is a directory. Nothing was written; move it out of the way, then retry."
        if entry == path and not (stat.S_ISREG(found.st_mode) or stat.S_ISLNK(found.st_mode)):
            return f"{named} is not a regular file. Nothing was written; move it out of the way, then retry."
        if (locked := _locked(entry, found, named, "Nothing was written")) is not None:
            return locked
    return None


def _unwritable(path: Path, exc: OSError) -> BeaError:
    """`exc`, met writing `path`, in the words every other write of a user file uses (w1/529, w1/532)."""
    from cli.utils import on_read_only_file_system, read_only_refusal

    directory = path.parent
    # The folder that refused: the configuration directory, or the nearest one above it that exists.
    blocker = next((folder for folder in (directory, *directory.parents) if os.path.lexists(folder)), directory)
    if exc.errno == errno.EROFS or on_read_only_file_system(blocker):
        return read_only_refusal(path)
    if not blocker.is_dir():
        return AuthError(
            f"Cannot write {path}: {blocker} is not a directory. Nothing was written; point BEA_CONFIG_DIR at "
            "a directory."
        )
    if isinstance(exc, PermissionError) and not os.access(blocker, os.W_OK | os.X_OK):
        return AuthError(f"Cannot write {path}: the directory {blocker} is not writable. Nothing was written.")
    # The folder is writable, so what refused is the file or its staged copy, never "the directory" (w1/534).
    if (problem := _in_the_way(path)) is not None:
        return AuthError(f"Cannot write {path}: {problem}")
    refused = AuthError if isinstance(exc, PermissionError) else BeaError
    return refused(f"Cannot write {path} ({exc.strerror or type(exc).__name__}). Nothing was written.")


#: Far beyond a token and its expiry, and small enough that a mistaken huge
#: file is refused instead of read into memory on every engine launch.
_MAX_STORED_BYTES = 64 * 1024


def read_private(path: Path) -> str | None:
    """The stored credential's text, or None when there is no file.

    Every local command reads this at engine launch, so it must never wait:
    `read_text()` blocked forever on a FIFO and grew without bound on a link to
    `/dev/zero` (w5/589). The open does not block, and only a regular file of
    sane size is read.
    """
    flags = os.O_RDONLY | getattr(os, "O_NONBLOCK", 0) | getattr(os, "O_CLOEXEC", 0)
    try:
        fd = os.open(path, flags)
    except FileNotFoundError:
        return None
    except NotADirectoryError as exc:
        raise AuthError(
            f"The bea configuration directory {path.parent} is not a directory, so it holds no credential. "
            "Point BEA_CONFIG_DIR at a directory."
        ) from exc
    except OSError as exc:
        if not _searchable(path.parent):
            # A symbolic-link loop or an unsearchable directory is the
            # directory's fault, not the credential's (w5/811).
            raise AuthError(
                f"The bea configuration directory {path.parent} cannot be used ({exc.strerror}), so no credential "
                "can be read from it. Point BEA_CONFIG_DIR at a directory you can open."
            ) from exc
        raise UnusableCredentials(path, f"it cannot be read ({type(exc).__name__})") from exc
    try:
        if not stat.S_ISREG(os.fstat(fd).st_mode):
            raise UnusableCredentials(path, "it is not a regular file")
        data = b""
        while len(data) <= _MAX_STORED_BYTES and (chunk := os.read(fd, _MAX_STORED_BYTES + 1 - len(data))):
            data += chunk
    except OSError as exc:
        raise UnusableCredentials(path, f"it cannot be read ({type(exc).__name__})") from exc
    finally:
        os.close(fd)
    if len(data) > _MAX_STORED_BYTES:
        raise UnusableCredentials(path, f"it is larger than {_MAX_STORED_BYTES // 1024} KiB")
    try:
        return data.decode()
    except UnicodeDecodeError as exc:
        raise UnusableCredentials(path, f"it cannot be read ({type(exc).__name__})") from exc


def _searchable(directory: Path) -> bool:
    try:
        return stat.S_ISDIR(os.stat(directory).st_mode) and os.access(directory, os.X_OK)
    except OSError:
        return False


def load_credentials(server: str | None = None, *, environment: bool = True) -> Credentials | None:
    """Return the active credential: `$BEA_TOKEN` if set, otherwise the stored one.

    An unattended job exports `BEA_TOKEN` and never touches the disk, so a CI
    runner needs no browser ceremony and leaves no credential behind. The
    shell supplies that token and `BEA_API_URL` together, so it goes wherever
    the shell points, and nowhere else: a caller sending to another server
    than `BEA_API_URL` names passes `environment=False` to skip it (w1/492).

    A stored login goes only to the server that issued it. `server` is the one
    it is about to be sent to, by default the server `BEA_API_URL` names; a
    login issued by another raises `ForeignCredentials` before any request is
    built. Every user of a credential asks here, so none can send a
    beancount.io login to a self-hosted server, or the reverse (w1/487).
    """
    token = os.environ.get("BEA_TOKEN") if environment else None
    # Empty BEA_TOKEN= is the same as unset: fall through to the stored file
    # (or "Not logged in"), rather than a whitespace-oriented auth error.
    if token:
        return Credentials(token=_validate_token(token, source=ENVIRONMENT), expire_at=None, source=ENVIRONMENT)
    path = credentials_path()
    text = read_private(path)
    if text is None:
        return None
    # A file that is present but unusable is not "logged out": that answer let
    # `bea cloud logout` report success over a token left on disk (w5/297).
    try:
        data = json.loads(text)
    except (ValueError, RecursionError) as exc:
        # Deep nesting exhausts the decoder's recursion, which is still just bad JSON (w5/589).
        raise UnusableCredentials(path, "it is not valid JSON") from exc
    if not isinstance(data, dict):
        raise UnusableCredentials(path, "it is not a JSON object")
    token = data.get("token")
    if not isinstance(token, str):
        raise UnusableCredentials(path, "its token is missing or not a string")
    if "expireAt" not in data:
        raise UnusableCredentials(path, "its expireAt is missing")
    expire_at = data["expireAt"]
    if not isinstance(expire_at, str):
        # Malformed stored state is treated as expired so require_credentials
        # prompts for a fresh login rather than comparing incompatible types.
        expire_at = "invalid"
    # A stored token bea could not have saved is an unusable file too, which
    # logout removes: "Not logged in" and "Invalid stored credential" left it
    # on disk, and logout exited 3 over it (w5/811).
    if not token:
        raise UnusableCredentials(path, "its token is empty")
    if _INVALID_TOKEN.search(token):
        raise UnusableCredentials(path, "its token contains whitespace, control or non-ASCII characters")
    # bea 0.5.0 and earlier recorded no server; they logged in to the default
    # one unless BEA_API_URL said otherwise, which is the common case.
    issued_by = data.get("apiUrl", DEFAULT_API_URL)
    issuer = server_identity(issued_by) if isinstance(issued_by, str) else None
    if issuer is None:
        raise UnusableCredentials(path, "its apiUrl is not an http(s) server address")
    credentials = Credentials(token=token, expire_at=expire_at, source=FILE, server=issuer)
    if server is None:
        # Only now: a credential file that is unusable is named as such whatever
        # BEA_API_URL holds, and `settings()` is what refuses a malformed one.
        server = settings().api_url
    if not same_server(issuer, server):
        raise ForeignCredentials(credentials, server)
    return credentials


class UnusableCredentials(AuthError):
    """A stored credential file that exists but cannot be used."""

    def __init__(self, path: Path, reason: str) -> None:
        self.path = path
        self.reason = reason
        super().__init__(
            f"The stored credential {path} is unusable: {reason}. "
            "Run 'bea cloud login' to replace it, or 'bea cloud logout' to remove it."
        )


class ForeignCredentials(AuthError):
    """A stored login issued by another server than the one it was about to be sent to (w1/487)."""

    def __init__(self, credentials: Credentials, server: str) -> None:
        from cli.utils import single_line

        self.credentials = credentials
        self.issuer = single_line(credentials.server or "")
        self.target = single_line(server_identity(server) or server)
        super().__init__(
            f"The stored login is for {self.issuer}, but {self.where()}, so bea did not send the login there. "
            f"Run 'bea cloud login' to log in to {self.target}, or {self.point_back()} to use the stored login."
        )

    def where(self) -> str:
        """The server bea is talking to, and why, as a clause."""
        if same_server(self.target, DEFAULT_API_URL):
            return f"this command talks to {self.target}, the default server"
        return f"BEA_API_URL names {self.target}"

    def point_back(self) -> str:
        """How to point bea back at the server the stored login is for."""
        if same_server(self.issuer, DEFAULT_API_URL):
            return "unset BEA_API_URL"
        return f"set BEA_API_URL={self.issuer}"


def clear_credentials() -> None:
    try:
        credentials_path().unlink()
    except FileNotFoundError:
        pass


def require_credentials() -> Credentials:
    creds = load_credentials()
    if creds is None:
        raise AuthError("Not logged in. Run 'bea cloud login', or set BEA_TOKEN.")
    if creds.is_expired():
        raise AuthError("Session expired. Run 'bea cloud login' to re-authenticate.")
    return creds
