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
    account: str | Unset = UNSET,
    filter_: str | Unset = UNSET,
    time: str | Unset = UNSET,
    limit: int | Unset = UNSET,
    offset: int | Unset = UNSET,
) -> dict[str, Any]:

    params: dict[str, Any] = {}

    params["account"] = account

    params["filter"] = filter_

    params["time"] = time

    params["limit"] = limit

    params["offset"] = offset

    params = {k: v for k, v in params.items() if v is not UNSET and v is not None}

    _kwargs: dict[str, Any] = {
        "method": "get",
        "url": "/api-gateway/v1/ledgers/{owner}/{name}/plaintext-journal".format(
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
    account: str | Unset = UNSET,
    filter_: str | Unset = UNSET,
    time: str | Unset = UNSET,
    limit: int | Unset = UNSET,
    offset: int | Unset = UNSET,
) -> Response[Any | V1Error]:
    """Read Beancount journal text with account, time, and expression filters

     Read Beancount journal text with account, time, and expression filters. The text holds the ledger's
    transactions, balance assertions and pads only, under a header of the options that decide how they
    balance and book and the open directive of each account that names a booking method; it has no other
    open, close, commodity, price, event, note, document or custom directives, so it is not a copy of
    the ledger: read the ledger's source files or its archive for that.

    Args:
        owner (str): Ledger owner's username Example: alice.
        name (str): Ledger (repository) name Example: main-ledger.
        account (str | Unset):
        filter_ (str | Unset): Fava filter. `#tag`/`^link` match exactly. Words match transaction
            narration/payee or note comments. `field:value` searches `account` (including postings),
            `tag`, `link`, `payee`, `narration`, `date`, `filename`, `lineno`, or entry metadata.
            Source filenames are ledger-relative. Line numbers start at 1 and match as text. Words and
            values are case-insensitive regular expressions that match a substring, and a backslash
            makes `. * + ? ( ) [ ] { } | ^ $ \\` literal (`payee:"SQ \\*COFFEE"`). Use `^…$` to match
            the whole text. `field>100` compares amounts and `>100` posting units by magnitude. `<0`
            matches nothing. `any(...)`/`all(...)` test postings (`any(lineno:"^12")`). Put tags,
            links and words outside (`#trip any(account:Food)`). `-` negates, `,` is OR, spaces are
            AND, parentheses group. Quote values starting with a digit or containing anything beyond
            letters, digits, `_` and `-` (`account:"Assets:Bank"`, `"AT&T"`, `date:"2026"`). Use a
            quote mark the value does not contain.
        time (str | Unset): Fava time expression: a day (2026-09-05), month (2026-09), year, or
            range. The window clamps by Fava's TimeFilter: pre-window `open` directives are preserved
            as report context (with their real dates) and appear in every window, and `total` counts
            them — so a single-day journal still lists them. Use directiveTypes to ask for
            transactions alone. Relative words (day, week, month, quarter, year, fiscal_year,
            fiscal_quarter, alone or with +N/-N as in month-1) resolve against the server's date in
            UTC, which is the user's tomorrow in an evening west of UTC and their yesterday in a
            morning east of it. For the user's own period, pass explicit dates: 2026-12, 2026-12-04,
            2026-11-01 - 2026-11-30.
        limit (int | Unset): Entries per page. Omitted, REST and GraphQL return every entry; MCP
            returns 200.
        offset (int | Unset):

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
        filter_=filter_,
        time=time,
        limit=limit,
        offset=offset,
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
    account: str | Unset = UNSET,
    filter_: str | Unset = UNSET,
    time: str | Unset = UNSET,
    limit: int | Unset = UNSET,
    offset: int | Unset = UNSET,
) -> Any | V1Error | None:
    """Read Beancount journal text with account, time, and expression filters

     Read Beancount journal text with account, time, and expression filters. The text holds the ledger's
    transactions, balance assertions and pads only, under a header of the options that decide how they
    balance and book and the open directive of each account that names a booking method; it has no other
    open, close, commodity, price, event, note, document or custom directives, so it is not a copy of
    the ledger: read the ledger's source files or its archive for that.

    Args:
        owner (str): Ledger owner's username Example: alice.
        name (str): Ledger (repository) name Example: main-ledger.
        account (str | Unset):
        filter_ (str | Unset): Fava filter. `#tag`/`^link` match exactly. Words match transaction
            narration/payee or note comments. `field:value` searches `account` (including postings),
            `tag`, `link`, `payee`, `narration`, `date`, `filename`, `lineno`, or entry metadata.
            Source filenames are ledger-relative. Line numbers start at 1 and match as text. Words and
            values are case-insensitive regular expressions that match a substring, and a backslash
            makes `. * + ? ( ) [ ] { } | ^ $ \\` literal (`payee:"SQ \\*COFFEE"`). Use `^…$` to match
            the whole text. `field>100` compares amounts and `>100` posting units by magnitude. `<0`
            matches nothing. `any(...)`/`all(...)` test postings (`any(lineno:"^12")`). Put tags,
            links and words outside (`#trip any(account:Food)`). `-` negates, `,` is OR, spaces are
            AND, parentheses group. Quote values starting with a digit or containing anything beyond
            letters, digits, `_` and `-` (`account:"Assets:Bank"`, `"AT&T"`, `date:"2026"`). Use a
            quote mark the value does not contain.
        time (str | Unset): Fava time expression: a day (2026-09-05), month (2026-09), year, or
            range. The window clamps by Fava's TimeFilter: pre-window `open` directives are preserved
            as report context (with their real dates) and appear in every window, and `total` counts
            them — so a single-day journal still lists them. Use directiveTypes to ask for
            transactions alone. Relative words (day, week, month, quarter, year, fiscal_year,
            fiscal_quarter, alone or with +N/-N as in month-1) resolve against the server's date in
            UTC, which is the user's tomorrow in an evening west of UTC and their yesterday in a
            morning east of it. For the user's own period, pass explicit dates: 2026-12, 2026-12-04,
            2026-11-01 - 2026-11-30.
        limit (int | Unset): Entries per page. Omitted, REST and GraphQL return every entry; MCP
            returns 200.
        offset (int | Unset):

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
        filter_=filter_,
        time=time,
        limit=limit,
        offset=offset,
    ).parsed


