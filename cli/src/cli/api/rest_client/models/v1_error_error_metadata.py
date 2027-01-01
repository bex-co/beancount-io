from __future__ import annotations

from collections.abc import Mapping
from typing import Any, TypeVar

from attrs import define as _attrs_define
from attrs import field as _attrs_field

T = TypeVar("T", bound="V1ErrorErrorMetadata")


@_attrs_define
class V1ErrorErrorMetadata:
    """Facts about this refusal. A limit a plan sets carries `limitOwner`: `REQUESTER` for the caller's own plan,
    `LEDGER_OWNER` for the ledger owner's. A limit no plan sets has none. A `CONFLICT` that says which conflict it is
    carries `reasonCode`; a repeat of a `requestId` whose first attempt is still running carries `reasonCode:
    REQUEST_IN_PROGRESS` and `requestInProgress: true`, so repeat the same call with the same `requestId`. A
    `SERVICE_UNAVAILABLE` with `reasonCode: WRITE_UNCONFIRMED` is a write whose answer was lost: it may have been made,
    and `hint` says whether the same call can be sent again.

    """

    additional_properties: dict[str, Any] = _attrs_field(init=False, factory=dict)

    def to_dict(self) -> dict[str, Any]:

        field_dict: dict[str, Any] = {}
        field_dict.update(self.additional_properties)

        return field_dict

    @classmethod
    def from_dict(cls: type[T], src_dict: Mapping[str, Any]) -> T:
        d = dict(src_dict)
        v1_error_error_metadata = cls()

        v1_error_error_metadata.additional_properties = d
        return v1_error_error_metadata

    @property
    def additional_keys(self) -> list[str]:
        return list(self.additional_properties.keys())

    def __getitem__(self, key: str) -> Any:
        return self.additional_properties[key]

    def __setitem__(self, key: str, value: Any) -> None:
        self.additional_properties[key] = value

    def __delitem__(self, key: str) -> None:
        del self.additional_properties[key]

    def __contains__(self, key: str) -> bool:
        return key in self.additional_properties
