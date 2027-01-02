from __future__ import annotations

from collections.abc import Mapping
from typing import Any, TypeVar

from attrs import define as _attrs_define

from ..types import UNSET, Unset

T = TypeVar("T", bound="PostApiGatewayV1LedgersOwnerNameEntrySourceDeleteManyResponse200NewErrorsItem")


@_attrs_define
class PostApiGatewayV1LedgersOwnerNameEntrySourceDeleteManyResponse200NewErrorsItem:
    """
    Attributes:
        message (str):
        source (str | Unset):
        code (str | Unset):
        hint (str | Unset): What to do about the error, where the ledger can tell, such as the date for a statement's
            closing balance.
    """

    message: str
    source: str | Unset = UNSET
    code: str | Unset = UNSET
    hint: str | Unset = UNSET

    def to_dict(self) -> dict[str, Any]:
        message = self.message

        source = self.source

        code = self.code

        hint = self.hint

        field_dict: dict[str, Any] = {}

        field_dict.update(
            {
                "message": message,
            }
        )
        if source is not UNSET:
            field_dict["source"] = source
        if code is not UNSET:
            field_dict["code"] = code
        if hint is not UNSET:
            field_dict["hint"] = hint

        return field_dict

    @classmethod
    def from_dict(cls: type[T], src_dict: Mapping[str, Any]) -> T:
        d = dict(src_dict)
        message = d.pop("message")

        source = d.pop("source", UNSET)

        code = d.pop("code", UNSET)

        hint = d.pop("hint", UNSET)

        post_api_gateway_v1_ledgers_owner_name_entry_source_delete_many_response_200_new_errors_item = cls(
            message=message,
            source=source,
            code=code,
            hint=hint,
        )

        return post_api_gateway_v1_ledgers_owner_name_entry_source_delete_many_response_200_new_errors_item
