from http import HTTPStatus
from typing import Any

import httpx

from ... import errors
from ...client import AuthenticatedClient, Client
from ...models.post_api_gateway_v1_public_keys_body import PostApiGatewayV1PublicKeysBody
from ...models.post_api_gateway_v1_public_keys_response_200 import PostApiGatewayV1PublicKeysResponse200
from ...models.v1_error import V1Error
from ...types import UNSET, Response, Unset


def _get_kwargs(
    *,
    body: PostApiGatewayV1PublicKeysBody | Unset = UNSET,
) -> dict[str, Any]:
    headers: dict[str, Any] = {}

    _kwargs: dict[str, Any] = {
        "method": "post",
        "url": "/api-gateway/v1/public-keys",
    }

    if not isinstance(body, Unset):
        _kwargs["json"] = body.to_dict()

    headers["Content-Type"] = "application/json"

    _kwargs["headers"] = headers
    return _kwargs


def _parse_response(
    *, client: AuthenticatedClient | Client, response: httpx.Response
) -> PostApiGatewayV1PublicKeysResponse200 | V1Error | None:
    if response.status_code == 200:
        response_200 = PostApiGatewayV1PublicKeysResponse200.from_dict(response.json())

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
) -> Response[PostApiGatewayV1PublicKeysResponse200 | V1Error]:
    return Response(
        status_code=HTTPStatus(response.status_code),
        content=response.content,
        headers=response.headers,
        parsed=_parse_response(client=client, response=response),
    )


def sync_detailed(
    *,
    client: AuthenticatedClient,
    body: PostApiGatewayV1PublicKeysBody | Unset = UNSET,
) -> Response[PostApiGatewayV1PublicKeysResponse200 | V1Error]:
    """Create an SSH public key for the caller

     Administrative account operation; a credential pinned to one ledger, or a CLI sign-in, gets 403: add
    keys from a browser. Key format and uniqueness are checked by the repository service. Every SSH key
    can push to the ledgers its owner can write: readOnly defaults to false, and readOnly: true is
    refused with 400 BAD_USER_INPUT. For read-only access, use a ledger.read API key over HTTPS.

    Args:
        body (PostApiGatewayV1PublicKeysBody | Unset):

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        Response[PostApiGatewayV1PublicKeysResponse200 | V1Error]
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
    body: PostApiGatewayV1PublicKeysBody | Unset = UNSET,
) -> PostApiGatewayV1PublicKeysResponse200 | V1Error | None:
    """Create an SSH public key for the caller

     Administrative account operation; a credential pinned to one ledger, or a CLI sign-in, gets 403: add
    keys from a browser. Key format and uniqueness are checked by the repository service. Every SSH key
    can push to the ledgers its owner can write: readOnly defaults to false, and readOnly: true is
    refused with 400 BAD_USER_INPUT. For read-only access, use a ledger.read API key over HTTPS.

    Args:
        body (PostApiGatewayV1PublicKeysBody | Unset):

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        PostApiGatewayV1PublicKeysResponse200 | V1Error
    """

    return sync_detailed(
        client=client,
        body=body,
    ).parsed


async def asyncio_detailed(
    *,
    client: AuthenticatedClient,
    body: PostApiGatewayV1PublicKeysBody | Unset = UNSET,
) -> Response[PostApiGatewayV1PublicKeysResponse200 | V1Error]:
    """Create an SSH public key for the caller

     Administrative account operation; a credential pinned to one ledger, or a CLI sign-in, gets 403: add
    keys from a browser. Key format and uniqueness are checked by the repository service. Every SSH key
    can push to the ledgers its owner can write: readOnly defaults to false, and readOnly: true is
    refused with 400 BAD_USER_INPUT. For read-only access, use a ledger.read API key over HTTPS.

    Args:
        body (PostApiGatewayV1PublicKeysBody | Unset):

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        Response[PostApiGatewayV1PublicKeysResponse200 | V1Error]
    """

    kwargs = _get_kwargs(
        body=body,
    )

    response = await client.get_async_httpx_client().request(**kwargs)

    return _build_response(client=client, response=response)


async def asyncio(
    *,
    client: AuthenticatedClient,
    body: PostApiGatewayV1PublicKeysBody | Unset = UNSET,
) -> PostApiGatewayV1PublicKeysResponse200 | V1Error | None:
    """Create an SSH public key for the caller

     Administrative account operation; a credential pinned to one ledger, or a CLI sign-in, gets 403: add
    keys from a browser. Key format and uniqueness are checked by the repository service. Every SSH key
    can push to the ledgers its owner can write: readOnly defaults to false, and readOnly: true is
    refused with 400 BAD_USER_INPUT. For read-only access, use a ledger.read API key over HTTPS.

    Args:
        body (PostApiGatewayV1PublicKeysBody | Unset):

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        PostApiGatewayV1PublicKeysResponse200 | V1Error
    """

    return (
        await asyncio_detailed(
            client=client,
            body=body,
        )
    ).parsed