async def asyncio_detailed(
    owner: str,
    name: str,
    *,
    client: AuthenticatedClient,
    account: str | Unset = UNSET,
    filter_: str | Unset = UNSET,
    time: str | Unset = UNSET,
    limit: int | Unset = UNSET,
    offset: int | Unset = UNSET,
) -> Response[Any | V1Error]:
    """Read Beancount journal text with account, time, and expression filters

     Read Beancount journal text with account, time, and expression filters. The text holds the ledger's
    transactions, balance assertions and pads only, under a header of the options that decide how they
    balance and book and the open directive of each account that names a booking method; it has no other
    open, close, commodity, price, event, note, document or custom directives, so it is not a copy of
    the ledger: read the ledger's source files or its archive for that.

    Args:
        owner (str): Ledger owner's username Example: alice.
        name (str): Ledger (repository) name Example: main-ledger.
        account (str | Unset):
        filter_ (str | Unset): Fava filter. `#tag`/`^link` match exactly. Words match transaction
            narration/payee or note comments. `field:value` searches `account` (including postings),
            `tag`, `link`, `payee`, `narration`, `date`, `filename`, `lineno`, or entry metadata.
            Source filenames are ledger-relative. Line numbers start at 1 and match as text. Words and
            values are case-insensitive regular expressions that match a substring, and a backslash
            makes `. * + ? ( ) [ ] { } | ^ $ \\` literal (`payee:"SQ \\*COFFEE"`). Use `^…$` to match
            the whole text. `field>100` compares amounts and `>100` posting units by magnitude. `<0`
            matches nothing. `any(...)`/`all(...)` test postings (`any(lineno:"^12")`). Put tags,
            links and words outside (`#trip any(account:Food)`). `-` negates, `,` is OR, spaces are
            AND, parentheses group. Quote values starting with a digit or containing anything beyond
            letters, digits, `_` and `-` (`account:"Assets:Bank"`, `"AT&T"`, `date:"2026"`). Use a
            quote mark the value does not contain.
        time (str | Unset): Fava time expression: a day (2026-09-05), month (2026-09), year, or
            range. The window clamps by Fava's TimeFilter: pre-window `open` directives are preserved
            as report context (with their real dates) and appear in every window, and `total` counts
            them — so a single-day journal still lists them. Use directiveTypes to ask for
            transactions alone. Relative words (day, week, month, quarter, year, fiscal_year,
            fiscal_quarter, alone or with +N/-N as in month-1) resolve against the server's date in
            UTC, which is the user's tomorrow in an evening west of UTC and their yesterday in a
            morning east of it. For the user's own period, pass explicit dates: 2026-12, 2026-12-04,
            2026-11-01 - 2026-11-30.
        limit (int | Unset): Entries per page. Omitted, REST and GraphQL return every entry; MCP
            returns 200.
        offset (int | Unset):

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
        filter_=filter_,
        time=time,
        limit=limit,
        offset=offset,
    )

    response = await client.get_async_httpx_client().request(**kwargs)

    return _build_response(client=client, response=response)


async def asyncio(
    owner: str,
    name: str,
    *,
    client: AuthenticatedClient,
    account: str | Unset = UNSET,
    filter_: str | Unset = UNSET,
    time: str | Unset = UNSET,
    limit: int | Unset = UNSET,
    offset: int | Unset = UNSET,
) -> Any | V1Error | None:
    """Read Beancount journal text with account, time, and expression filters

     Read Beancount journal text with account, time, and expression filters. The text holds the ledger's
    transactions, balance assertions and pads only, under a header of the options that decide how they
    balance and book and the open directive of each account that names a booking method; it has no other
    open, close, commodity, price, event, note, document or custom directives, so it is not a copy of
    the ledger: read the ledger's source files or its archive for that.

    Args:
        owner (str): Ledger owner's username Example: alice.
        name (str): Ledger (repository) name Example: main-ledger.
        account (str | Unset):
        filter_ (str | Unset): Fava filter. `#tag`/`^link` match exactly. Words match transaction
            narration/payee or note comments. `field:value` searches `account` (including postings),
            `tag`, `link`, `payee`, `narration`, `date`, `filename`, `lineno`, or entry metadata.
            Source filenames are ledger-relative. Line numbers start at 1 and match as text. Words and
            values are case-insensitive regular expressions that match a substring, and a backslash
            makes `. * + ? ( ) [ ] { } | ^ $ \\` literal (`payee:"SQ \\*COFFEE"`). Use `^…$` to match
            the whole text. `field>100` compares amounts and `>100` posting units by magnitude. `<0`
            matches nothing. `any(...)`/`all(...)` test postings (`any(lineno:"^12")`). Put tags,
            links and words outside (`#trip any(account:Food)`). `-` negates, `,` is OR, spaces are
            AND, parentheses group. Quote values starting with a digit or containing anything beyond
            letters, digits, `_` and `-` (`account:"Assets:Bank"`, `"AT&T"`, `date:"2026"`). Use a
            quote mark the value does not contain.
        time (str | Unset): Fava time expression: a day (2026-09-05), month (2026-09), year, or
            range. The window clamps by Fava's TimeFilter: pre-window `open` directives are preserved
            as report context (with their real dates) and appear in every window, and `total` counts
            them — so a single-day journal still lists them. Use directiveTypes to ask for
            transactions alone. Relative words (day, week, month, quarter, year, fiscal_year,
            fiscal_quarter, alone or with +N/-N as in month-1) resolve against the server's date in
            UTC, which is the user's tomorrow in an evening west of UTC and their yesterday in a
            morning east of it. For the user's own period, pass explicit dates: 2026-12, 2026-12-04,
            2026-11-01 - 2026-11-30.
        limit (int | Unset): Entries per page. Omitted, REST and GraphQL return every entry; MCP
            returns 200.
        offset (int | Unset):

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
            filter_=filter_,
            time=time,
            limit=limit,
            offset=offset,
        )
    ).parsed
