from http import HTTPStatus
from typing import Any

import httpx

from ... import errors
from ...client import AuthenticatedClient, Client
from ...models.get_api_gateway_v1_social_repositories_order import GetApiGatewayV1SocialRepositoriesOrder
from ...models.get_api_gateway_v1_social_repositories_response_200 import GetApiGatewayV1SocialRepositoriesResponse200
from ...models.get_api_gateway_v1_social_repositories_sort import GetApiGatewayV1SocialRepositoriesSort
from ...models.v1_error import V1Error
from ...types import UNSET, Response, Unset


def _get_kwargs(
    *,
    username: str,
    q: str | Unset = UNSET,
    sort: GetApiGatewayV1SocialRepositoriesSort | Unset = UNSET,
    order: GetApiGatewayV1SocialRepositoriesOrder | Unset = UNSET,
    page: int | Unset = UNSET,
    limit: int | Unset = UNSET,
) -> dict[str, Any]:

    params: dict[str, Any] = {}

    params["username"] = username

    params["q"] = q

    json_sort: str | Unset = UNSET
    if not isinstance(sort, Unset):
        json_sort = sort.value

    params["sort"] = json_sort

    json_order: str | Unset = UNSET
    if not isinstance(order, Unset):
        json_order = order.value

    params["order"] = json_order

    params["page"] = page

    params["limit"] = limit

    params = {k: v for k, v in params.items() if v is not UNSET and v is not None}

    _kwargs: dict[str, Any] = {
        "method": "get",
        "url": "/api-gateway/v1/social/repositories",
        "params": params,
    }

    return _kwargs


def _parse_response(
    *, client: AuthenticatedClient | Client, response: httpx.Response
) -> GetApiGatewayV1SocialRepositoriesResponse200 | V1Error | None:
    if response.status_code == 200:
        response_200 = GetApiGatewayV1SocialRepositoriesResponse200.from_dict(response.json())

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
) -> Response[GetApiGatewayV1SocialRepositoriesResponse200 | V1Error]:
    return Response(
        status_code=HTTPStatus(response.status_code),
        content=response.content,
        headers=response.headers,
        parsed=_parse_response(client=client, response=response),
    )


def sync_detailed(
    *,
    client: AuthenticatedClient,
    username: str,
    q: str | Unset = UNSET,
    sort: GetApiGatewayV1SocialRepositoriesSort | Unset = UNSET,
    order: GetApiGatewayV1SocialRepositoriesOrder | Unset = UNSET,
    page: int | Unset = UNSET,
    limit: int | Unset = UNSET,
) -> Response[GetApiGatewayV1SocialRepositoriesResponse200 | V1Error]:
    """Read a page of a profile's ledgers

     One page of a profile's ledgers that the caller may see: the owner's own view with an account-wide
    credential includes their private ledgers; everyone else, and a credential pinned to one ledger,
    sees public ones. Searched, sorted and paged by the server; total counts every match. An unknown
    username is NOT_FOUND, and a failed read is an error rather than an empty page.

    Args:
        username (str): The profile's username
        q (str | Unset): Keep ledgers whose name or description contains this text, ignoring case
        sort (GetApiGatewayV1SocialRepositoriesSort | Unset): "updated" (the default) orders by
            last update; "name" orders by name
        order (GetApiGatewayV1SocialRepositoriesOrder | Unset): "asc" or "desc"; defaults to
            "desc" for updated (newest first) and "asc" for name (A–Z)
        page (int | Unset): 1-based page number; defaults to 1
        limit (int | Unset): Ledgers per page, 1 to 50; defaults to 20

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        Response[GetApiGatewayV1SocialRepositoriesResponse200 | V1Error]
    """

    kwargs = _get_kwargs(
        username=username,
        q=q,
        sort=sort,
        order=order,
        page=page,
        limit=limit,
    )

    response = client.get_httpx_client().request(
        **kwargs,
    )

    return _build_response(client=client, response=response)


