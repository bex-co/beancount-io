from http import HTTPStatus
from typing import Any
from urllib.parse import quote

import httpx

from ... import errors
from ...client import AuthenticatedClient, Client
from ...models.v1_error import V1Error
from ...types import UNSET, Response, Unset


def _get_kwargs(
    owner: str,
    name: str,
    *,
    account: str,
    time: str | Unset = UNSET,
    conversion: str | Unset = UNSET,
) -> dict[str, Any]:

    params: dict[str, Any] = {}

    params["account"] = account

    params["time"] = time

    params["conversion"] = conversion

    params = {k: v for k, v in params.items() if v is not UNSET and v is not None}

    _kwargs: dict[str, Any] = {
        "method": "get",
        "url": "/api-gateway/v1/ledgers/{owner}/{name}/register".format(
            owner=quote(str(owner), safe=""),
            name=quote(str(name), safe=""),
        ),
        "params": params,
    }

    return _kwargs


def _parse_response(*, client: AuthenticatedClient | Client, response: httpx.Response) -> Any | V1Error | None:
    if response.status_code == 200:
        response_200 = response.json()
        return response_200

    if response.status_code == 400:
        response_400 = V1Error.from_dict(response.json())

        return response_400

    if response.status_code == 401:
        response_401 = V1Error.from_dict(response.json())

        return response_401

    if response.status_code == 402:
        response_402 = V1Error.from_dict(response.json())

        return response_402

    if response.status_code == 403:
        response_403 = V1Error.from_dict(response.json())

        return response_403

    if response.status_code == 404:
        response_404 = V1Error.from_dict(response.json())

        return response_404

    if response.status_code == 409:
        response_409 = V1Error.from_dict(response.json())

        return response_409

    if response.status_code == 429:
        response_429 = V1Error.from_dict(response.json())

        return response_429

    if response.status_code == 500:
        response_500 = V1Error.from_dict(response.json())

        return response_500

    if response.status_code == 503:
        response_503 = V1Error.from_dict(response.json())

        return response_503

    if client.raise_on_unexpected_status:
        raise errors.UnexpectedStatus(response.status_code, response.content)
    else:
        return None


def _build_response(*, client: AuthenticatedClient | Client, response: httpx.Response) -> Response[Any | V1Error]:
    return Response(
        status_code=HTTPStatus(response.status_code),
        content=response.content,
        headers=response.headers,
        parsed=_parse_response(client=client, response=response),
    )


def sync_detailed(
    owner: str,
    name: str,
    *,
    client: AuthenticatedClient,
    account: str,
    time: str | Unset = UNSET,
    conversion: str | Unset = UNSET,
) -> Response[Any | V1Error]:
    """Get one account's register

     One account's dated entries with a running balance, oldest first — each entry with the subtree
    postings behind it. A posting held at cost names its lot by `cost` number, currency, date and
    `label` (`{100 USD, "grant-1"}`; null without one), which tells apart lots with the same cost and
    date, such as two grants vested on one day. `account` names a parent account or a regular expression
    resolving to one subtree; `conversion` takes a currency or `units` (default: the operating currency
    when the ledger declares exactly one, else each row's held currencies). A time window carries the
    opening balance forward. A row's `entry` is `transaction`, `balance` (an assertion, which moves
    nothing) or `closing`. A time window opens with one summary per account, as `bea report register`
    lists them: each counts its own account's legs only, not its plug on the opening-balances account,
    so an equity register never runs through amounts the account did not hold. Each row is valued on its
    own date; when a quote moved the holdings after the last row, a last `closing` row, dated the as-of
    date (the window's last day, else the ledger's last dated entry) and moving nothing, carries their
    value then, so the register ends at the trial balance's figure. There is none under `units`,
    `at_cost` or `units_by_cost`, and none for an income or expenses register, whose postings keep the
    value they had on their own dates.

    Args:
        owner (str): Ledger owner's username Example: alice.
        name (str): Ledger (repository) name Example: main-ledger.
        account (str): The account to list: a parent account or a regular expression Example:
            Assets:Bank:Checking.
        time (str | Unset): Fava time expression. Relative words (day, week, month, quarter, year,
            fiscal_year, fiscal_quarter, alone or with +N/-N as in month-1) resolve against the
            server's date in UTC, which is the user's tomorrow in an evening west of UTC and their
            yesterday in a morning east of it. For the user's own period, pass explicit dates:
            2026-12, 2026-12-04, 2026-11-01 - 2026-11-30. Example: 2026.
        conversion (str | Unset): Convert money columns to this currency, or `units` for each
            row's held currencies (default: the operating currency when the ledger declares exactly
            one) Example: USD.

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        Response[Any | V1Error]
    """

    kwargs = _get_kwargs(
        owner=owner,
        name=name,
        account=account,
        time=time,
        conversion=conversion,
    )

    response = client.get_httpx_client().request(
        **kwargs,
    )

    return _build_response(client=client, response=response)


