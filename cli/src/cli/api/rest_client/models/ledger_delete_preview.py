from __future__ import annotations

from collections.abc import Mapping
from typing import TYPE_CHECKING, Any, TypeVar, cast

from attrs import define as _attrs_define
from attrs import field as _attrs_field

from ..types import UNSET, Unset

if TYPE_CHECKING:
    from ..models.ledger_delete_preview_banks_elsewhere_item import LedgerDeletePreviewBanksElsewhereItem


T = TypeVar("T", bound="LedgerDeletePreview")


@_attrs_define
class LedgerDeletePreview:
    """The destroy summary; present only on deleteLedger previews.

    Attributes:
        ledger_id (str): The ledger that would be destroyed.
        name (str): Its current name.
        description (None | str): Its current description, null when unset.
        private (bool): Its current visibility.
        empty (bool): Whether it holds any content.
        size (float): The ledger's Git repository storage in KiB (1 KiB = 1024 bytes), whole history included, as the
            Git server reports it. Not the size the ledger's size limit measures: its size read returns that as `bytes`, the
            uncompressed bytes of the files in its main tree.
        warnings (list[str]): What makes the irreversibility unmissable: permanent deletion and linked-bank cleanup.
        banks_elsewhere (list[LedgerDeletePreviewBanksElsewhereItem] | Unset): Your own banks here that other ledgers of
            yours have too, where they may stop as well. Names only ledgers that you can read; absent when that is not
            known, as for a credential limited to one ledger.
    """

    ledger_id: str
    name: str
    description: None | str
    private: bool
    empty: bool
    size: float
    warnings: list[str]
    banks_elsewhere: list[LedgerDeletePreviewBanksElsewhereItem] | Unset = UNSET
    additional_properties: dict[str, Any] = _attrs_field(init=False, factory=dict)

    def to_dict(self) -> dict[str, Any]:
        ledger_id = self.ledger_id

        name = self.name

        description: None | str
        description = self.description

        private = self.private

        empty = self.empty

        size = self.size

        warnings = self.warnings

        banks_elsewhere: list[dict[str, Any]] | Unset = UNSET
        if not isinstance(self.banks_elsewhere, Unset):
            banks_elsewhere = []
            for banks_elsewhere_item_data in self.banks_elsewhere:
                banks_elsewhere_item = banks_elsewhere_item_data.to_dict()
                banks_elsewhere.append(banks_elsewhere_item)

        field_dict: dict[str, Any] = {}
        field_dict.update(self.additional_properties)
        field_dict.update(
            {
                "ledgerId": ledger_id,
                "name": name,
                "description": description,
                "private": private,
                "empty": empty,
                "size": size,
                "warnings": warnings,
            }
        )
        if banks_elsewhere is not UNSET:
            field_dict["banksElsewhere"] = banks_elsewhere

        return field_dict

    @classmethod
    def from_dict(cls: type[T], src_dict: Mapping[str, Any]) -> T:
        from ..models.ledger_delete_preview_banks_elsewhere_item import (
            LedgerDeletePreviewBanksElsewhereItem,  # noqa: PLC0415
        )

        d = dict(src_dict)
        ledger_id = d.pop("ledgerId")

        name = d.pop("name")

        def _parse_description(data: object) -> None | str:
            if data is None:
                return data
            return cast(None | str, data)

        description = _parse_description(d.pop("description"))

        private = d.pop("private")

        empty = d.pop("empty")

        size = d.pop("size")

        warnings = cast(list[str], d.pop("warnings"))

        _banks_elsewhere = d.pop("banksElsewhere", UNSET)
        banks_elsewhere: list[LedgerDeletePreviewBanksElsewhereItem] | Unset = UNSET
        if _banks_elsewhere is not UNSET:
            banks_elsewhere = []
            for banks_elsewhere_item_data in _banks_elsewhere:
                banks_elsewhere_item = LedgerDeletePreviewBanksElsewhereItem.from_dict(banks_elsewhere_item_data)

                banks_elsewhere.append(banks_elsewhere_item)

        ledger_delete_preview = cls(
            ledger_id=ledger_id,
            name=name,
            description=description,
            private=private,
            empty=empty,
            size=size,
            warnings=warnings,
            banks_elsewhere=banks_elsewhere,
        )

        ledger_delete_preview.additional_properties = d
        return ledger_delete_preview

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
