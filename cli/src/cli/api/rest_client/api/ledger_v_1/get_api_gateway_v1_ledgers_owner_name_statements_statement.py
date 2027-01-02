from http import HTTPStatus
from typing import Any
from urllib.parse import quote

import httpx

from ... import errors
from ...client import AuthenticatedClient, Client
from ...models.get_api_gateway_v1_ledgers_owner_name_statements_statement_shape import (
    GetApiGatewayV1LedgersOwnerNameStatementsStatementShape,
)
from ...models.get_api_gateway_v1_ledgers_owner_name_statements_statement_statement import (
    GetApiGatewayV1LedgersOwnerNameStatementsStatementStatement,
)
from ...models.v1_error import V1Error
from ...types import UNSET, Response, Unset


def _get_kwargs(
    owner: str,
    name: str,
    statement: GetApiGatewayV1LedgersOwnerNameStatementsStatementStatement,
    *,
    account: str | Unset = UNSET,
    filter_: str | Unset = UNSET,
    time: str | Unset = UNSET,
    conversion: str | Unset = UNSET,
    interval: str | Unset = "monthly",
    shape: GetApiGatewayV1LedgersOwnerNameStatementsStatementShape
    | Unset = GetApiGatewayV1LedgersOwnerNameStatementsStatementShape.SUMMARY,
) -> dict[str, Any]:

    params: dict[str, Any] = {}

    params["account"] = account

    params["filter"] = filter_

    params["time"] = time

    params["conversion"] = conversion

    params["interval"] = interval

    json_shape: str | Unset = UNSET
    if not isinstance(shape, Unset):
        json_shape = shape.value

    params["shape"] = json_shape

    params = {k: v for k, v in params.items() if v is not UNSET and v is not None}

    _kwargs: dict[str, Any] = {
        "method": "get",
        "url": "/api-gateway/v1/ledgers/{owner}/{name}/statements/{statement}".format(
            owner=quote(str(owner), safe=""),
            name=quote(str(name), safe=""),
            statement=quote(str(statement), safe=""),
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
    statement: GetApiGatewayV1LedgersOwnerNameStatementsStatementStatement,
    *,
    client: AuthenticatedClient,
    account: str | Unset = UNSET,
    filter_: str | Unset = UNSET,
    time: str | Unset = UNSET,
    conversion: str | Unset = UNSET,
    interval: str | Unset = "monthly",
    shape: GetApiGatewayV1LedgersOwnerNameStatementsStatementShape
    | Unset = GetApiGatewayV1LedgersOwnerNameStatementsStatementShape.SUMMARY,
) -> Response[Any | V1Error]:
    """Get a financial statement

     Renders the balance sheet or the income statement for the period, with optional currency conversion
    and interval bucketing. `shape=summary` (the default) returns totals and non-zero accounts.
    `shape=fava` returns the full chart payload. Posted accounts outside the entry file's roots are
    omitted from the totals and listed in `unrootedAccounts` for summaries or `unrooted_accounts` for
    the full payload. Balance-sheet equity and its series include current earnings under the configured
    account names without writing closing transactions. A balance sheet counts every entry dated through
    its `asOf`, those dated after today included; without `time` that is every entry in the ledger. For
    the balances of one day, such as today's, pass that day as `time` (`2026-12-04`). An account that
    the ledger does not have totals 0, as one without postings does; a summary's `warnings` then says so
    and names the closest accounts. Summary amounts are JSON numbers, exact to 15 significant digits; a
    longer amount, such as an 18-decimal token, reads as the nearest double. `shape=fava`, holdings, and
    BQL give the exact decimal strings.

    Args:
        owner (str): Ledger owner's username Example: alice.
        name (str): Ledger (repository) name Example: main-ledger.
        statement (GetApiGatewayV1LedgersOwnerNameStatementsStatementStatement): Which statement
            to render Example: balance-sheet.
        account (str | Unset): Keeps the entries that touch this account or one under it. Totals
            count every posting of those entries, the other accounts' too, so they are not this
            account's balance. For one account's own figures read its register, its holdings (lots
            only), its account report, or the interval totals with `accountName`. Example:
            Assets:Bank:Checking.
        filter_ (str | Unset):
        time (str | Unset): Reporting period as a Fava time expression. Relative words (day, week,
            month, quarter, year, fiscal_year, fiscal_quarter, alone or with +N/-N as in month-1)
            resolve against the server's date in UTC, which is the user's tomorrow in an evening west
            of UTC and their yesterday in a morning east of it. For the user's own period, pass
            explicit dates: 2026-12, 2026-12-04, 2026-11-01 - 2026-11-30. Example: 2026-01-01 -
            2026-12-31.
        conversion (str | Unset): Value amounts as: a currency code; `units` (unconverted);
            `at_cost` (booked cost); `at_value` (market price, else cost); or `units_by_cost`
            (unconverted units keyed by cost currency, e.g. `VTI {EUR}`, with `EUR {}` for units held
            without a cost). Default: the ledger's operating currency. Example: USD.
        interval (str | Unset): Group the period by `day`, `week`, `month`, `quarter`, or `year`
            (or `daily` … `yearly`). On a ledger whose `fiscal-year-end` Fava option is not 12-31,
            also `fiscal_year`, and `fiscal_quarter` when that year starts on the first of a month;
            elsewhere they are refused. Default: `monthly`. A report holds at most 3,660 intervals
            (ten years of days); a span that splits into more is refused, so pass a coarser `interval`
            or a shorter `time`. Default: 'monthly'. Example: month.
        shape (GetApiGatewayV1LedgersOwnerNameStatementsStatementShape | Unset): summary returns
            totals and non-zero accounts in one currency, as JSON numbers exact to 15 significant
            digits; fava returns the full chart payload, with exact decimal strings. Default:
            GetApiGatewayV1LedgersOwnerNameStatementsStatementShape.SUMMARY. Example: summary.

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        Response[Any | V1Error]
    """

    kwargs = _get_kwargs(
        owner=owner,
        name=name,
        statement=statement,
        account=account,
        filter_=filter_,
        time=time,
        conversion=conversion,
        interval=interval,
        shape=shape,
    )

    response = client.get_httpx_client().request(
        **kwargs,
    )

    return _build_response(client=client, response=response)


def sync(
    owner: str,
    name: str,
    statement: GetApiGatewayV1LedgersOwnerNameStatementsStatementStatement,
    *,
    client: AuthenticatedClient,
    account: str | Unset = UNSET,
    filter_: str | Unset = UNSET,
    time: str | Unset = UNSET,
    conversion: str | Unset = UNSET,
    interval: str | Unset = "monthly",
    shape: GetApiGatewayV1LedgersOwnerNameStatementsStatementShape
    | Unset = GetApiGatewayV1LedgersOwnerNameStatementsStatementShape.SUMMARY,
) -> Any | V1Error | None:
    """Get a financial statement

     Renders the balance sheet or the income statement for the period, with optional currency conversion
    and interval bucketing. `shape=summary` (the default) returns totals and non-zero accounts.
    `shape=fava` returns the full chart payload. Posted accounts outside the entry file's roots are
    omitted from the totals and listed in `unrootedAccounts` for summaries or `unrooted_accounts` for
    the full payload. Balance-sheet equity and its series include current earnings under the configured
    account names without writing closing transactions. A balance sheet counts every entry dated through
    its `asOf`, those dated after today included; without `time` that is every entry in the ledger. For
    the balances of one day, such as today's, pass that day as `time` (`2026-12-04`). An account that
    the ledger does not have totals 0, as one without postings does; a summary's `warnings` then says so
    and names the closest accounts. Summary amounts are JSON numbers, exact to 15 significant digits; a
    longer amount, such as an 18-decimal token, reads as the nearest double. `shape=fava`, holdings, and
    BQL give the exact decimal strings.

    Args:
        owner (str): Ledger owner's username Example: alice.
        name (str): Ledger (repository) name Example: main-ledger.
        statement (GetApiGatewayV1LedgersOwnerNameStatementsStatementStatement): Which statement
            to render Example: balance-sheet.
        account (str | Unset): Keeps the entries that touch this account or one under it. Totals
            count every posting of those entries, the other accounts' too, so they are not this
            account's balance. For one account's own figures read its register, its holdings (lots
            only), its account report, or the interval totals with `accountName`. Example:
            Assets:Bank:Checking.
        filter_ (str | Unset):
        time (str | Unset): Reporting period as a Fava time expression. Relative words (day, week,
            month, quarter, year, fiscal_year, fiscal_quarter, alone or with +N/-N as in month-1)
            resolve against the server's date in UTC, which is the user's tomorrow in an evening west
            of UTC and their yesterday in a morning east of it. For the user's own period, pass
            explicit dates: 2026-12, 2026-12-04, 2026-11-01 - 2026-11-30. Example: 2026-01-01 -
            2026-12-31.
        conversion (str | Unset): Value amounts as: a currency code; `units` (unconverted);
            `at_cost` (booked cost); `at_value` (market price, else cost); or `units_by_cost`
            (unconverted units keyed by cost currency, e.g. `VTI {EUR}`, with `EUR {}` for units held
            without a cost). Default: the ledger's operating currency. Example: USD.
        interval (str | Unset): Group the period by `day`, `week`, `month`, `quarter`, or `year`
            (or `daily` … `yearly`). On a ledger whose `fiscal-year-end` Fava option is not 12-31,
            also `fiscal_year`, and `fiscal_quarter` when that year starts on the first of a month;
            elsewhere they are refused. Default: `monthly`. A report holds at most 3,660 intervals
            (ten years of days); a span that splits into more is refused, so pass a coarser `interval`
            or a shorter `time`. Default: 'monthly'. Example: month.
        shape (GetApiGatewayV1LedgersOwnerNameStatementsStatementShape | Unset): summary returns
            totals and non-zero accounts in one currency, as JSON numbers exact to 15 significant
            digits; fava returns the full chart payload, with exact decimal strings. Default:
            GetApiGatewayV1LedgersOwnerNameStatementsStatementShape.SUMMARY. Example: summary.

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        Any | V1Error
    """

    return sync_detailed(
        owner=owner,
        name=name,
        statement=statement,
        client=client,
        account=account,
        filter_=filter_,
        time=time,
        conversion=conversion,
        interval=interval,
        shape=shape,
    ).parsed


async def asyncio_detailed(
    owner: str,
    name: str,
    statement: GetApiGatewayV1LedgersOwnerNameStatementsStatementStatement,
    *,
    client: AuthenticatedClient,
    account: str | Unset = UNSET,
    filter_: str | Unset = UNSET,
    time: str | Unset = UNSET,
    conversion: str | Unset = UNSET,
    interval: str | Unset = "monthly",
    shape: GetApiGatewayV1LedgersOwnerNameStatementsStatementShape
    | Unset = GetApiGatewayV1LedgersOwnerNameStatementsStatementShape.SUMMARY,
) -> Response[Any | V1Error]:
    """Get a financial statement

     Renders the balance sheet or the income statement for the period, with optional currency conversion
    and interval bucketing. `shape=summary` (the default) returns totals and non-zero accounts.
    `shape=fava` returns the full chart payload. Posted accounts outside the entry file's roots are
    omitted from the totals and listed in `unrootedAccounts` for summaries or `unrooted_accounts` for
    the full payload. Balance-sheet equity and its series include current earnings under the configured
    account names without writing closing transactions. A balance sheet counts every entry dated through
    its `asOf`, those dated after today included; without `time` that is every entry in the ledger. For
    the balances of one day, such as today's, pass that day as `time` (`2026-12-04`). An account that
    the ledger does not have totals 0, as one without postings does; a summary's `warnings` then says so
    and names the closest accounts. Summary amounts are JSON numbers, exact to 15 significant digits; a
    longer amount, such as an 18-decimal token, reads as the nearest double. `shape=fava`, holdings, and
    BQL give the exact decimal strings.

    Args:
        owner (str): Ledger owner's username Example: alice.
        name (str): Ledger (repository) name Example: main-ledger.
        statement (GetApiGatewayV1LedgersOwnerNameStatementsStatementStatement): Which statement
            to render Example: balance-sheet.
        account (str | Unset): Keeps the entries that touch this account or one under it. Totals
            count every posting of those entries, the other accounts' too, so they are not this
            account's balance. For one account's own figures read its register, its holdings (lots
            only), its account report, or the interval totals with `accountName`. Example:
            Assets:Bank:Checking.
        filter_ (str | Unset):
        time (str | Unset): Reporting period as a Fava time expression. Relative words (day, week,
            month, quarter, year, fiscal_year, fiscal_quarter, alone or with +N/-N as in month-1)
            resolve against the server's date in UTC, which is the user's tomorrow in an evening west
            of UTC and their yesterday in a morning east of it. For the user's own period, pass
            explicit dates: 2026-12, 2026-12-04, 2026-11-01 - 2026-11-30. Example: 2026-01-01 -
            2026-12-31.
        conversion (str | Unset): Value amounts as: a currency code; `units` (unconverted);
            `at_cost` (booked cost); `at_value` (market price, else cost); or `units_by_cost`
            (unconverted units keyed by cost currency, e.g. `VTI {EUR}`, with `EUR {}` for units held
            without a cost). Default: the ledger's operating currency. Example: USD.
        interval (str | Unset): Group the period by `day`, `week`, `month`, `quarter`, or `year`
            (or `daily` … `yearly`). On a ledger whose `fiscal-year-end` Fava option is not 12-31,
            also `fiscal_year`, and `fiscal_quarter` when that year starts on the first of a month;
            elsewhere they are refused. Default: `monthly`. A report holds at most 3,660 intervals
            (ten years of days); a span that splits into more is refused, so pass a coarser `interval`
            or a shorter `time`. Default: 'monthly'. Example: month.
        shape (GetApiGatewayV1LedgersOwnerNameStatementsStatementShape | Unset): summary returns
            totals and non-zero accounts in one currency, as JSON numbers exact to 15 significant
            digits; fava returns the full chart payload, with exact decimal strings. Default:
            GetApiGatewayV1LedgersOwnerNameStatementsStatementShape.SUMMARY. Example: summary.

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        Response[Any | V1Error]
    """

    kwargs = _get_kwargs(
        owner=owner,
        name=name,
        statement=statement,
        account=account,
        filter_=filter_,
        time=time,
        conversion=conversion,
        interval=interval,
        shape=shape,
    )

    response = await client.get_async_httpx_client().request(**kwargs)

    return _build_response(client=client, response=response)


async def asyncio(
    owner: str,
    name: str,
    statement: GetApiGatewayV1LedgersOwnerNameStatementsStatementStatement,
    *,
    client: AuthenticatedClient,
    account: str | Unset = UNSET,
    filter_: str | Unset = UNSET,
    time: str | Unset = UNSET,
    conversion: str | Unset = UNSET,
    interval: str | Unset = "monthly",
    shape: GetApiGatewayV1LedgersOwnerNameStatementsStatementShape
    | Unset = GetApiGatewayV1LedgersOwnerNameStatementsStatementShape.SUMMARY,
) -> Any | V1Error | None:
    """Get a financial statement

     Renders the balance sheet or the income statement for the period, with optional currency conversion
    and interval bucketing. `shape=summary` (the default) returns totals and non-zero accounts.
    `shape=fava` returns the full chart payload. Posted accounts outside the entry file's roots are
    omitted from the totals and listed in `unrootedAccounts` for summaries or `unrooted_accounts` for
    the full payload. Balance-sheet equity and its series include current earnings under the configured
    account names without writing closing transactions. A balance sheet counts every entry dated through
    its `asOf`, those dated after today included; without `time` that is every entry in the ledger. For
    the balances of one day, such as today's, pass that day as `time` (`2026-12-04`). An account that
    the ledger does not have totals 0, as one without postings does; a summary's `warnings` then says so
    and names the closest accounts. Summary amounts are JSON numbers, exact to 15 significant digits; a
    longer amount, such as an 18-decimal token, reads as the nearest double. `shape=fava`, holdings, and
    BQL give the exact decimal strings.

    Args:
        owner (str): Ledger owner's username Example: alice.
        name (str): Ledger (repository) name Example: main-ledger.
        statement (GetApiGatewayV1LedgersOwnerNameStatementsStatementStatement): Which statement
            to render Example: balance-sheet.
        account (str | Unset): Keeps the entries that touch this account or one under it. Totals
            count every posting of those entries, the other accounts' too, so they are not this
            account's balance. For one account's own figures read its register, its holdings (lots
            only), its account report, or the interval totals with `accountName`. Example:
            Assets:Bank:Checking.
        filter_ (str | Unset):
        time (str | Unset): Reporting period as a Fava time expression. Relative words (day, week,
            month, quarter, year, fiscal_year, fiscal_quarter, alone or with +N/-N as in month-1)
            resolve against the server's date in UTC, which is the user's tomorrow in an evening west
            of UTC and their yesterday in a morning east of it. For the user's own period, pass
            explicit dates: 2026-12, 2026-12-04, 2026-11-01 - 2026-11-30. Example: 2026-01-01 -
            2026-12-31.
        conversion (str | Unset): Value amounts as: a currency code; `units` (unconverted);
            `at_cost` (booked cost); `at_value` (market price, else cost); or `units_by_cost`
            (unconverted units keyed by cost currency, e.g. `VTI {EUR}`, with `EUR {}` for units held
            without a cost). Default: the ledger's operating currency. Example: USD.
        interval (str | Unset): Group the period by `day`, `week`, `month`, `quarter`, or `year`
            (or `daily` … `yearly`). On a ledger whose `fiscal-year-end` Fava option is not 12-31,
            also `fiscal_year`, and `fiscal_quarter` when that year starts on the first of a month;
            elsewhere they are refused. Default: `monthly`. A report holds at most 3,660 intervals
            (ten years of days); a span that splits into more is refused, so pass a coarser `interval`
            or a shorter `time`. Default: 'monthly'. Example: month.
        shape (GetApiGatewayV1LedgersOwnerNameStatementsStatementShape | Unset): summary returns
            totals and non-zero accounts in one currency, as JSON numbers exact to 15 significant
            digits; fava returns the full chart payload, with exact decimal strings. Default:
            GetApiGatewayV1LedgersOwnerNameStatementsStatementShape.SUMMARY. Example: summary.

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
            statement=statement,
            client=client,
            account=account,
            filter_=filter_,
            time=time,
            conversion=conversion,
            interval=interval,
            shape=shape,
        )
    ).parsed
