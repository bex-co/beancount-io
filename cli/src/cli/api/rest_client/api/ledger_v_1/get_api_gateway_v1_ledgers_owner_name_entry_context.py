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
    entryHash: str | Unset = UNSET,
    entry_hash: str | Unset = UNSET,
) -> dict[str, Any]:

    params: dict[str, Any] = {}

    params["entryHash"] = entryHash

    params["entry_hash"] = entry_hash

    params = {k: v for k, v in params.items() if v is not UNSET and v is not None}

    _kwargs: dict[str, Any] = {
        "method": "get",
        "url": "/api-gateway/v1/ledgers/{owner}/{name}/entry-context".format(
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
    entryHash: str | Unset = UNSET,
    entry_hash: str | Unset = UNSET,
) -> Response[Any | V1Error]:
    """Get the source context around one entry

     The ledger text surrounding a directive, addressed by its hash — what to read before editing it. A
    result with `generated_from` is a copy a plugin or a pad generated from that source entry: it shares
    the source's slice and sha256sum, so editing or deleting it would change the source and every other
    copy. A result with `document_file` is a document the ledger's `option "documents"` folder supplies,
    named by its repository path: it has no line in the ledger, so `slice` and `sha256sum` are empty and
    an edit or delete of its source is refused (`OPERATION_NOT_ALLOWED`); rename, move or delete that
    file instead. An entry with `not_booked: true` is a transaction the ledger could not book (for
    example a sale with no matching lot): it is listed so it can be opened and fixed, but no balance
    counts it.

    Args:
        owner (str): Ledger owner's username Example: alice.
        name (str): Ledger (repository) name Example: main-ledger.
        entryHash (str | Unset): The entry's hash
        entry_hash (str | Unset): Alias of entryHash, as list output spells it.

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        Response[Any | V1Error]
    """

    kwargs = _get_kwargs(
        owner=owner,
        name=name,
        entryHash=entryHash,
        entry_hash=entry_hash,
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
    entryHash: str | Unset = UNSET,
    entry_hash: str | Unset = UNSET,
) -> Any | V1Error | None:
    """Get the source context around one entry

     The ledger text surrounding a directive, addressed by its hash — what to read before editing it. A
    result with `generated_from` is a copy a plugin or a pad generated from that source entry: it shares
    the source's slice and sha256sum, so editing or deleting it would change the source and every other
    copy. A result with `document_file` is a document the ledger's `option "documents"` folder supplies,
    named by its repository path: it has no line in the ledger, so `slice` and `sha256sum` are empty and
    an edit or delete of its source is refused (`OPERATION_NOT_ALLOWED`); rename, move or delete that
    file instead. An entry with `not_booked: true` is a transaction the ledger could not book (for
    example a sale with no matching lot): it is listed so it can be opened and fixed, but no balance
    counts it.

    Args:
        owner (str): Ledger owner's username Example: alice.
        name (str): Ledger (repository) name Example: main-ledger.
        entryHash (str | Unset): The entry's hash
        entry_hash (str | Unset): Alias of entryHash, as list output spells it.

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
        entryHash=entryHash,
        entry_hash=entry_hash,
    ).parsed


async def asyncio_detailed(
    owner: str,
    name: str,
    *,
    client: AuthenticatedClient,
    entryHash: str | Unset = UNSET,
    entry_hash: str | Unset = UNSET,
) -> Response[Any | V1Error]:
    """Get the source context around one entry

     The ledger text surrounding a directive, addressed by its hash — what to read before editing it. A
    result with `generated_from` is a copy a plugin or a pad generated from that source entry: it shares
    the source's slice and sha256sum, so editing or deleting it would change the source and every other
    copy. A result with `document_file` is a document the ledger's `option "documents"` folder supplies,
    named by its repository path: it has no line in the ledger, so `slice` and `sha256sum` are empty and
    an edit or delete of its source is refused (`OPERATION_NOT_ALLOWED`); rename, move or delete that
    file instead. An entry with `not_booked: true` is a transaction the ledger could not book (for
    example a sale with no matching lot): it is listed so it can be opened and fixed, but no balance
    counts it.

    Args:
        owner (str): Ledger owner's username Example: alice.
        name (str): Ledger (repository) name Example: main-ledger.
        entryHash (str | Unset): The entry's hash
        entry_hash (str | Unset): Alias of entryHash, as list output spells it.

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        Response[Any | V1Error]
    """

    kwargs = _get_kwargs(
        owner=owner,
        name=name,
        entryHash=entryHash,
        entry_hash=entry_hash,
    )

    response = await client.get_async_httpx_client().request(**kwargs)

    return _build_response(client=client, response=response)


async def asyncio(
    owner: str,
    name: str,
    *,
    client: AuthenticatedClient,
    entryHash: str | Unset = UNSET,
    entry_hash: str | Unset = UNSET,
) -> Any | V1Error | None:
    """Get the source context around one entry

     The ledger text surrounding a directive, addressed by its hash — what to read before editing it. A
    result with `generated_from` is a copy a plugin or a pad generated from that source entry: it shares
    the source's slice and sha256sum, so editing or deleting it would change the source and every other
    copy. A result with `document_file` is a document the ledger's `option "documents"` folder supplies,
    named by its repository path: it has no line in the ledger, so `slice` and `sha256sum` are empty and
    an edit or delete of its source is refused (`OPERATION_NOT_ALLOWED`); rename, move or delete that
    file instead. An entry with `not_booked: true` is a transaction the ledger could not book (for
    example a sale with no matching lot): it is listed so it can be opened and fixed, but no balance
    counts it.

    Args:
        owner (str): Ledger owner's username Example: alice.
        name (str): Ledger (repository) name Example: main-ledger.
        entryHash (str | Unset): The entry's hash
        entry_hash (str | Unset): Alias of entryHash, as list output spells it.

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
            entryHash=entryHash,
            entry_hash=entry_hash,
        )
    ).parsed
