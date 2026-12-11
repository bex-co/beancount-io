from http import HTTPStatus
from typing import Any
from urllib.parse import quote

import httpx

from ... import errors
from ...client import AuthenticatedClient, Client
from ...models.v1_error import V1Error
from ...types import Response


def _get_kwargs(
    owner: str,
    name: str,
) -> dict[str, Any]:

    _kwargs: dict[str, Any] = {
        "method": "get",
        "url": "/api-gateway/v1/ledgers/{owner}/{name}/size".format(
            owner=quote(str(owner), safe=""),
            name=quote(str(name), safe=""),
        ),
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
) -> Response[Any | V1Error]:
    """Read the ledger's size against its owner's size limit

     `bytes`: the uncompressed bytes of every file in the ledger's main tree, ledger files and attached
    documents alike, which is what the size limit measures; `sha`: the commit measured; `maxRepoSizeKb`:
    the ledger owner's limit in KB (1 MB = 1024 KB), -1 for unlimited, and null to a caller who cannot
    write to the ledger, since the limit names the owner's plan. A write that would leave the ledger
    above the limit and larger than before is refused with RESOURCE_LIMIT_REACHED; deleting files or
    entries always works. Each field is null when it cannot be known right now.

    Args:
        owner (str): Ledger owner's username Example: alice.
        name (str): Ledger (repository) name Example: main-ledger.

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        Response[Any | V1Error]
    """

    kwargs = _get_kwargs(
        owner=owner,
        name=name,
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
) -> Any | V1Error | None:
    """Read the ledger's size against its owner's size limit

     `bytes`: the uncompressed bytes of every file in the ledger's main tree, ledger files and attached
    documents alike, which is what the size limit measures; `sha`: the commit measured; `maxRepoSizeKb`:
    the ledger owner's limit in KB (1 MB = 1024 KB), -1 for unlimited, and null to a caller who cannot
    write to the ledger, since the limit names the owner's plan. A write that would leave the ledger
    above the limit and larger than before is refused with RESOURCE_LIMIT_REACHED; deleting files or
    entries always works. Each field is null when it cannot be known right now.

    Args:
        owner (str): Ledger owner's username Example: alice.
        name (str): Ledger (repository) name Example: main-ledger.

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
    ).parsed


async def asyncio_detailed(
    owner: str,
    name: str,
    *,
    client: AuthenticatedClient,
) -> Response[Any | V1Error]:
    """Read the ledger's size against its owner's size limit

     `bytes`: the uncompressed bytes of every file in the ledger's main tree, ledger files and attached
    documents alike, which is what the size limit measures; `sha`: the commit measured; `maxRepoSizeKb`:
    the ledger owner's limit in KB (1 MB = 1024 KB), -1 for unlimited, and null to a caller who cannot
    write to the ledger, since the limit names the owner's plan. A write that would leave the ledger
    above the limit and larger than before is refused with RESOURCE_LIMIT_REACHED; deleting files or
    entries always works. Each field is null when it cannot be known right now.

    Args:
        owner (str): Ledger owner's username Example: alice.
        name (str): Ledger (repository) name Example: main-ledger.

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        Response[Any | V1Error]
    """

    kwargs = _get_kwargs(
        owner=owner,
        name=name,
    )

    response = await client.get_async_httpx_client().request(**kwargs)

    return _build_response(client=client, response=response)


async def asyncio(
    owner: str,
    name: str,
    *,
    client: AuthenticatedClient,
) -> Any | V1Error | None:
    """Read the ledger's size against its owner's size limit

     `bytes`: the uncompressed bytes of every file in the ledger's main tree, ledger files and attached
    documents alike, which is what the size limit measures; `sha`: the commit measured; `maxRepoSizeKb`:
    the ledger owner's limit in KB (1 MB = 1024 KB), -1 for unlimited, and null to a caller who cannot
    write to the ledger, since the limit names the owner's plan. A write that would leave the ledger
    above the limit and larger than before is refused with RESOURCE_LIMIT_REACHED; deleting files or
    entries always works. Each field is null when it cannot be known right now.

    Args:
        owner (str): Ledger owner's username Example: alice.
        name (str): Ledger (repository) name Example: main-ledger.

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
        )
    ).parsed