def sync(
    owner: str,
    name: str,
    *,
    client: AuthenticatedClient,
    account: str,
    time: str | Unset = UNSET,
    conversion: str | Unset = UNSET,
) -> Any | V1Error | None:
    """Get one account's register

     One account's dated entries with a running balance, oldest first — each entry with the subtree
    postings behind it. A posting held at cost names its lot by `cost` number, currency, date and
    `label` (`{100 USD, "grant-1"}`; null without one), which tells apart lots with the same cost and
    date, such as two grants vested on one day. `account` names a parent account or a regular expression
    resolving to one subtree; `conversion` takes a currency or `units` (default: the operating currency
    when the ledger declares exactly one, else each row's held currencies). A time window carries the
    opening balance forward. A row's `entry` is `transaction`, `balance` (an assertion, which moves
    nothing) or `closing`. A time window opens with one summary per account, as `bea report register`
    lists them: each counts its own account's legs only, not its plug on the opening-balances account,
    so an equity register never runs through amounts the account did not hold. Each row is valued on its
    own date; when a quote moved the holdings after the last row, a last `closing` row, dated the as-of
    date (the window's last day, else the ledger's last dated entry) and moving nothing, carries their
    value then, so the register ends at the trial balance's figure. There is none under `units`,
    `at_cost` or `units_by_cost`, and none for an income or expenses register, whose postings keep the
    value they had on their own dates.

    Args:
        owner (str): Ledger owner's username Example: alice.
        name (str): Ledger (repository) name Example: main-ledger.
        account (str): The account to list: a parent account or a regular expression Example:
            Assets:Bank:Checking.
        time (str | Unset): Fava time expression. Relative words (day, week, month, quarter, year,
            fiscal_year, fiscal_quarter, alone or with +N/-N as in month-1) resolve against the
            server's date in UTC, which is the user's tomorrow in an evening west of UTC and their
            yesterday in a morning east of it. For the user's own period, pass explicit dates:
            2026-12, 2026-12-04, 2026-11-01 - 2026-11-30. Example: 2026.
        conversion (str | Unset): Convert money columns to this currency, or `units` for each
            row's held currencies (default: the operating currency when the ledger declares exactly
            one) Example: USD.

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        Any | V1Error
    """

    return sync_detailed(
        owner=owner,
        name=name,
        client=client,
        account=account,
        time=time,
        conversion=conversion,
    ).parsed


