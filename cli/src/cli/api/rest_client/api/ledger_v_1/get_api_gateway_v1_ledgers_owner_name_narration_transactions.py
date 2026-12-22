from http import HTTPStatus
from typing import Any
from urllib.parse import quote

import httpx

from ... import errors
from ...client import AuthenticatedClient, Client
from ...models.v1_error import V1Error
from ...types import UNSET, Response


def _get_kwargs(
    owner: str,
    name: str,
    *,
    narration: str,
) -> dict[str, Any]:

    params: dict[str, Any] = {}

    params["narration"] = narration

    params = {k: v for k, v in params.items() if v is not UNSET and v is not None}

    _kwargs: dict[str, Any] = {
        "method": "get",
        "url": "/api-gateway/v1/ledgers/{owner}/{name}/narration-transactions".format(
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
    narration: str,
) -> Response[Any | V1Error]:
    """Get a narration's most recent transaction

     The single most recent transaction recorded against this narration string, or null if there is none.
    Fava's autocomplete lookup, with the same posting fields as payee-transactions. An explicit empty
    narration is valid. In MCP, read `beancount://{owner}/{name}/narration-transactions?narration=` for
    empty text. Nonempty values also support the existing path alias
    `beancount://{owner}/{name}/narration-transactions/{narration}`; percent-encode the value once.

    Args:
        owner (str): Ledger owner's username Example: alice.
        name (str): Ledger (repository) name Example: main-ledger.
        narration (str): The exact narration to look up. Supply it explicitly; an empty string is
            valid.

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        Response[Any | V1Error]
    """

    kwargs = _get_kwargs(
        owner=owner,
        name=name,
        narration=narration,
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
    narration: str,
) -> Any | V1Error | None:
    """Get a narration's most recent transaction

     The single most recent transaction recorded against this narration string, or null if there is none.
    Fava's autocomplete lookup, with the same posting fields as payee-transactions. An explicit empty
    narration is valid. In MCP, read `beancount://{owner}/{name}/narration-transactions?narration=` for
    empty text. Nonempty values also support the existing path alias
    `beancount://{owner}/{name}/narration-transactions/{narration}`; percent-encode the value once.

    Args:
        owner (str): Ledger owner's username Example: alice.
        name (str): Ledger (repository) name Example: main-ledger.
        narration (str): The exact narration to look up. Supply it explicitly; an empty string is
            valid.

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
        narration=narration,
    ).parsed


async def asyncio_detailed(
    owner: str,
    name: str,
    *,
    client: AuthenticatedClient,
    narration: str,
) -> Response[Any | V1Error]:
    """Get a narration's most recent transaction

     The single most recent transaction recorded against this narration string, or null if there is none.
    Fava's autocomplete lookup, with the same posting fields as payee-transactions. An explicit empty
    narration is valid. In MCP, read `beancount://{owner}/{name}/narration-transactions?narration=` for
    empty text. Nonempty values also support the existing path alias
    `beancount://{owner}/{name}/narration-transactions/{narration}`; percent-encode the value once.

    Args:
        owner (str): Ledger owner's username Example: alice.
        name (str): Ledger (repository) name Example: main-ledger.
        narration (str): The exact narration to look up. Supply it explicitly; an empty string is
            valid.

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        Response[Any | V1Error]
    """

    kwargs = _get_kwargs(
        owner=owner,
        name=name,
        narration=narration,
    )

    response = await client.get_async_httpx_client().request(**kwargs)

    return _build_response(client=client, response=response)


async def asyncio(
    owner: str,
    name: str,
    *,
    client: AuthenticatedClient,
    narration: str,
) -> Any | V1Error | None:
    """Get a narration's most recent transaction

     The single most recent transaction recorded against this narration string, or null if there is none.
    Fava's autocomplete lookup, with the same posting fields as payee-transactions. An explicit empty
    narration is valid. In MCP, read `beancount://{owner}/{name}/narration-transactions?narration=` for
    empty text. Nonempty values also support the existing path alias
    `beancount://{owner}/{name}/narration-transactions/{narration}`; percent-encode the value once.

    Args:
        owner (str): Ledger owner's username Example: alice.
        name (str): Ledger (repository) name Example: main-ledger.
        narration (str): The exact narration to look up. Supply it explicitly; an empty string is
            valid.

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
            narration=narration,
        )
    ).parsed
