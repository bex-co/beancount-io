from __future__ import annotations

from collections.abc import Mapping
from typing import Any, TypeVar

from attrs import define as _attrs_define

T = TypeVar("T", bound="GetCliAuthSessionBody")


@_attrs_define
class GetCliAuthSessionBody:
    """
    Attributes:
        device_code (str): The private verifier returned when the session was created.
    """

    device_code: str

    def to_dict(self) -> dict[str, Any]:
        device_code = self.device_code

        field_dict: dict[str, Any] = {}

        field_dict.update(
            {
                "deviceCode": device_code,
            }
        )

        return field_dict

    @classmethod
    def from_dict(cls: type[T], src_dict: Mapping[str, Any]) -> T:
        d = dict(src_dict)
        device_code = d.pop("deviceCode")

        get_cli_auth_session_body = cls(
            device_code=device_code,
        )

        return get_cli_auth_session_body
