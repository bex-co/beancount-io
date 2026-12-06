from __future__ import annotations

from collections.abc import Mapping
from typing import Any, TypeVar

from attrs import define as _attrs_define
from attrs import field as _attrs_field

T = TypeVar("T", bound="GetApiGatewayV1LedgersOwnerNameFavaOptionsResponse200FiscalYearEnd")


@_attrs_define
class GetApiGatewayV1LedgersOwnerNameFavaOptionsResponse200FiscalYearEnd:
    """The last day of the fiscal year

    Example:
        {'month': 12, 'day': 31}

    Attributes:
        month (int):
        day (int):
    """

    month: int
    day: int
    additional_properties: dict[str, Any] = _attrs_field(init=False, factory=dict)

    def to_dict(self) -> dict[str, Any]:
        month = self.month

        day = self.day

        field_dict: dict[str, Any] = {}
        field_dict.update(self.additional_properties)
        field_dict.update(
            {
                "month": month,
                "day": day,
            }
        )

        return field_dict

    @classmethod
    def from_dict(cls: type[T], src_dict: Mapping[str, Any]) -> T:
        d = dict(src_dict)
        month = d.pop("month")

        day = d.pop("day")

        get_api_gateway_v1_ledgers_owner_name_fava_options_response_200_fiscal_year_end = cls(
            month=month,
            day=day,
        )

        get_api_gateway_v1_ledgers_owner_name_fava_options_response_200_fiscal_year_end.additional_properties = d
        return get_api_gateway_v1_ledgers_owner_name_fava_options_response_200_fiscal_year_end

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
