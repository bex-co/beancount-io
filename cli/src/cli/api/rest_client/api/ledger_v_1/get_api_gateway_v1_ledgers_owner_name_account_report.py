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
    interval: str | Unset = UNSET,
    conversion: str | Unset = UNSET,
    account_name: str,
) -> dict[str, Any]:

    params: dict[str, Any] = {}

    params["account"] = account

    params["filter"] = filter_

    params["time"] = time

    params["interval"] = interval

    params["conversion"] = conversion

    params["accountName"] = account_name

    params = {k: v for k, v in params.items() if v is not UNSET and v is not None}

    _kwargs: dict[str, Any] = {
        "method": "get",
        "url": "/api-gateway/v1/ledgers/{owner}/{name}/account-report".format(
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
    interval: str | Unset = UNSET,
    conversion: str | Unset = UNSET,
    account_name: str,
) -> Response[Any | V1Error]:
    """Get one account's report

     Balances and changes for a single account over the selected period. An account that the ledger does
    not have answers with empty balances, as one without postings does; `warnings`, otherwise empty,
    then says so and names the closest accounts.

    Args:
        owner (str): Ledger owner's username Example: alice.
        name (str): Ledger (repository) name Example: main-ledger.
        account (str | Unset): Keeps the entries that touch this account or one under it. The
            report stays on `accountName` and counts its postings in those entries. Example:
            Assets:Bank:Checking.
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
            quote mark the value does not contain. Example: #travel.
        time (str | Unset): Fava time expression. Relative words (day, week, month, quarter, year,
            fiscal_year, fiscal_quarter, alone or with +N/-N as in month-1) resolve against the
            server's date in UTC, which is the user's tomorrow in an evening west of UTC and their
            yesterday in a morning east of it. For the user's own period, pass explicit dates:
            2026-12, 2026-12-04, 2026-11-01 - 2026-11-30. Example: 2026.
        interval (str | Unset): Group the period by `day`, `week`, `month`, `quarter`, or `year`
            (or `daily` … `yearly`). On a ledger whose `fiscal-year-end` Fava option is not 12-31,
            also `fiscal_year`, and `fiscal_quarter` when that year starts on the first of a month;
            elsewhere they are refused. Default: `monthly`. A report holds at most 3,660 intervals
            (ten years of days); a span that splits into more is refused, so pass a coarser `interval`
            or a shorter `time`. Example: month.
        conversion (str | Unset): Value amounts as: a currency code; `units` (unconverted);
            `at_cost` (booked cost); `at_value` (market price, else cost); or `units_by_cost`
            (unconverted units keyed by cost currency, e.g. `VTI {EUR}`, with `EUR {}` for units held
            without a cost). Default: the ledger's operating currency. Example: USD.
        account_name (str): The account to report on, by its full name in the ledger's letter case
            Example: Expenses:Groceries.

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
        interval=interval,
        conversion=conversion,
        account_name=account_name,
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
    interval: str | Unset = UNSET,
    conversion: str | Unset = UNSET,
    account_name: str,
) -> Any | V1Error | None:
    """Get one account's report

     Balances and changes for a single account over the selected period. An account that the ledger does
    not have answers with empty balances, as one without postings does; `warnings`, otherwise empty,
    then says so and names the closest accounts.

    Args:
        owner (str): Ledger owner's username Example: alice.
        name (str): Ledger (repository) name Example: main-ledger.
        account (str | Unset): Keeps the entries that touch this account or one under it. The
            report stays on `accountName` and counts its postings in those entries. Example:
            Assets:Bank:Checking.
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
            quote mark the value does not contain. Example: #travel.
        time (str | Unset): Fava time expression. Relative words (day, week, month, quarter, year,
            fiscal_year, fiscal_quarter, alone or with +N/-N as in month-1) resolve against the
            server's date in UTC, which is the user's tomorrow in an evening west of UTC and their
            yesterday in a morning east of it. For the user's own period, pass explicit dates:
            2026-12, 2026-12-04, 2026-11-01 - 2026-11-30. Example: 2026.
        interval (str | Unset): Group the period by `day`, `week`, `month`, `quarter`, or `year`
            (or `daily` … `yearly`). On a ledger whose `fiscal-year-end` Fava option is not 12-31,
            also `fiscal_year`, and `fiscal_quarter` when that year starts on the first of a month;
            elsewhere they are refused. Default: `monthly`. A report holds at most 3,660 intervals
            (ten years of days); a span that splits into more is refused, so pass a coarser `interval`
            or a shorter `time`. Example: month.
        conversion (str | Unset): Value amounts as: a currency code; `units` (unconverted);
            `at_cost` (booked cost); `at_value` (market price, else cost); or `units_by_cost`
            (unconverted units keyed by cost currency, e.g. `VTI {EUR}`, with `EUR {}` for units held
            without a cost). Default: the ledger's operating currency. Example: USD.
        account_name (str): The account to report on, by its full name in the ledger's letter case
            Example: Expenses:Groceries.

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
        interval=interval,
        conversion=conversion,
        account_name=account_name,
    ).parsed


