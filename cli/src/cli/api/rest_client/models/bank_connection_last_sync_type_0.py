from __future__ import annotations

from collections.abc import Mapping
from typing import Any, TypeVar, cast

from attrs import define as _attrs_define
from attrs import field as _attrs_field

T = TypeVar("T", bound="BankConnectionLastSyncType0")


@_attrs_define
class BankConnectionLastSyncType0:
    """The connection's newest sync; null when it has never synced

    Attributes:
        status (str): `success`, `partial`, or `failed`
        timestamp (str): When the sync completed, or when it started for a sync logged without a completion time
        transactions_added (int):
        error_message (None | str):
    """

    status: str
    timestamp: str
    transactions_added: int
    error_message: None | str
    additional_properties: dict[str, Any] = _attrs_field(init=False, factory=dict)

    def to_dict(self) -> dict[str, Any]:
        status = self.status

        timestamp = self.timestamp

        transactions_added = self.transactions_added

        error_message: None | str
        error_message = self.error_message

        field_dict: dict[str, Any] = {}
        field_dict.update(self.additional_properties)
        field_dict.update(
            {
                "status": status,
                "timestamp": timestamp,
                "transactionsAdded": transactions_added,
                "errorMessage": error_message,
            }
        )

        return field_dict

    @classmethod
    def from_dict(cls: type[T], src_dict: Mapping[str, Any]) -> T:
        d = dict(src_dict)
        status = d.pop("status")

        timestamp = d.pop("timestamp")

        transactions_added = d.pop("transactionsAdded")

        def _parse_error_message(data: object) -> None | str:
            if data is None:
                return data
            return cast(None | str, data)

        error_message = _parse_error_message(d.pop("errorMessage"))

        bank_connection_last_sync_type_0 = cls(
            status=status,
            timestamp=timestamp,
            transactions_added=transactions_added,
            error_message=error_message,
        )

        bank_connection_last_sync_type_0.additional_properties = d
        return bank_connection_last_sync_type_0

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
