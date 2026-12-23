from __future__ import annotations

import platform
import socket
import time
import webbrowser
from datetime import UTC, datetime
from typing import TYPE_CHECKING
from urllib.parse import urlsplit, urlunsplit

import httpx

from cli import context, output
from cli.api.client import call, unwrap
from cli.api.rest_client.api.ledger_v_1 import (
    consume_cli_auth_session,
    create_cli_auth_session,
    get_cli_auth_session,
)
from cli.api.rest_client.models.consume_cli_auth_session_body import ConsumeCliAuthSessionBody
from cli.api.rest_client.models.create_cli_auth_session_body import CreateCliAuthSessionBody
from cli.api.rest_client.models.create_cli_auth_session_body_client import CreateCliAuthSessionBodyClient
from cli.api.rest_client.models.get_cli_auth_session_body import GetCliAuthSessionBody
from cli.auth.credentials import grant_expiry, require_private_destination, save_credentials
from cli.config import credentials_path, package_version, settings
from cli.errors import AuthError, BeaError, UnreadableSuccess, request_id_from
from cli.utils import single_line

if TYPE_CHECKING:
    from cli.api.rest_client.client import AuthenticatedClient

FALLBACK_POLL_INTERVAL_SECONDS = 2
#: How long polls may fail in a row before the login gives up, and the longest
#: `Retry-After` it waits out: the server's rate-limit window is a minute.
POLL_OUTAGE_SECONDS = 60


def _client_info() -> CreateCliAuthSessionBodyClient:
    """Describe this device so the browser can show who is asking.

    Everything here is self-reported, and the consent screen says so. It exists
    so the person approving sees "bea on <their machine>" instead of an
    anonymous request they have no way to tell apart from someone else's.
    """
    return CreateCliAuthSessionBodyClient(
        name="bea",
        version=package_version(),
        device_label=socket.gethostname(),
        platform=f"{platform.system()} {platform.release()}".strip(),
    )


def _await_decision(client: AuthenticatedClient, device_code: str, poll_seconds: float) -> str:
    """Poll until the login is no longer pending, and return the status it ended with.

    A dropped connection, a 429 or a 5xx says nothing about the login, and the
    person may be approving it right now, so the poll is repeated, less often
    after each failure in a row (RFC 8628 section 3.5; w1/678). Any other
    error is an answer and ends the login, as does an unbroken outage.
    """
    wait = poll_seconds
    failures = 0
    failing_since = 0.0
    while True:
        time.sleep(wait)
        try:
            status = unwrap(
                call(
                    get_cli_auth_session.sync_detailed,
                    client=client,
                    body=GetCliAuthSessionBody(device_code=device_code),
                )
            ).status.value
        except (httpx.TransportError, BeaError) as error:
            retry_after = 0.0
            if isinstance(error, BeaError):
                if error.http_status in (404, 405):
                    raise _server_predates_body_routes(error) from error
                if error.http_status is None or not (error.http_status == 429 or error.http_status >= 500):
                    raise
                retry_after = error.retry_after or 0.0
            now = time.monotonic()
            if not failures:
                failing_since = now
            if now - failing_since >= POLL_OUTAGE_SECONDS or retry_after > POLL_OUTAGE_SECONDS:
                raise
            failures += 1
            wait = max(retry_after, poll_seconds * (1 + failures))
            continue
        if status != "PENDING":
            return status
        failures = 0
        wait = poll_seconds


def _server_predates_body_routes(error: BeaError) -> AuthError:
    """The poll route is missing: the server is older than this bea's login.

    A server that has the route answers any code it does not know as EXPIRED,
    so a 404 or 405 here means the route itself is absent. Retrying through the
    old path spelling would put the device code in a URL, so the login ends.
    """
    return AuthError(
        f"{settings().api_url} cannot complete this login (HTTP {error.http_status} from "
        "POST /api-gateway/v1/cli-sessions/poll): the server is older than this bea, which sends "
        "the login code only in a request body. Upgrade the server, then run 'bea cloud login' again.",
        request_id=error.request_id,
    )


def _show_instructions(user_code: str, verification_url: str) -> None:
    """Show the person the code, at once and where they can read it (w1/679).

    On stderr, like every question: a redirected stdout is block-buffered, so
    the code sat there unseen until the login had ended. When only stderr is
    redirected, the terminal is stdout.
    """
    only_stdout_is_seen = context.current().stdout_is_a_terminal and not context.current().stderr_is_a_terminal
    show = output.success if only_stdout_is_seen else output.note
    show(f"\n  Your one-time code: {single_line(user_code)}\n")
    show(f"Open {verification_url} and enter the code to authorize this device.")
    show("Waiting for authorization (press Ctrl+C to cancel)...")


def run_device_flow(client: AuthenticatedClient, dashboard_url: str) -> tuple[str, str]:
    """Authorize this CLI in the browser and store the credential it is granted.

    Two codes, and only one of them travels: the device code stays in this
    process and is what polls and redeems, while the user code is shown to
    the person to type into the browser. The verification URL therefore carries
    no secret — opening it, or having it opened for you, authorizes nothing.
    The device code goes to the API only in request bodies, never in a URL,
    where a proxy or an access log could keep it.
    """
    # Before a session exists: a folder or file that cannot hold the login is
    # refused now, not after the person approved this device in the browser
    # (w1/533, w1/534).
    require_private_destination(credentials_path())
    session = unwrap(
        call(
            create_cli_auth_session.sync_detailed,
            client=client,
            body=CreateCliAuthSessionBody(client=_client_info()),
        )
    )

    # Joined onto the dashboard's path: appended to its raw text, the page
    # landed inside a query or fragment (w1/488).
    dashboard = urlsplit(dashboard_url)
    page = f"{dashboard.path.rstrip('/')}/auth/login/device"
    verification_url = urlunsplit(dashboard._replace(path=page, query="", fragment=""))
    _show_instructions(session.user_code, verification_url)
    webbrowser.open(verification_url)

    poll_seconds = session.poll_interval_seconds or FALLBACK_POLL_INTERVAL_SECONDS
    status = _await_decision(client, session.device_code, poll_seconds)

    if status == "AUTHORIZED":
        consumed = call(
            consume_cli_auth_session.sync_detailed,
            client=client,
            body=ConsumeCliAuthSessionBody(device_code=session.device_code),
        )
        grant = unwrap(consumed)
        # Before the saved credential is replaced: a grant the next command
        # would refuse as unreadable or expired is not a login (w5/894).
        try:
            expiry = grant_expiry(grant.expire_at)
        except ValueError:
            raise UnreadableSuccess(
                f"Unexpected server response (HTTP {consumed.status_code}).",
                status=consumed.status_code,
                request_id=request_id_from(consumed.headers),
            ) from None
        if expiry <= datetime.now(tz=UTC):
            raise AuthError(
                "The server granted a session that has already expired, so you were not logged in "
                "and your saved login is unchanged. Check this computer's clock, then run "
                "'bea cloud login' again."
            )
        # The client above talks to this server, and the login is sent nowhere else (w1/487).
        save_credentials(grant.token, grant.expire_at, api_url=settings().api_url)
        return grant.token, grant.expire_at
    if status == "DENIED":
        raise AuthError("Authorization was denied.")
    raise AuthError("Session expired or already used. Run 'bea cloud login' again.")