async def asyncio_detailed(
    owner: str,
    name: str,
    *,
    client: AuthenticatedClient,
    account: str,
    time: str | Unset = UNSET,
    conversion: str | Unset = UNSET,
) -> Response[Any | V1Error]:
    """Get one account's register

     One account's dated entries with a running balance, oldest first — each entry with the subtree
    postings behind it. A posting held at cost names its lot by `cost` number, currency, date and
    `label` (`{100 USD, "grant-1"}`; null without one), which tells apart lots with the same cost and
    date, such as two grants vested on one day. `account` names a parent account or a regular expression
    resolving to one subtree; `conversion` takes a currency or `units` (default: the operating currency
    when the ledger declares exactly one, else each row's held currencies). A time window carries the
    opening balance forward. A row's `entry` is `transaction`, `balance` (an assertion, which moves
    nothing) or `closing`. A time window opens with one summary per account, as `bea report register`
    lists them: each counts its own account's legs only, not its plug on the opening-balances account,
    so an equity register never runs through amounts the account did not hold. Each row is valued on its
    own date; when a quote moved the holdings after the last row, a last `closing` row, dated the as-of
    date (the window's last day, else the ledger's last dated entry) and moving nothing, carries their
    value then, so the register ends at the trial balance's figure. There is none under `units`,
    `at_cost` or `units_by_cost`, and none for an income or expenses register, whose postings keep the
    value they had on their own dates.

    Args:
        owner (str): Ledger owner's username Example: alice.
        name (str): Ledger (repository) name Example: main-ledger.
        account (str): The account to list: a parent account or a regular expression Example:
            Assets:Bank:Checking.
        time (str | Unset): Fava time expression. Relative words (day, week, month, quarter, year,
            fiscal_year, fiscal_quarter, alone or with +N/-N as in month-1) resolve against the
            server's date in UTC, which is the user's tomorrow in an evening west of UTC and their
            yesterday in a morning east of it. For the user's own period, pass explicit dates:
            2026-12, 2026-12-04, 2026-11-01 - 2026-11-30. Example: 2026.
        conversion (str | Unset): Convert money columns to this currency, or `units` for each
            row's held currencies (default: the operating currency when the ledger declares exactly
            one) Example: USD.

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        Response[Any | V1Error]
    """

    kwargs = _get_kwargs(
        owner=owner,
        name=name,
        account=account,
        time=time,
        conversion=conversion,
    )

    response = await client.get_async_httpx_client().request(**kwargs)

    return _build_response(client=client, response=response)


async def asyncio(
    owner: str,
    name: str,
    *,
    client: AuthenticatedClient,
    account: str,
    time: str | Unset = UNSET,
    conversion: str | Unset = UNSET,
) -> Any | V1Error | None:
    """Get one account's register

     One account's dated entries with a running balance, oldest first — each entry with the subtree
    postings behind it. A posting held at cost names its lot by `cost` number, currency, date and
    `label` (`{100 USD, "grant-1"}`; null without one), which tells apart lots with the same cost and
    date, such as two grants vested on one day. `account` names a parent account or a regular expression
    resolving to one subtree; `conversion` takes a currency or `units` (default: the operating currency
    when the ledger declares exactly one, else each row's held currencies). A time window carries the
    opening balance forward. A row's `entry` is `transaction`, `balance` (an assertion, which moves
    nothing) or `closing`. A time window opens with one summary per account, as `bea report register`
    lists them: each counts its own account's legs only, not its plug on the opening-balances account,
    so an equity register never runs through amounts the account did not hold. Each row is valued on its
    own date; when a quote moved the holdings after the last row, a last `closing` row, dated the as-of
    date (the window's last day, else the ledger's last dated entry) and moving nothing, carries their
    value then, so the register ends at the trial balance's figure. There is none under `units`,
    `at_cost` or `units_by_cost`, and none for an income or expenses register, whose postings keep the
    value they had on their own dates.

    Args:
        owner (str): Ledger owner's username Example: alice.
        name (str): Ledger (repository) name Example: main-ledger.
        account (str): The account to list: a parent account or a regular expression Example:
            Assets:Bank:Checking.
        time (str | Unset): Fava time expression. Relative words (day, week, month, quarter, year,
            fiscal_year, fiscal_quarter, alone or with +N/-N as in month-1) resolve against the
            server's date in UTC, which is the user's tomorrow in an evening west of UTC and their
            yesterday in a morning east of it. For the user's own period, pass explicit dates:
            2026-12, 2026-12-04, 2026-11-01 - 2026-11-30. Example: 2026.
        conversion (str | Unset): Convert money columns to this currency, or `units` for each
            row's held currencies (default: the operating currency when the ledger declares exactly
            one) Example: USD.

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        Any | V1Error
    """

    return (
        await asyncio_detailed(
            owner=owner,
            name=name,
            client=client,
            account=account,
            time=time,
            conversion=conversion,
        )
    ).parsed
