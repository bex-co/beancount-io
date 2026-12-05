from http import HTTPStatus
from typing import Any
from urllib.parse import quote

import httpx

from ... import errors
from ...client import AuthenticatedClient, Client
from ...models.get_api_gateway_v1_ledgers_owner_name_journal_include_source import (
    GetApiGatewayV1LedgersOwnerNameJournalIncludeSource,
)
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
    include_source: GetApiGatewayV1LedgersOwnerNameJournalIncludeSource | Unset = UNSET,
    includeSource: GetApiGatewayV1LedgersOwnerNameJournalIncludeSource | Unset = UNSET,
    directive_types: str | Unset = UNSET,
    transaction_subtypes: str | Unset = UNSET,
    document_subtypes: str | Unset = UNSET,
    custom_subtypes: str | Unset = UNSET,
) -> dict[str, Any]:

    params: dict[str, Any] = {}

    params["account"] = account

    params["filter"] = filter_

    params["time"] = time

    params["limit"] = limit

    params["offset"] = offset

    json_include_source: str | Unset = UNSET
    if not isinstance(include_source, Unset):
        json_include_source = include_source.value

    params["include_source"] = json_include_source

    json_includeSource: str | Unset = UNSET
    if not isinstance(includeSource, Unset):
        json_includeSource = includeSource.value

    params["includeSource"] = json_includeSource

    params["directiveTypes"] = directive_types

    params["transactionSubtypes"] = transaction_subtypes

    params["documentSubtypes"] = document_subtypes

    params["customSubtypes"] = custom_subtypes

    params = {k: v for k, v in params.items() if v is not UNSET and v is not None}

    _kwargs: dict[str, Any] = {
        "method": "get",
        "url": "/api-gateway/v1/ledgers/{owner}/{name}/journal".format(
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
    include_source: GetApiGatewayV1LedgersOwnerNameJournalIncludeSource | Unset = UNSET,
    includeSource: GetApiGatewayV1LedgersOwnerNameJournalIncludeSource | Unset = UNSET,
    directive_types: str | Unset = UNSET,
    transaction_subtypes: str | Unset = UNSET,
    document_subtypes: str | Unset = UNSET,
    custom_subtypes: str | Unset = UNSET,
) -> Response[Any | V1Error]:
    """Read the journal with pagination and all subtype filters

     Read the journal with pagination and all subtype filters

    Args:
        owner (str): Ledger owner's username Example: alice.
        name (str): Ledger (repository) name Example: main-ledger.
        account (str | Unset):
        filter_ (str | Unset): Fava advanced-filter expression. `#tag` and `^link` match exactly;
            bare or "quoted" words match narration/payee (transactions) or comment (notes);
            `field:value` looks up `account` (posting accounts included), `tag`, `link`, `payee`,
            `narration`, `date`, or entry metadata. Words and values are case-insensitive regular
            expressions that match a substring: a backslash makes `. * + ? ( ) [ ] { } | ^ $ \\`
            literal (`payee:"SQ \\*COFFEE"`), and `^…$` matches the whole text. `field>100` compares
            amounts and bare `>100` posting units, both by absolute value (`<0` matches nothing);
            `any(...)`/`all(...)` test postings, so a tag, link or word, which tests the entry, goes
            outside them (`#trip any(account:Food)`); `-` negates, `,` is OR, juxtaposition is AND,
            parentheses group. Quote a value that starts with a digit or holds anything but letters,
            digits, `_` and `-`: `account:"Assets:Bank:Checking"`, `"AT&T"`, `date:"2026"`. Single
            quotes work too; a quoted value cannot contain its own quote mark.
        time (str | Unset): Fava time expression: a day (2026-09-05), month (2026-09), year, or
            range. The window clamps by Fava's TimeFilter: pre-window `open` directives are preserved
            as report context (with their real dates) and appear in every window, and `total` counts
            them — so a single-day journal still lists them. Use directiveTypes to ask for
            transactions alone. Relative words (day, week, month, quarter, year, fiscal_year,
            fiscal_quarter, alone or with +N/-N as in month-1) resolve against the server's date in
            UTC, which is the user's tomorrow in an evening west of UTC and their yesterday in a
            morning east of it. For the user's own period, pass explicit dates: 2026-12, 2026-12-04,
            2026-11-01 - 2026-11-30.
        limit (int | Unset):
        offset (int | Unset):
        include_source (GetApiGatewayV1LedgersOwnerNameJournalIncludeSource | Unset): Attach each
            entry's source as {path, lineno, text, sha256sum}: the text and checksum entry context
            returns, ready for the entry-source update and deletes. null where an entry has no
            editable source (a plugin's or a pad's copy, a managed price line). At most 200 entries
            per page with it.
        includeSource (GetApiGatewayV1LedgersOwnerNameJournalIncludeSource | Unset): Alias of
            include_source.
        directive_types (str | Unset): JSON-encoded directive kinds to include, e.g.
            ["Transaction"]: any of Transaction, Balance, Commodity, Close, Custom, Document, Event,
            Note, Open, Pad, Price, Query, in any case. Omitted, every kind is returned — including
            pre-window `open` directives, which the time clamp preserves as context in every window.
        transaction_subtypes (str | Unset): JSON-encoded transaction flag filter, e.g.
            ["cleared"]: narrows transactions only — other directive families pass through. Combine
            with directiveTypes to restrict the families returned.
        document_subtypes (str | Unset): JSON-encoded document subtype filter: narrows documents
            only — other directive families pass through. Combine with directiveTypes to restrict the
            families returned.
        custom_subtypes (str | Unset): JSON-encoded custom-directive subtype filter: narrows
            custom directives only — other families pass through. Combine with directiveTypes to
            restrict the families returned.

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
        include_source=include_source,
        includeSource=includeSource,
        directive_types=directive_types,
        transaction_subtypes=transaction_subtypes,
        document_subtypes=document_subtypes,
        custom_subtypes=custom_subtypes,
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
    include_source: GetApiGatewayV1LedgersOwnerNameJournalIncludeSource | Unset = UNSET,
    includeSource: GetApiGatewayV1LedgersOwnerNameJournalIncludeSource | Unset = UNSET,
    directive_types: str | Unset = UNSET,
    transaction_subtypes: str | Unset = UNSET,
    document_subtypes: str | Unset = UNSET,
    custom_subtypes: str | Unset = UNSET,
) -> Any | V1Error | None:
    """Read the journal with pagination and all subtype filters

     Read the journal with pagination and all subtype filters

    Args:
        owner (str): Ledger owner's username Example: alice.
        name (str): Ledger (repository) name Example: main-ledger.
        account (str | Unset):
        filter_ (str | Unset): Fava advanced-filter expression. `#tag` and `^link` match exactly;
            bare or "quoted" words match narration/payee (transactions) or comment (notes);
            `field:value` looks up `account` (posting accounts included), `tag`, `link`, `payee`,
            `narration`, `date`, or entry metadata. Words and values are case-insensitive regular
            expressions that match a substring: a backslash makes `. * + ? ( ) [ ] { } | ^ $ \\`
            literal (`payee:"SQ \\*COFFEE"`), and `^…$` matches the whole text. `field>100` compares
            amounts and bare `>100` posting units, both by absolute value (`<0` matches nothing);
            `any(...)`/`all(...)` test postings, so a tag, link or word, which tests the entry, goes
            outside them (`#trip any(account:Food)`); `-` negates, `,` is OR, juxtaposition is AND,
            parentheses group. Quote a value that starts with a digit or holds anything but letters,
            digits, `_` and `-`: `account:"Assets:Bank:Checking"`, `"AT&T"`, `date:"2026"`. Single
            quotes work too; a quoted value cannot contain its own quote mark.
        time (str | Unset): Fava time expression: a day (2026-09-05), month (2026-09), year, or
            range. The window clamps by Fava's TimeFilter: pre-window `open` directives are preserved
            as report context (with their real dates) and appear in every window, and `total` counts
            them — so a single-day journal still lists them. Use directiveTypes to ask for
            transactions alone. Relative words (day, week, month, quarter, year, fiscal_year,
            fiscal_quarter, alone or with +N/-N as in month-1) resolve against the server's date in
            UTC, which is the user's tomorrow in an evening west of UTC and their yesterday in a
            morning east of it. For the user's own period, pass explicit dates: 2026-12, 2026-12-04,
            2026-11-01 - 2026-11-30.
        limit (int | Unset):
        offset (int | Unset):
        include_source (GetApiGatewayV1LedgersOwnerNameJournalIncludeSource | Unset): Attach each
            entry's source as {path, lineno, text, sha256sum}: the text and checksum entry context
            returns, ready for the entry-source update and deletes. null where an entry has no
            editable source (a plugin's or a pad's copy, a managed price line). At most 200 entries
            per page with it.
        includeSource (GetApiGatewayV1LedgersOwnerNameJournalIncludeSource | Unset): Alias of
            include_source.
        directive_types (str | Unset): JSON-encoded directive kinds to include, e.g.
            ["Transaction"]: any of Transaction, Balance, Commodity, Close, Custom, Document, Event,
            Note, Open, Pad, Price, Query, in any case. Omitted, every kind is returned — including
            pre-window `open` directives, which the time clamp preserves as context in every window.
        transaction_subtypes (str | Unset): JSON-encoded transaction flag filter, e.g.
            ["cleared"]: narrows transactions only — other directive families pass through. Combine
            with directiveTypes to restrict the families returned.
        document_subtypes (str | Unset): JSON-encoded document subtype filter: narrows documents
            only — other directive families pass through. Combine with directiveTypes to restrict the
            families returned.
        custom_subtypes (str | Unset): JSON-encoded custom-directive subtype filter: narrows
            custom directives only — other families pass through. Combine with directiveTypes to
            restrict the families returned.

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
        include_source=include_source,
        includeSource=includeSource,
        directive_types=directive_types,
        transaction_subtypes=transaction_subtypes,
        document_subtypes=document_subtypes,
        custom_subtypes=custom_subtypes,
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
    include_source: GetApiGatewayV1LedgersOwnerNameJournalIncludeSource | Unset = UNSET,
    includeSource: GetApiGatewayV1LedgersOwnerNameJournalIncludeSource | Unset = UNSET,
    directive_types: str | Unset = UNSET,
    transaction_subtypes: str | Unset = UNSET,
    document_subtypes: str | Unset = UNSET,
    custom_subtypes: str | Unset = UNSET,
) -> Response[Any | V1Error]:
    """Read the journal with pagination and all subtype filters

     Read the journal with pagination and all subtype filters

    Args:
        owner (str): Ledger owner's username Example: alice.
        name (str): Ledger (repository) name Example: main-ledger.
        account (str | Unset):
        filter_ (str | Unset): Fava advanced-filter expression. `#tag` and `^link` match exactly;
            bare or "quoted" words match narration/payee (transactions) or comment (notes);
            `field:value` looks up `account` (posting accounts included), `tag`, `link`, `payee`,
            `narration`, `date`, or entry metadata. Words and values are case-insensitive regular
            expressions that match a substring: a backslash makes `. * + ? ( ) [ ] { } | ^ $ \\`
            literal (`payee:"SQ \\*COFFEE"`), and `^…$` matches the whole text. `field>100` compares
            amounts and bare `>100` posting units, both by absolute value (`<0` matches nothing);
            `any(...)`/`all(...)` test postings, so a tag, link or word, which tests the entry, goes
            outside them (`#trip any(account:Food)`); `-` negates, `,` is OR, juxtaposition is AND,
            parentheses group. Quote a value that starts with a digit or holds anything but letters,
            digits, `_` and `-`: `account:"Assets:Bank:Checking"`, `"AT&T"`, `date:"2026"`. Single
            quotes work too; a quoted value cannot contain its own quote mark.
        time (str | Unset): Fava time expression: a day (2026-09-05), month (2026-09), year, or
            range. The window clamps by Fava's TimeFilter: pre-window `open` directives are preserved
            as report context (with their real dates) and appear in every window, and `total` counts
            them — so a single-day journal still lists them. Use directiveTypes to ask for
            transactions alone. Relative words (day, week, month, quarter, year, fiscal_year,
            fiscal_quarter, alone or with +N/-N as in month-1) resolve against the server's date in
            UTC, which is the user's tomorrow in an evening west of UTC and their yesterday in a
            morning east of it. For the user's own period, pass explicit dates: 2026-12, 2026-12-04,
            2026-11-01 - 2026-11-30.
        limit (int | Unset):
        offset (int | Unset):
        include_source (GetApiGatewayV1LedgersOwnerNameJournalIncludeSource | Unset): Attach each
            entry's source as {path, lineno, text, sha256sum}: the text and checksum entry context
            returns, ready for the entry-source update and deletes. null where an entry has no
            editable source (a plugin's or a pad's copy, a managed price line). At most 200 entries
            per page with it.
        includeSource (GetApiGatewayV1LedgersOwnerNameJournalIncludeSource | Unset): Alias of
            include_source.
        directive_types (str | Unset): JSON-encoded directive kinds to include, e.g.
            ["Transaction"]: any of Transaction, Balance, Commodity, Close, Custom, Document, Event,
            Note, Open, Pad, Price, Query, in any case. Omitted, every kind is returned — including
            pre-window `open` directives, which the time clamp preserves as context in every window.
        transaction_subtypes (str | Unset): JSON-encoded transaction flag filter, e.g.
            ["cleared"]: narrows transactions only — other directive families pass through. Combine
            with directiveTypes to restrict the families returned.
        document_subtypes (str | Unset): JSON-encoded document subtype filter: narrows documents
            only — other directive families pass through. Combine with directiveTypes to restrict the
            families returned.
        custom_subtypes (str | Unset): JSON-encoded custom-directive subtype filter: narrows
            custom directives only — other families pass through. Combine with directiveTypes to
            restrict the families returned.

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
        include_source=include_source,
        includeSource=includeSource,
        directive_types=directive_types,
        transaction_subtypes=transaction_subtypes,
        document_subtypes=document_subtypes,
        custom_subtypes=custom_subtypes,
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
    include_source: GetApiGatewayV1LedgersOwnerNameJournalIncludeSource | Unset = UNSET,
    includeSource: GetApiGatewayV1LedgersOwnerNameJournalIncludeSource | Unset = UNSET,
    directive_types: str | Unset = UNSET,
    transaction_subtypes: str | Unset = UNSET,
    document_subtypes: str | Unset = UNSET,
    custom_subtypes: str | Unset = UNSET,
) -> Any | V1Error | None:
    """Read the journal with pagination and all subtype filters

     Read the journal with pagination and all subtype filters

    Args:
        owner (str): Ledger owner's username Example: alice.
        name (str): Ledger (repository) name Example: main-ledger.
        account (str | Unset):
        filter_ (str | Unset): Fava advanced-filter expression. `#tag` and `^link` match exactly;
            bare or "quoted" words match narration/payee (transactions) or comment (notes);
            `field:value` looks up `account` (posting accounts included), `tag`, `link`, `payee`,
            `narration`, `date`, or entry metadata. Words and values are case-insensitive regular
            expressions that match a substring: a backslash makes `. * + ? ( ) [ ] { } | ^ $ \\`
            literal (`payee:"SQ \\*COFFEE"`), and `^…$` matches the whole text. `field>100` compares
            amounts and bare `>100` posting units, both by absolute value (`<0` matches nothing);
            `any(...)`/`all(...)` test postings, so a tag, link or word, which tests the entry, goes
            outside them (`#trip any(account:Food)`); `-` negates, `,` is OR, juxtaposition is AND,
            parentheses group. Quote a value that starts with a digit or holds anything but letters,
            digits, `_` and `-`: `account:"Assets:Bank:Checking"`, `"AT&T"`, `date:"2026"`. Single
            quotes work too; a quoted value cannot contain its own quote mark.
        time (str | Unset): Fava time expression: a day (2026-09-05), month (2026-09), year, or
            range. The window clamps by Fava's TimeFilter: pre-window `open` directives are preserved
            as report context (with their real dates) and appear in every window, and `total` counts
            them — so a single-day journal still lists them. Use directiveTypes to ask for
            transactions alone. Relative words (day, week, month, quarter, year, fiscal_year,
            fiscal_quarter, alone or with +N/-N as in month-1) resolve against the server's date in
            UTC, which is the user's tomorrow in an evening west of UTC and their yesterday in a
            morning east of it. For the user's own period, pass explicit dates: 2026-12, 2026-12-04,
            2026-11-01 - 2026-11-30.
        limit (int | Unset):
        offset (int | Unset):
        include_source (GetApiGatewayV1LedgersOwnerNameJournalIncludeSource | Unset): Attach each
            entry's source as {path, lineno, text, sha256sum}: the text and checksum entry context
            returns, ready for the entry-source update and deletes. null where an entry has no
            editable source (a plugin's or a pad's copy, a managed price line). At most 200 entries
            per page with it.
        includeSource (GetApiGatewayV1LedgersOwnerNameJournalIncludeSource | Unset): Alias of
            include_source.
        directive_types (str | Unset): JSON-encoded directive kinds to include, e.g.
            ["Transaction"]: any of Transaction, Balance, Commodity, Close, Custom, Document, Event,
            Note, Open, Pad, Price, Query, in any case. Omitted, every kind is returned — including
            pre-window `open` directives, which the time clamp preserves as context in every window.
        transaction_subtypes (str | Unset): JSON-encoded transaction flag filter, e.g.
            ["cleared"]: narrows transactions only — other directive families pass through. Combine
            with directiveTypes to restrict the families returned.
        document_subtypes (str | Unset): JSON-encoded document subtype filter: narrows documents
            only — other directive families pass through. Combine with directiveTypes to restrict the
            families returned.
        custom_subtypes (str | Unset): JSON-encoded custom-directive subtype filter: narrows
            custom directives only — other families pass through. Combine with directiveTypes to
            restrict the families returned.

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
            include_source=include_source,
            includeSource=includeSource,
            directive_types=directive_types,
            transaction_subtypes=transaction_subtypes,
            document_subtypes=document_subtypes,
            custom_subtypes=custom_subtypes,
        )
    ).parsed
