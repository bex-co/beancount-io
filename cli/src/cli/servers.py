"""Which server an address names, however it is spelled.

A stored login and Git's sign-in each belong to the server that issued them,
and are sent nowhere else; `BEA_TOKEN` belongs to the server the shell's
`BEA_API_URL` names. Kept out of the cloud commands and `cli.settings`
so that `cli.auth.credentials` can make that comparison at every engine launch
without loading the API client or `pydantic_settings`.
"""

from __future__ import annotations

import os
from urllib.parse import urlsplit

#: The managed service's API: `BEA_API_URL`'s default, and the server a login
#: stored by bea 0.5.0 or earlier, which recorded none, belongs to.
DEFAULT_API_URL = "https://api.v3.beancount.io"
#: The managed service's dashboard: `BEA_DASHBOARD_URL`'s default, where a
#: login code `DEFAULT_API_URL` issued is approved.
DEFAULT_DASHBOARD_URL = "https://beancount.io"
#: The ports an address may leave out.
_DEFAULT_PORTS = {"http": 80, "https": 443}
#: Host names that reach this machine, where plain `http://` crosses no network.
LOOPBACK_HOSTS = frozenset({"localhost", "127.0.0.1", "::1"})


def server_identity(url: str) -> str | None:
    """`url` reduced to the server it names, or None when it names none.

    Git matches `credential.<url>.helper` regardless of the host's case and an
    explicit default port, then sends the host as the URL spells it; a copied
    `BEA_API_URL` may carry a trailing `/` or capitals that httpx absorbs.
    Compared raw, each of those got Git no password and let `cloud logout`
    leave the Git token alive without a word (w1/294). So the scheme and host
    are lowercased, the scheme's default port dropped and the path's trailing
    `/` stripped; another host, port or path stays another server. User info
    is dropped: it is a password, not a server, `settings()` refuses it, and
    only a login stored by an older bea still carries it (w1/495).
    """
    try:
        parts = urlsplit(url)
        hostname, port = parts.hostname, parts.port
    except ValueError:
        return None
    scheme = parts.scheme.lower()
    if scheme not in _DEFAULT_PORTS or not hostname:
        return None
    host = f"[{hostname}]" if ":" in hostname else hostname
    if port is not None and port != _DEFAULT_PORTS[scheme]:
        host += f":{port}"
    return f"{scheme}://{host}{parts.path.rstrip('/')}"


def same_server(url: str, other: str) -> bool:
    """Whether two addresses name one server, however each is spelled."""
    identity = server_identity(url)
    return identity is not None and identity == server_identity(other)


def shell_names_managed_api() -> bool:
    """Whether `BEA_API_URL` leaves bea on the managed service's API, which is where `BEA_TOKEN` goes.

    Read as `cli.config.settings()` reads it, but straight from the
    environment, since every engine launch asks: the name in any letter case
    counts, and an empty value means the default. A value `settings()` refuses
    names no server, so it is not the managed API either, and asking never
    fails a local command (w5/589, w1/492).
    """
    for name, value in os.environ.items():
        if name.lower() != "bea_api_url" or not value:
            continue
        try:
            parts = urlsplit(value)
        except ValueError:
            return False
        if parts.query or parts.fragment or "@" in parts.netloc or not same_server(value, DEFAULT_API_URL):
            return False
    return True
