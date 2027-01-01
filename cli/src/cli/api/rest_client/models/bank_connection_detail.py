from __future__ import annotations

from collections.abc import Mapping
from typing import TYPE_CHECKING, Any, TypeVar, cast

from attrs import define as _attrs_define
from attrs import field as _attrs_field

from ..types import UNSET, Unset

if TYPE_CHECKING:
    from ..models.bank_connection_last_sync_type_0 import BankConnectionLastSyncType0


T = TypeVar("T", bound="BankConnectionDetail")


@_attrs_define
class BankConnectionDetail:
    """
    Attributes:
        id (str): The connection's own id (pitm_…), which the bank routes take
        item_id (str): Plaid's item id
        institution_id (str):
        institution_name (str):
        status (str): `active`, `requires_reauth`, or `disabled`
        last_sync (BankConnectionLastSyncType0 | None): The connection's newest sync; null when it has never synced
        created_at (str):
        updated_at (str):
        error_code (str | Unset):
        error_message (str | Unset):
        waiting_transactions (int | Unset): Staged transactions that still wait for review; disconnecting the bank
            deletes them. Absent when they could not be counted.
        also_connected_to (list[str] | Unset): Your other ledgers with the same bank, as owner/name: disconnecting it
            here may stop it there too. Only those that you can read; absent when that is not known, as for a credential
            limited to one ledger.
    """

    id: str
    item_id: str
    institution_id: str
    institution_name: str
    status: str
    last_sync: BankConnectionLastSyncType0 | None
    created_at: str
    updated_at: str
    error_code: str | Unset = UNSET
    error_message: str | Unset = UNSET
    waiting_transactions: int | Unset = UNSET
    also_connected_to: list[str] | Unset = UNSET
    additional_properties: dict[str, Any] = _attrs_field(init=False, factory=dict)

    def to_dict(self) -> dict[str, Any]:
        from ..models.bank_connection_last_sync_type_0 import BankConnectionLastSyncType0  # noqa: PLC0415

        id = self.id

        item_id = self.item_id

        institution_id = self.institution_id

        institution_name = self.institution_name

        status = self.status

        last_sync: dict[str, Any] | None
        if isinstance(self.last_sync, BankConnectionLastSyncType0):
            last_sync = self.last_sync.to_dict()
        else:
            last_sync = self.last_sync

        created_at = self.created_at

        updated_at = self.updated_at

        error_code = self.error_code

        error_message = self.error_message

        waiting_transactions = self.waiting_transactions

        also_connected_to: list[str] | Unset = UNSET
        if not isinstance(self.also_connected_to, Unset):
            also_connected_to = self.also_connected_to

        field_dict: dict[str, Any] = {}
        field_dict.update(self.additional_properties)
        field_dict.update(
            {
                "id": id,
                "itemId": item_id,
                "institutionId": institution_id,
                "institutionName": institution_name,
                "status": status,
                "lastSync": last_sync,
                "createdAt": created_at,
                "updatedAt": updated_at,
            }
        )
        if error_code is not UNSET:
            field_dict["errorCode"] = error_code
        if error_message is not UNSET:
            field_dict["errorMessage"] = error_message
        if waiting_transactions is not UNSET:
            field_dict["waitingTransactions"] = waiting_transactions
        if also_connected_to is not UNSET:
            field_dict["alsoConnectedTo"] = also_connected_to

        return field_dict

    @classmethod
    def from_dict(cls: type[T], src_dict: Mapping[str, Any]) -> T:
        from ..models.bank_connection_last_sync_type_0 import BankConnectionLastSyncType0  # noqa: PLC0415

        d = dict(src_dict)
        id = d.pop("id")

        item_id = d.pop("itemId")

        institution_id = d.pop("institutionId")

        institution_name = d.pop("institutionName")

        status = d.pop("status")

        def _parse_last_sync(data: object) -> BankConnectionLastSyncType0 | None:
            if data is None:
                return data
            try:
                if not isinstance(data, dict):
                    raise TypeError()
                last_sync_type_0 = BankConnectionLastSyncType0.from_dict(data)

                return last_sync_type_0
            except (TypeError, ValueError, AttributeError, KeyError):
                pass
            return cast(BankConnectionLastSyncType0 | None, data)

        last_sync = _parse_last_sync(d.pop("lastSync"))

        created_at = d.pop("createdAt")

        updated_at = d.pop("updatedAt")

        error_code = d.pop("errorCode", UNSET)

        error_message = d.pop("errorMessage", UNSET)

        waiting_transactions = d.pop("waitingTransactions", UNSET)

        also_connected_to = cast(list[str], d.pop("alsoConnectedTo", UNSET))

        bank_connection_detail = cls(
            id=id,
            item_id=item_id,
            institution_id=institution_id,
            institution_name=institution_name,
            status=status,
            last_sync=last_sync,
            created_at=created_at,
            updated_at=updated_at,
            error_code=error_code,
            error_message=error_message,
            waiting_transactions=waiting_transactions,
            also_connected_to=also_connected_to,
        )

        bank_connection_detail.additional_properties = d
        return bank_connection_detail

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
