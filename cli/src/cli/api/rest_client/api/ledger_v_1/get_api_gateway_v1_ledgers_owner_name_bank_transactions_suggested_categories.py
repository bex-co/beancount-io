from http import HTTPStatus
from typing import Any
from urllib.parse import quote

import httpx

from ... import errors
from ...client import AuthenticatedClient, Client
from ...models.bank_category_suggestion import BankCategorySuggestion
from ...models.v1_error import V1Error
from ...types import UNSET, Response, Unset


def _get_kwargs(
    owner: str,
    name: str,
    *,
    account_id: str | Unset = UNSET,
) -> dict[str, Any]:

    params: dict[str, Any] = {}

    params["accountId"] = account_id

    params = {k: v for k, v in params.items() if v is not UNSET and v is not None}

    _kwargs: dict[str, Any] = {
        "method": "get",
        "url": "/api-gateway/v1/ledgers/{owner}/{name}/bank-transactions/suggested-categories".format(
            owner=quote(str(owner), safe=""),
            name=quote(str(name), safe=""),
        ),
        "params": params,
    }

    return _kwargs


def _parse_response(
    *, client: AuthenticatedClient | Client, response: httpx.Response
) -> V1Error | list[BankCategorySuggestion] | None:
    if response.status_code == 200:
        response_200 = []
        _response_200 = response.json()
        for response_200_item_data in _response_200:
            response_200_item = BankCategorySuggestion.from_dict(response_200_item_data)

            response_200.append(response_200_item)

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


def _build_response(
    *, client: AuthenticatedClient | Client, response: httpx.Response
) -> Response[V1Error | list[BankCategorySuggestion]]:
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
    account_id: str | Unset = UNSET,
) -> Response[V1Error | list[BankCategorySuggestion]]:
    """Suggest a ledger account per unsynced transaction

     An AI guess at a ledger account for each staged transaction, chosen from the ledger's open accounts
    — what an importer should propose before asking. Each suggestion names its row's `transactionId`.
    The model reads at most 500 rows per call, and each call counts against the plan's AI allowance: a
    spent allowance is refused with `RESOURCE_LIMIT_REACHED`. Send `x-api-key` or `Authorization:
    Bearer`: the browser's sign-in cookie is refused with 403.

    Args:
        owner (str): Ledger owner's username Example: alice.
        name (str): Ledger (repository) name Example: main-ledger.
        account_id (str | Unset): Restrict to one bank account, by its `id` (pacc_…), not its
            Plaid `accountId`

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        Response[V1Error | list[BankCategorySuggestion]]
    """

    kwargs = _get_kwargs(
        owner=owner,
        name=name,
        account_id=account_id,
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
    account_id: str | Unset = UNSET,
) -> V1Error | list[BankCategorySuggestion] | None:
    """Suggest a ledger account per unsynced transaction

     An AI guess at a ledger account for each staged transaction, chosen from the ledger's open accounts
    — what an importer should propose before asking. Each suggestion names its row's `transactionId`.
    The model reads at most 500 rows per call, and each call counts against the plan's AI allowance: a
    spent allowance is refused with `RESOURCE_LIMIT_REACHED`. Send `x-api-key` or `Authorization:
    Bearer`: the browser's sign-in cookie is refused with 403.

    Args:
        owner (str): Ledger owner's username Example: alice.
        name (str): Ledger (repository) name Example: main-ledger.
        account_id (str | Unset): Restrict to one bank account, by its `id` (pacc_…), not its
            Plaid `accountId`

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        V1Error | list[BankCategorySuggestion]
    """

    return sync_detailed(
        owner=owner,
        name=name,
        client=client,
        account_id=account_id,
    ).parsed


async def asyncio_detailed(
    owner: str,
    name: str,
    *,
    client: AuthenticatedClient,
    account_id: str | Unset = UNSET,
) -> Response[V1Error | list[BankCategorySuggestion]]:
    """Suggest a ledger account per unsynced transaction

     An AI guess at a ledger account for each staged transaction, chosen from the ledger's open accounts
    — what an importer should propose before asking. Each suggestion names its row's `transactionId`.
    The model reads at most 500 rows per call, and each call counts against the plan's AI allowance: a
    spent allowance is refused with `RESOURCE_LIMIT_REACHED`. Send `x-api-key` or `Authorization:
    Bearer`: the browser's sign-in cookie is refused with 403.

    Args:
        owner (str): Ledger owner's username Example: alice.
        name (str): Ledger (repository) name Example: main-ledger.
        account_id (str | Unset): Restrict to one bank account, by its `id` (pacc_…), not its
            Plaid `accountId`

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        Response[V1Error | list[BankCategorySuggestion]]
    """

    kwargs = _get_kwargs(
        owner=owner,
        name=name,
        account_id=account_id,
    )

    response = await client.get_async_httpx_client().request(**kwargs)

    return _build_response(client=client, response=response)


async def asyncio(
    owner: str,
    name: str,
    *,
    client: AuthenticatedClient,
    account_id: str | Unset = UNSET,
) -> V1Error | list[BankCategorySuggestion] | None:
    """Suggest a ledger account per unsynced transaction

     An AI guess at a ledger account for each staged transaction, chosen from the ledger's open accounts
    — what an importer should propose before asking. Each suggestion names its row's `transactionId`.
    The model reads at most 500 rows per call, and each call counts against the plan's AI allowance: a
    spent allowance is refused with `RESOURCE_LIMIT_REACHED`. Send `x-api-key` or `Authorization:
    Bearer`: the browser's sign-in cookie is refused with 403.

    Args:
        owner (str): Ledger owner's username Example: alice.
        name (str): Ledger (repository) name Example: main-ledger.
        account_id (str | Unset): Restrict to one bank account, by its `id` (pacc_…), not its
            Plaid `accountId`

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        V1Error | list[BankCategorySuggestion]
    """

    return (
        await asyncio_detailed(
            owner=owner,
            name=name,
            client=client,
            account_id=account_id,
        )
    ).parsed
