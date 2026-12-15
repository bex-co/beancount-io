from __future__ import annotations

from collections.abc import Mapping
from typing import TYPE_CHECKING, Any, TypeVar, cast

from attrs import define as _attrs_define
from attrs import field as _attrs_field

from ..types import UNSET, Unset

if TYPE_CHECKING:
    from ..models.accessible_ledgers_response_200_item_permissions import AccessibleLedgersResponse200ItemPermissions
    from ..models.ledger_update_preview import LedgerUpdatePreview


T = TypeVar("T", bound="AccessibleLedgersResponse200Item")


@_attrs_define
class AccessibleLedgersResponse200Item:
    """
    Attributes:
        id (str):
        name (str):
        full_name (str):
        ssh_url (None | str): SSH clone address. Null when this deployment serves no Git over SSH.
        http_url (str):
        empty (bool):
        private (bool):
        created_at (str):
        updated_at (str):
        size (float): The ledger's Git repository storage in KiB (1 KiB = 1024 bytes), whole history included, as the
            Git server reports it. Not the size the ledger's size limit measures: its size read returns that as `bytes`, the
            uncompressed bytes of the files in its main tree.
        description (None | str | Unset):
        permissions (AccessibleLedgersResponse200ItemPermissions | Unset):
        is_starred (bool | Unset):
        dry_run (bool | Unset): True when this is an updateLedger preview: the checks ran and nothing was committed.
            Reads and creates omit it.
        preview (LedgerUpdatePreview | Unset): The rendered current→new diff; present only on updateLedger previews.
    """

    id: str
    name: str
    full_name: str
    ssh_url: None | str
    http_url: str
    empty: bool
    private: bool
    created_at: str
    updated_at: str
    size: float
    description: None | str | Unset = UNSET
    permissions: AccessibleLedgersResponse200ItemPermissions | Unset = UNSET
    is_starred: bool | Unset = UNSET
    dry_run: bool | Unset = UNSET
    preview: LedgerUpdatePreview | Unset = UNSET
    additional_properties: dict[str, Any] = _attrs_field(init=False, factory=dict)

    def to_dict(self) -> dict[str, Any]:
        id = self.id

        name = self.name

        full_name = self.full_name

        ssh_url: None | str
        ssh_url = self.ssh_url

        http_url = self.http_url

        empty = self.empty

        private = self.private

        created_at = self.created_at

        updated_at = self.updated_at

        size = self.size

        description: None | str | Unset
        if isinstance(self.description, Unset):
            description = UNSET
        else:
            description = self.description

        permissions: dict[str, Any] | Unset = UNSET
        if not isinstance(self.permissions, Unset):
            permissions = self.permissions.to_dict()

        is_starred = self.is_starred

        dry_run = self.dry_run

        preview: dict[str, Any] | Unset = UNSET
        if not isinstance(self.preview, Unset):
            preview = self.preview.to_dict()

        field_dict: dict[str, Any] = {}
        field_dict.update(self.additional_properties)
        field_dict.update(
            {
                "id": id,
                "name": name,
                "fullName": full_name,
                "sshUrl": ssh_url,
                "httpUrl": http_url,
                "empty": empty,
                "private": private,
                "createdAt": created_at,
                "updatedAt": updated_at,
                "size": size,
            }
        )
        if description is not UNSET:
            field_dict["description"] = description
        if permissions is not UNSET:
            field_dict["permissions"] = permissions
        if is_starred is not UNSET:
            field_dict["isStarred"] = is_starred
        if dry_run is not UNSET:
            field_dict["dryRun"] = dry_run
        if preview is not UNSET:
            field_dict["preview"] = preview

        return field_dict

    @classmethod
    def from_dict(cls: type[T], src_dict: Mapping[str, Any]) -> T:
        from ..models.accessible_ledgers_response_200_item_permissions import (
            AccessibleLedgersResponse200ItemPermissions,  # noqa: PLC0415
        )
        from ..models.ledger_update_preview import LedgerUpdatePreview  # noqa: PLC0415

        d = dict(src_dict)
        id = d.pop("id")

        name = d.pop("name")

        full_name = d.pop("fullName")

        def _parse_ssh_url(data: object) -> None | str:
            if data is None:
                return data
            return cast(None | str, data)

        ssh_url = _parse_ssh_url(d.pop("sshUrl"))

        http_url = d.pop("httpUrl")

        empty = d.pop("empty")

        private = d.pop("private")

        created_at = d.pop("createdAt")

        updated_at = d.pop("updatedAt")

        size = d.pop("size")

        def _parse_description(data: object) -> None | str | Unset:
            if data is None:
                return data
            if isinstance(data, Unset):
                return data
            return cast(None | str | Unset, data)

        description = _parse_description(d.pop("description", UNSET))

        _permissions = d.pop("permissions", UNSET)
        permissions: AccessibleLedgersResponse200ItemPermissions | Unset
        if isinstance(_permissions, Unset):
            permissions = UNSET
        else:
            permissions = AccessibleLedgersResponse200ItemPermissions.from_dict(_permissions)

        is_starred = d.pop("isStarred", UNSET)

        dry_run = d.pop("dryRun", UNSET)

        _preview = d.pop("preview", UNSET)
        preview: LedgerUpdatePreview | Unset
        if isinstance(_preview, Unset):
            preview = UNSET
        else:
            preview = LedgerUpdatePreview.from_dict(_preview)

        accessible_ledgers_response_200_item = cls(
            id=id,
            name=name,
            full_name=full_name,
            ssh_url=ssh_url,
            http_url=http_url,
            empty=empty,
            private=private,
            created_at=created_at,
            updated_at=updated_at,
            size=size,
            description=description,
            permissions=permissions,
            is_starred=is_starred,
            dry_run=dry_run,
            preview=preview,
        )

        accessible_ledgers_response_200_item.additional_properties = d
        return accessible_ledgers_response_200_item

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