def sync(
    *,
    client: AuthenticatedClient,
    username: str,
    q: str | Unset = UNSET,
    sort: GetApiGatewayV1SocialRepositoriesSort | Unset = UNSET,
    order: GetApiGatewayV1SocialRepositoriesOrder | Unset = UNSET,
    page: int | Unset = UNSET,
    limit: int | Unset = UNSET,
) -> GetApiGatewayV1SocialRepositoriesResponse200 | V1Error | None:
    """Read a page of a profile's ledgers

     One page of a profile's ledgers that the caller may see: the owner's own view with an account-wide
    credential includes their private ledgers; everyone else, and a credential pinned to one ledger,
    sees public ones. Searched, sorted and paged by the server; total counts every match. An unknown
    username is NOT_FOUND, and a failed read is an error rather than an empty page.

    Args:
        username (str): The profile's username
        q (str | Unset): Keep ledgers whose name or description contains this text, ignoring case
        sort (GetApiGatewayV1SocialRepositoriesSort | Unset): "updated" (the default) orders by
            last update; "name" orders by name
        order (GetApiGatewayV1SocialRepositoriesOrder | Unset): "asc" or "desc"; defaults to
            "desc" for updated (newest first) and "asc" for name (A–Z)
        page (int | Unset): 1-based page number; defaults to 1
        limit (int | Unset): Ledgers per page, 1 to 50; defaults to 20

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        GetApiGatewayV1SocialRepositoriesResponse200 | V1Error
    """

    return sync_detailed(
        client=client,
        username=username,
        q=q,
        sort=sort,
        order=order,
        page=page,
        limit=limit,
    ).parsed


async def asyncio_detailed(
    *,
    client: AuthenticatedClient,
    username: str,
    q: str | Unset = UNSET,
    sort: GetApiGatewayV1SocialRepositoriesSort | Unset = UNSET,
    order: GetApiGatewayV1SocialRepositoriesOrder | Unset = UNSET,
    page: int | Unset = UNSET,
    limit: int | Unset = UNSET,
) -> Response[GetApiGatewayV1SocialRepositoriesResponse200 | V1Error]:
    """Read a page of a profile's ledgers

     One page of a profile's ledgers that the caller may see: the owner's own view with an account-wide
    credential includes their private ledgers; everyone else, and a credential pinned to one ledger,
    sees public ones. Searched, sorted and paged by the server; total counts every match. An unknown
    username is NOT_FOUND, and a failed read is an error rather than an empty page.

    Args:
        username (str): The profile's username
        q (str | Unset): Keep ledgers whose name or description contains this text, ignoring case
        sort (GetApiGatewayV1SocialRepositoriesSort | Unset): "updated" (the default) orders by
            last update; "name" orders by name
        order (GetApiGatewayV1SocialRepositoriesOrder | Unset): "asc" or "desc"; defaults to
            "desc" for updated (newest first) and "asc" for name (A–Z)
        page (int | Unset): 1-based page number; defaults to 1
        limit (int | Unset): Ledgers per page, 1 to 50; defaults to 20

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        Response[GetApiGatewayV1SocialRepositoriesResponse200 | V1Error]
    """

    kwargs = _get_kwargs(
        username=username,
        q=q,
        sort=sort,
        order=order,
        page=page,
        limit=limit,
    )

    response = await client.get_async_httpx_client().request(**kwargs)

    return _build_response(client=client, response=response)


async def asyncio(
    *,
    client: AuthenticatedClient,
    username: str,
    q: str | Unset = UNSET,
    sort: GetApiGatewayV1SocialRepositoriesSort | Unset = UNSET,
    order: GetApiGatewayV1SocialRepositoriesOrder | Unset = UNSET,
    page: int | Unset = UNSET,
    limit: int | Unset = UNSET,
) -> GetApiGatewayV1SocialRepositoriesResponse200 | V1Error | None:
    """Read a page of a profile's ledgers

     One page of a profile's ledgers that the caller may see: the owner's own view with an account-wide
    credential includes their private ledgers; everyone else, and a credential pinned to one ledger,
    sees public ones. Searched, sorted and paged by the server; total counts every match. An unknown
    username is NOT_FOUND, and a failed read is an error rather than an empty page.

    Args:
        username (str): The profile's username
        q (str | Unset): Keep ledgers whose name or description contains this text, ignoring case
        sort (GetApiGatewayV1SocialRepositoriesSort | Unset): "updated" (the default) orders by
            last update; "name" orders by name
        order (GetApiGatewayV1SocialRepositoriesOrder | Unset): "asc" or "desc"; defaults to
            "desc" for updated (newest first) and "asc" for name (A–Z)
        page (int | Unset): 1-based page number; defaults to 1
        limit (int | Unset): Ledgers per page, 1 to 50; defaults to 20

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        GetApiGatewayV1SocialRepositoriesResponse200 | V1Error
    """

    return (
        await asyncio_detailed(
            client=client,
            username=username,
            q=q,
            sort=sort,
            order=order,
            page=page,
            limit=limit,
        )
    ).parsed
