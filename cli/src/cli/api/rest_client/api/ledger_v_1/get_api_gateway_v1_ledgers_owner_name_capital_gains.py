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
    time: str | Unset = UNSET,
    from_date: str | Unset = UNSET,
    to_date: str | Unset = UNSET,
) -> dict[str, Any]:

    params: dict[str, Any] = {}

    params["account"] = account

    params["time"] = time

    params["fromDate"] = from_date

    params["toDate"] = to_date

    params = {k: v for k, v in params.items() if v is not UNSET and v is not None}

    _kwargs: dict[str, Any] = {
        "method": "get",
        "url": "/api-gateway/v1/ledgers/{owner}/{name}/capital-gains".format(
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
    time: str | Unset = UNSET,
    from_date: str | Unset = UNSET,
    to_date: str | Unset = UNSET,
) -> Response[Any | V1Error]:
    """Get realized capital gains

     One row per closed lot — quantity, proceeds, basis, gain — plus one-year bucket totals. Each row
    names its lot by `acquired` date and `label` (`{100 USD, "grant-1"}`; null without one), which tells
    apart lots with the same cost and date, such as two grants vested on one day. A lot closes when a
    posting with a price reduces a lot its account holds, long or short: covering a short (or settling a
    costed foreign-currency payable) reports the opening cost as proceeds and the cover price as basis,
    and opening a short realizes nothing. An entry that undoes a sale is a row that takes it back: it
    puts units back into a lot the account sold them from (same cost, date and label) and gives back the
    gain, or for a sale at cost the cash, so its quantity, proceeds, basis and gain are negative, `sold`
    is the day it was undone, and `acquired`, `held_days`, `long_held` and its total are the undone
    sale's. Units a purchase, a transfer, a split or a return of capital puts into a lot take nothing
    back. A reduction without a price states no proceeds, so it is no row: a split, an own-account
    transfer or a return of capital (the same transaction takes the same commodity back in with the
    basis it had, less any capital paid back) is left out, and so is a ticker change, a share-class
    conversion or a stock-for-stock merger (every posting of the transaction is a lot held at cost and
    one runs the other way, so it books no gain). Any other one may have booked a gain, such as a sale
    written without `@`, a lot sold and bought back at another cost in one transaction, a split with
    cash for a fraction or a merger paid partly in cash, and is listed in `unpriced_reductions` with its
    date, `entry_hash` (getEntryContext returns its file and line), account, commodity, acquired date,
    label, quantity and per-unit cost, so the totals never leave a sale out silently. A negative
    quantity there undoes a sale without naming its price, so that sale is still counted; an undone
    purchase is listed too, and is no sale to price. A sale of a lot dated after it, which only a hand
    edit writes, has no holding period rather than a negative one: `held_days` and `long_held` are null
    on its row, its gain totals under `holding_unknown`, and `lots_dated_after_sale` lists it with its
    date, `entry_hash`, account, commodity, acquired date and label. Lots are followed from the ledger's
    first transaction; `time`, `fromDate`/`toDate` and `account` narrow only the rows,
    `unpriced_reductions` and `lots_dated_after_sale`. The dates bound the sale date (bounds that miss
    `time`'s period are refused, as reversed ones are). `account`: Selects the account that held what
    was sold (this account or one under it), not the one that took the gain, the cash or a fee. If this
    account held none of the lots sold but took part in their sales, `warnings` names the accounts that
    held them. All figures stay in their booked currencies.

    Args:
        owner (str): Ledger owner's username Example: alice.
        name (str): Ledger (repository) name Example: main-ledger.
        account (str | Unset): Selects the account that held what was sold (this account or one
            under it), not the one that took the gain, the cash or a fee. If this account held none of
            the lots sold but took part in their sales, `warnings` names the accounts that held them.
            Example: Assets:Broker.
        time (str | Unset): Fava time expression. Relative words (day, week, month, quarter, year,
            fiscal_year, fiscal_quarter, alone or with +N/-N as in month-1) resolve against the
            server's date in UTC, which is the user's tomorrow in an evening west of UTC and their
            yesterday in a morning east of it. For the user's own period, pass explicit dates:
            2026-12, 2026-12-04, 2026-11-01 - 2026-11-30. Example: 2026.
        from_date (str | Unset): Sales on or after YYYY-MM-DD Example: 2024-01-01.
        to_date (str | Unset): Sales on or before YYYY-MM-DD Example: 2024-12-31.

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
        from_date=from_date,
        to_date=to_date,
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
    time: str | Unset = UNSET,
    from_date: str | Unset = UNSET,
    to_date: str | Unset = UNSET,
) -> Any | V1Error | None:
    """Get realized capital gains

     One row per closed lot — quantity, proceeds, basis, gain — plus one-year bucket totals. Each row
    names its lot by `acquired` date and `label` (`{100 USD, "grant-1"}`; null without one), which tells
    apart lots with the same cost and date, such as two grants vested on one day. A lot closes when a
    posting with a price reduces a lot its account holds, long or short: covering a short (or settling a
    costed foreign-currency payable) reports the opening cost as proceeds and the cover price as basis,
    and opening a short realizes nothing. An entry that undoes a sale is a row that takes it back: it
    puts units back into a lot the account sold them from (same cost, date and label) and gives back the
    gain, or for a sale at cost the cash, so its quantity, proceeds, basis and gain are negative, `sold`
    is the day it was undone, and `acquired`, `held_days`, `long_held` and its total are the undone
    sale's. Units a purchase, a transfer, a split or a return of capital puts into a lot take nothing
    back. A reduction without a price states no proceeds, so it is no row: a split, an own-account
    transfer or a return of capital (the same transaction takes the same commodity back in with the
    basis it had, less any capital paid back) is left out, and so is a ticker change, a share-class
    conversion or a stock-for-stock merger (every posting of the transaction is a lot held at cost and
    one runs the other way, so it books no gain). Any other one may have booked a gain, such as a sale
    written without `@`, a lot sold and bought back at another cost in one transaction, a split with
    cash for a fraction or a merger paid partly in cash, and is listed in `unpriced_reductions` with its
    date, `entry_hash` (getEntryContext returns its file and line), account, commodity, acquired date,
    label, quantity and per-unit cost, so the totals never leave a sale out silently. A negative
    quantity there undoes a sale without naming its price, so that sale is still counted; an undone
    purchase is listed too, and is no sale to price. A sale of a lot dated after it, which only a hand
    edit writes, has no holding period rather than a negative one: `held_days` and `long_held` are null
    on its row, its gain totals under `holding_unknown`, and `lots_dated_after_sale` lists it with its
    date, `entry_hash`, account, commodity, acquired date and label. Lots are followed from the ledger's
    first transaction; `time`, `fromDate`/`toDate` and `account` narrow only the rows,
    `unpriced_reductions` and `lots_dated_after_sale`. The dates bound the sale date (bounds that miss
    `time`'s period are refused, as reversed ones are). `account`: Selects the account that held what
    was sold (this account or one under it), not the one that took the gain, the cash or a fee. If this
    account held none of the lots sold but took part in their sales, `warnings` names the accounts that
    held them. All figures stay in their booked currencies.

    Args:
        owner (str): Ledger owner's username Example: alice.
        name (str): Ledger (repository) name Example: main-ledger.
        account (str | Unset): Selects the account that held what was sold (this account or one
            under it), not the one that took the gain, the cash or a fee. If this account held none of
            the lots sold but took part in their sales, `warnings` names the accounts that held them.
            Example: Assets:Broker.
        time (str | Unset): Fava time expression. Relative words (day, week, month, quarter, year,
            fiscal_year, fiscal_quarter, alone or with +N/-N as in month-1) resolve against the
            server's date in UTC, which is the user's tomorrow in an evening west of UTC and their
            yesterday in a morning east of it. For the user's own period, pass explicit dates:
            2026-12, 2026-12-04, 2026-11-01 - 2026-11-30. Example: 2026.
        from_date (str | Unset): Sales on or after YYYY-MM-DD Example: 2024-01-01.
        to_date (str | Unset): Sales on or before YYYY-MM-DD Example: 2024-12-31.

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
        from_date=from_date,
        to_date=to_date,
    ).parsed


async def asyncio_detailed(
    owner: str,
    name: str,
    *,
    client: AuthenticatedClient,
    account: str | Unset = UNSET,
    time: str | Unset = UNSET,
    from_date: str | Unset = UNSET,
    to_date: str | Unset = UNSET,
) -> Response[Any | V1Error]:
    """Get realized capital gains

     One row per closed lot — quantity, proceeds, basis, gain — plus one-year bucket totals. Each row
    names its lot by `acquired` date and `label` (`{100 USD, "grant-1"}`; null without one), which tells
    apart lots with the same cost and date, such as two grants vested on one day. A lot closes when a
    posting with a price reduces a lot its account holds, long or short: covering a short (or settling a
    costed foreign-currency payable) reports the opening cost as proceeds and the cover price as basis,
    and opening a short realizes nothing. An entry that undoes a sale is a row that takes it back: it
    puts units back into a lot the account sold them from (same cost, date and label) and gives back the
    gain, or for a sale at cost the cash, so its quantity, proceeds, basis and gain are negative, `sold`
    is the day it was undone, and `acquired`, `held_days`, `long_held` and its total are the undone
    sale's. Units a purchase, a transfer, a split or a return of capital puts into a lot take nothing
    back. A reduction without a price states no proceeds, so it is no row: a split, an own-account
    transfer or a return of capital (the same transaction takes the same commodity back in with the
    basis it had, less any capital paid back) is left out, and so is a ticker change, a share-class
    conversion or a stock-for-stock merger (every posting of the transaction is a lot held at cost and
    one runs the other way, so it books no gain). Any other one may have booked a gain, such as a sale
    written without `@`, a lot sold and bought back at another cost in one transaction, a split with
    cash for a fraction or a merger paid partly in cash, and is listed in `unpriced_reductions` with its
    date, `entry_hash` (getEntryContext returns its file and line), account, commodity, acquired date,
    label, quantity and per-unit cost, so the totals never leave a sale out silently. A negative
    quantity there undoes a sale without naming its price, so that sale is still counted; an undone
    purchase is listed too, and is no sale to price. A sale of a lot dated after it, which only a hand
    edit writes, has no holding period rather than a negative one: `held_days` and `long_held` are null
    on its row, its gain totals under `holding_unknown`, and `lots_dated_after_sale` lists it with its
    date, `entry_hash`, account, commodity, acquired date and label. Lots are followed from the ledger's
    first transaction; `time`, `fromDate`/`toDate` and `account` narrow only the rows,
    `unpriced_reductions` and `lots_dated_after_sale`. The dates bound the sale date (bounds that miss
    `time`'s period are refused, as reversed ones are). `account`: Selects the account that held what
    was sold (this account or one under it), not the one that took the gain, the cash or a fee. If this
    account held none of the lots sold but took part in their sales, `warnings` names the accounts that
    held them. All figures stay in their booked currencies.

    Args:
        owner (str): Ledger owner's username Example: alice.
        name (str): Ledger (repository) name Example: main-ledger.
        account (str | Unset): Selects the account that held what was sold (this account or one
            under it), not the one that took the gain, the cash or a fee. If this account held none of
            the lots sold but took part in their sales, `warnings` names the accounts that held them.
            Example: Assets:Broker.
        time (str | Unset): Fava time expression. Relative words (day, week, month, quarter, year,
            fiscal_year, fiscal_quarter, alone or with +N/-N as in month-1) resolve against the
            server's date in UTC, which is the user's tomorrow in an evening west of UTC and their
            yesterday in a morning east of it. For the user's own period, pass explicit dates:
            2026-12, 2026-12-04, 2026-11-01 - 2026-11-30. Example: 2026.
        from_date (str | Unset): Sales on or after YYYY-MM-DD Example: 2024-01-01.
        to_date (str | Unset): Sales on or before YYYY-MM-DD Example: 2024-12-31.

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
        from_date=from_date,
        to_date=to_date,
    )

    response = await client.get_async_httpx_client().request(**kwargs)

    return _build_response(client=client, response=response)


async def asyncio(
    owner: str,
    name: str,
    *,
    client: AuthenticatedClient,
    account: str | Unset = UNSET,
    time: str | Unset = UNSET,
    from_date: str | Unset = UNSET,
    to_date: str | Unset = UNSET,
) -> Any | V1Error | None:
    """Get realized capital gains

     One row per closed lot — quantity, proceeds, basis, gain — plus one-year bucket totals. Each row
    names its lot by `acquired` date and `label` (`{100 USD, "grant-1"}`; null without one), which tells
    apart lots with the same cost and date, such as two grants vested on one day. A lot closes when a
    posting with a price reduces a lot its account holds, long or short: covering a short (or settling a
    costed foreign-currency payable) reports the opening cost as proceeds and the cover price as basis,
    and opening a short realizes nothing. An entry that undoes a sale is a row that takes it back: it
    puts units back into a lot the account sold them from (same cost, date and label) and gives back the
    gain, or for a sale at cost the cash, so its quantity, proceeds, basis and gain are negative, `sold`
    is the day it was undone, and `acquired`, `held_days`, `long_held` and its total are the undone
    sale's. Units a purchase, a transfer, a split or a return of capital puts into a lot take nothing
    back. A reduction without a price states no proceeds, so it is no row: a split, an own-account
    transfer or a return of capital (the same transaction takes the same commodity back in with the
    basis it had, less any capital paid back) is left out, and so is a ticker change, a share-class
    conversion or a stock-for-stock merger (every posting of the transaction is a lot held at cost and
    one runs the other way, so it books no gain). Any other one may have booked a gain, such as a sale
    written without `@`, a lot sold and bought back at another cost in one transaction, a split with
    cash for a fraction or a merger paid partly in cash, and is listed in `unpriced_reductions` with its
    date, `entry_hash` (getEntryContext returns its file and line), account, commodity, acquired date,
    label, quantity and per-unit cost, so the totals never leave a sale out silently. A negative
    quantity there undoes a sale without naming its price, so that sale is still counted; an undone
    purchase is listed too, and is no sale to price. A sale of a lot dated after it, which only a hand
    edit writes, has no holding period rather than a negative one: `held_days` and `long_held` are null
    on its row, its gain totals under `holding_unknown`, and `lots_dated_after_sale` lists it with its
    date, `entry_hash`, account, commodity, acquired date and label. Lots are followed from the ledger's
    first transaction; `time`, `fromDate`/`toDate` and `account` narrow only the rows,
    `unpriced_reductions` and `lots_dated_after_sale`. The dates bound the sale date (bounds that miss
    `time`'s period are refused, as reversed ones are). `account`: Selects the account that held what
    was sold (this account or one under it), not the one that took the gain, the cash or a fee. If this
    account held none of the lots sold but took part in their sales, `warnings` names the accounts that
    held them. All figures stay in their booked currencies.

    Args:
        owner (str): Ledger owner's username Example: alice.
        name (str): Ledger (repository) name Example: main-ledger.
        account (str | Unset): Selects the account that held what was sold (this account or one
            under it), not the one that took the gain, the cash or a fee. If this account held none of
            the lots sold but took part in their sales, `warnings` names the accounts that held them.
            Example: Assets:Broker.
        time (str | Unset): Fava time expression. Relative words (day, week, month, quarter, year,
            fiscal_year, fiscal_quarter, alone or with +N/-N as in month-1) resolve against the
            server's date in UTC, which is the user's tomorrow in an evening west of UTC and their
            yesterday in a morning east of it. For the user's own period, pass explicit dates:
            2026-12, 2026-12-04, 2026-11-01 - 2026-11-30. Example: 2026.
        from_date (str | Unset): Sales on or after YYYY-MM-DD Example: 2024-01-01.
        to_date (str | Unset): Sales on or before YYYY-MM-DD Example: 2024-12-31.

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
            from_date=from_date,
            to_date=to_date,
        )
    ).parsed
