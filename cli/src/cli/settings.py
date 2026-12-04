"""Server endpoints, read from the `BEA_*` environment.

Kept in its own module so that importing it — and with it `pydantic_settings`,
whose plugin loader pulls in logfire, OpenTelemetry, protobuf and requests — is
something only the commands that talk to a server ever do. Reach it through
`cli.config.settings()`, never with a module-level import.
"""

from __future__ import annotations

from urllib.parse import urlsplit

from httpx import URL, InvalidURL
from pydantic import ValidationInfo, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

from cli.servers import DEFAULT_API_URL, DEFAULT_DASHBOARD_URL


class Settings(BaseSettings):
    api_url: str = DEFAULT_API_URL
    dashboard_url: str = DEFAULT_DASHBOARD_URL

    # An empty `BEA_API_URL=` means "use the default", as an empty `BEA_FILE`
    # does, rather than an empty base URL that fails as a network outage.
    model_config = SettingsConfigDict(env_prefix="BEA_", extra="ignore", env_ignore_empty=True)

    @field_validator("api_url", "dashboard_url")
    @classmethod
    def _http_url(cls, value: str, info: ValidationInfo) -> str:
        """Refuse a value httpx would only reject later, as a misleading transport error.

        Raises `UsageError`, which pydantic propagates unwrapped (it collects
        only `ValueError`/`AssertionError`), so the caller sees exit 2 naming
        the variable instead of "Could not reach the server".
        """
        try:
            parts = urlsplit(value)
            _ = parts.port  # raises ValueError for a malformed or out-of-range port
            # Parsing alone can leave a bad punycode host unread until the
            # request is built. Validate the decoded host before logout can
            # remove a credential after a request-preparation failure (w5/700).
            parsed = URL(value)
            valid = parts.scheme in {"http", "https"} and bool(parts.hostname) and bool(parsed.host)
            # httpx sends a URL's user info as Basic auth, which replaced bea's
            # bearer on every request, and bea printed the password (w1/495).
            signed = "@" in parts.netloc
            # Both are bases bea appends paths to: httpx put the API's paths
            # after a query, and the device page landed inside a dashboard
            # URL's fragment, which the browser never requests (w1/488).
            bare = not (parts.query or parts.fragment)
        except (ValueError, InvalidURL):
            valid = signed = bare = False
        if valid and bare and not signed:
            return value
        from cli.errors import UsageError

        variable = f"BEA_{(info.field_name or '').upper()}"
        if not valid:
            raise UsageError(f"{variable} must be an http(s) URL with a host, got {_without_userinfo(value)!r}.")
        if signed:
            raise UsageError(
                f"{variable} must be an http(s) URL without a user name or password: bea signs in with its own "
                "login ('bea cloud login' or BEA_TOKEN), which a password in the address would replace. Remove the "
                "'user:password@' part."
            )
        raise UsageError(
            f"{variable} must be an http(s) URL without a query or fragment, got {_without_userinfo(value)!r}."
        )


def _without_userinfo(value: str) -> str:
    """`value` with everything between its scheme and its last `@` removed, so a refusal never quotes a password.

    Up to the last `@` anywhere, not the authority's: a malformed value may
    hold a password with a `/`, `?` or `#` in it, which ends the authority early.
    """
    if "@" not in value:
        return value
    scheme, separator, rest = value.partition("://")
    if not separator:
        scheme, rest = "", value
    return f"{scheme}{separator}{rest.rpartition('@')[2]}"
