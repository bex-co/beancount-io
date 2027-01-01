from __future__ import annotations

from collections.abc import Mapping
from typing import Any, TypeVar, cast

from attrs import define as _attrs_define
from attrs import field as _attrs_field

T = TypeVar("T", bound="LedgerDeletePreviewBanksElsewhereItem")


@_attrs_define
class LedgerDeletePreviewBanksElsewhereItem:
    """
    Attributes:
        institution_name (str):
        also_connected_to (list[str]):
    """

    institution_name: str
    also_connected_to: list[str]
    additional_properties: dict[str, Any] = _attrs_field(init=False, factory=dict)

    def to_dict(self) -> dict[str, Any]:
        institution_name = self.institution_name

        also_connected_to = self.also_connected_to

        field_dict: dict[str, Any] = {}
        field_dict.update(self.additional_properties)
        field_dict.update(
            {
                "institutionName": institution_name,
                "alsoConnectedTo": also_connected_to,
            }
        )

        return field_dict

    @classmethod
    def from_dict(cls: type[T], src_dict: Mapping[str, Any]) -> T:
        d = dict(src_dict)
        institution_name = d.pop("institutionName")

        also_connected_to = cast(list[str], d.pop("alsoConnectedTo"))

        ledger_delete_preview_banks_elsewhere_item = cls(
            institution_name=institution_name,
            also_connected_to=also_connected_to,
        )

        ledger_delete_preview_banks_elsewhere_item.additional_properties = d
        return ledger_delete_preview_banks_elsewhere_item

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
