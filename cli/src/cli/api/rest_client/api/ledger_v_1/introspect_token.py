from http import HTTPStatus
from typing import Any

import httpx

from ... import errors
from ...client import AuthenticatedClient, Client
from ...models.introspection import Introspection
from ...models.introspection_request import IntrospectionRequest
from ...models.v1_error import V1Error
from ...types import UNSET, Response, Unset


def _get_kwargs(
    *,
    body: IntrospectionRequest | Unset = UNSET,
) -> dict[str, Any]:
    headers: dict[str, Any] = {}

    _kwargs: dict[str, Any] = {
        "method": "post",
        "url": "/api-gateway/v1/token/introspect",
    }

    if not isinstance(body, Unset):
        _kwargs["json"] = body.to_dict()

    headers["Content-Type"] = "application/json"

    _kwargs["headers"] = headers
    return _kwargs


def _parse_response(
    *, client: AuthenticatedClient | Client, response: httpx.Response
) -> Introspection | V1Error | None:
    if response.status_code == 200:
        response_200 = Introspection.from_dict(response.json())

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
) -> Response[Introspection | V1Error]:
    return Response(
        status_code=HTTPStatus(response.status_code),
        content=response.content,
        headers=response.headers,
        parsed=_parse_response(client=client, response=response),
    )


def sync_detailed(
    *,
    client: AuthenticatedClient,
    body: IntrospectionRequest | Unset = UNSET,
) -> Response[Introspection | V1Error]:
    """Check whether a credential is live

     Reports whether a token is currently usable, for OAuth access tokens (application API and MCP
    alike), `bcio_` API keys, and session tokens — including whether it has been revoked, which offline
    signature checking cannot tell you: an OAuth access token reads inactive as soon as its grant is
    revoked, exactly when the APIs stop accepting it. You may introspect your own credentials; a token
    belonging to anyone else reads as inactive, exactly as an invalid one does. Requires its own
    credential: this endpoint is never anonymous.

    Args:
        body (IntrospectionRequest | Unset): The credential whose status you want

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        Response[Introspection | V1Error]
    """

    kwargs = _get_kwargs(
        body=body,
    )

    response = client.get_httpx_client().request(
        **kwargs,
    )

    return _build_response(client=client, response=response)


def sync(
    *,
    client: AuthenticatedClient,
    body: IntrospectionRequest | Unset = UNSET,
) -> Introspection | V1Error | None:
    """Check whether a credential is live

     Reports whether a token is currently usable, for OAuth access tokens (application API and MCP
    alike), `bcio_` API keys, and session tokens — including whether it has been revoked, which offline
    signature checking cannot tell you: an OAuth access token reads inactive as soon as its grant is
    revoked, exactly when the APIs stop accepting it. You may introspect your own credentials; a token
    belonging to anyone else reads as inactive, exactly as an invalid one does. Requires its own
    credential: this endpoint is never anonymous.

    Args:
        body (IntrospectionRequest | Unset): The credential whose status you want

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        Introspection | V1Error
    """

    return sync_detailed(
        client=client,
        body=body,
    ).parsed


async def asyncio_detailed(
    *,
    client: AuthenticatedClient,
    body: IntrospectionRequest | Unset = UNSET,
) -> Response[Introspection | V1Error]:
    """Check whether a credential is live

     Reports whether a token is currently usable, for OAuth access tokens (application API and MCP
    alike), `bcio_` API keys, and session tokens — including whether it has been revoked, which offline
    signature checking cannot tell you: an OAuth access token reads inactive as soon as its grant is
    revoked, exactly when the APIs stop accepting it. You may introspect your own credentials; a token
    belonging to anyone else reads as inactive, exactly as an invalid one does. Requires its own
    credential: this endpoint is never anonymous.

    Args:
        body (IntrospectionRequest | Unset): The credential whose status you want

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        Response[Introspection | V1Error]
    """

    kwargs = _get_kwargs(
        body=body,
    )

    response = await client.get_async_httpx_client().request(**kwargs)

    return _build_response(client=client, response=response)


async def asyncio(
    *,
    client: AuthenticatedClient,
    body: IntrospectionRequest | Unset = UNSET,
) -> Introspection | V1Error | None:
    """Check whether a credential is live

     Reports whether a token is currently usable, for OAuth access tokens (application API and MCP
    alike), `bcio_` API keys, and session tokens — including whether it has been revoked, which offline
    signature checking cannot tell you: an OAuth access token reads inactive as soon as its grant is
    revoked, exactly when the APIs stop accepting it. You may introspect your own credentials; a token
    belonging to anyone else reads as inactive, exactly as an invalid one does. Requires its own
    credential: this endpoint is never anonymous.

    Args:
        body (IntrospectionRequest | Unset): The credential whose status you want

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        Introspection | V1Error
    """

    return (
        await asyncio_detailed(
            client=client,
            body=body,
        )
    ).parsed