async def asyncio_detailed(
    owner: str,
    name: str,
    *,
    client: AuthenticatedClient,
    account: str | Unset = UNSET,
    filter_: str | Unset = UNSET,
    time: str | Unset = UNSET,
    interval: str | Unset = UNSET,
    conversion: str | Unset = UNSET,
    account_name: str,
) -> Response[Any | V1Error]:
    """Get one account's report

     Balances and changes for a single account over the selected period. An account that the ledger does
    not have answers with empty balances, as one without postings does; `warnings`, otherwise empty,
    then says so and names the closest accounts.

    Args:
        owner (str): Ledger owner's username Example: alice.
        name (str): Ledger (repository) name Example: main-ledger.
        account (str | Unset): Keeps the entries that touch this account or one under it. The
            report stays on `accountName` and counts its postings in those entries. Example:
            Assets:Bank:Checking.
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
            quote mark the value does not contain. Example: #travel.
        time (str | Unset): Fava time expression. Relative words (day, week, month, quarter, year,
            fiscal_year, fiscal_quarter, alone or with +N/-N as in month-1) resolve against the
            server's date in UTC, which is the user's tomorrow in an evening west of UTC and their
            yesterday in a morning east of it. For the user's own period, pass explicit dates:
            2026-12, 2026-12-04, 2026-11-01 - 2026-11-30. Example: 2026.
        interval (str | Unset): Group the period by `day`, `week`, `month`, `quarter`, or `year`
            (or `daily` … `yearly`). On a ledger whose `fiscal-year-end` Fava option is not 12-31,
            also `fiscal_year`, and `fiscal_quarter` when that year starts on the first of a month;
            elsewhere they are refused. Default: `monthly`. A report holds at most 3,660 intervals
            (ten years of days); a span that splits into more is refused, so pass a coarser `interval`
            or a shorter `time`. Example: month.
        conversion (str | Unset): Value amounts as: a currency code; `units` (unconverted);
            `at_cost` (booked cost); `at_value` (market price, else cost); or `units_by_cost`
            (unconverted units keyed by cost currency, e.g. `VTI {EUR}`, with `EUR {}` for units held
            without a cost). Default: the ledger's operating currency. Example: USD.
        account_name (str): The account to report on, by its full name in the ledger's letter case
            Example: Expenses:Groceries.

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
        interval=interval,
        conversion=conversion,
        account_name=account_name,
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
    interval: str | Unset = UNSET,
    conversion: str | Unset = UNSET,
    account_name: str,
) -> Any | V1Error | None:
    """Get one account's report

     Balances and changes for a single account over the selected period. An account that the ledger does
    not have answers with empty balances, as one without postings does; `warnings`, otherwise empty,
    then says so and names the closest accounts.

    Args:
        owner (str): Ledger owner's username Example: alice.
        name (str): Ledger (repository) name Example: main-ledger.
        account (str | Unset): Keeps the entries that touch this account or one under it. The
            report stays on `accountName` and counts its postings in those entries. Example:
            Assets:Bank:Checking.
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
            quote mark the value does not contain. Example: #travel.
        time (str | Unset): Fava time expression. Relative words (day, week, month, quarter, year,
            fiscal_year, fiscal_quarter, alone or with +N/-N as in month-1) resolve against the
            server's date in UTC, which is the user's tomorrow in an evening west of UTC and their
            yesterday in a morning east of it. For the user's own period, pass explicit dates:
            2026-12, 2026-12-04, 2026-11-01 - 2026-11-30. Example: 2026.
        interval (str | Unset): Group the period by `day`, `week`, `month`, `quarter`, or `year`
            (or `daily` … `yearly`). On a ledger whose `fiscal-year-end` Fava option is not 12-31,
            also `fiscal_year`, and `fiscal_quarter` when that year starts on the first of a month;
            elsewhere they are refused. Default: `monthly`. A report holds at most 3,660 intervals
            (ten years of days); a span that splits into more is refused, so pass a coarser `interval`
            or a shorter `time`. Example: month.
        conversion (str | Unset): Value amounts as: a currency code; `units` (unconverted);
            `at_cost` (booked cost); `at_value` (market price, else cost); or `units_by_cost`
            (unconverted units keyed by cost currency, e.g. `VTI {EUR}`, with `EUR {}` for units held
            without a cost). Default: the ledger's operating currency. Example: USD.
        account_name (str): The account to report on, by its full name in the ledger's letter case
            Example: Expenses:Groceries.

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
            interval=interval,
            conversion=conversion,
            account_name=account_name,
        )
    ).parsed
