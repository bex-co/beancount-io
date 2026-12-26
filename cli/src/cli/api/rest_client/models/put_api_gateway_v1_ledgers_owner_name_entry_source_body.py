from __future__ import annotations

from collections.abc import Mapping
from typing import Any, TypeVar, cast

from attrs import define as _attrs_define

from ..types import UNSET, Unset

T = TypeVar("T", bound="PutApiGatewayV1LedgersOwnerNameEntrySourceBody")


@_attrs_define
class PutApiGatewayV1LedgersOwnerNameEntrySourceBody:
    """
    Attributes:
        sha256sum (str):
        new_content (str):
        entryHash (str | Unset): The entry's hash. One of entryHash/entry_hash is required.
        entry_hash (str | Unset): Alias of entryHash, as list output spells it.
        allowInvalid (bool | Unset): Commit even when the write would add bean-check errors (VALIDATION_FAILED with
            newLedgerErrors), instead of refusing it.
        allow_invalid (bool | Unset): Alias of allowInvalid.
        dryRun (bool | Unset): Run every check and return the preview without committing
        dry_run (bool | Unset): Alias of dryRun, as MCP spells it.
        request_id (None | str | Unset): Client-generated retry key, 1-200 characters. Send a new one per write and
            reuse it only to retry the same write: within 24 hours the same id and request return the first result without
            writing again; the same id with a different request is refused (VALIDATION_FAILED); a repeat while the first
            attempt is still writing is CONFLICT, so wait and retry with the same id. Omitted, the write is not
            deduplicated.
    """

    sha256sum: str
    new_content: str
    entryHash: str | Unset = UNSET
    entry_hash: str | Unset = UNSET
    allowInvalid: bool | Unset = UNSET
    allow_invalid: bool | Unset = UNSET
    dryRun: bool | Unset = UNSET
    dry_run: bool | Unset = UNSET
    request_id: None | str | Unset = UNSET

    def to_dict(self) -> dict[str, Any]:
        sha256sum = self.sha256sum

        new_content = self.new_content

        entryHash = self.entryHash

        entry_hash = self.entry_hash

        allowInvalid = self.allowInvalid

        allow_invalid = self.allow_invalid

        dryRun = self.dryRun

        dry_run = self.dry_run

        request_id: None | str | Unset
        if isinstance(self.request_id, Unset):
            request_id = UNSET
        else:
            request_id = self.request_id

        field_dict: dict[str, Any] = {}

        field_dict.update(
            {
                "sha256sum": sha256sum,
                "newContent": new_content,
            }
        )
        if entryHash is not UNSET:
            field_dict["entryHash"] = entryHash
        if entry_hash is not UNSET:
            field_dict["entry_hash"] = entry_hash
        if allowInvalid is not UNSET:
            field_dict["allowInvalid"] = allowInvalid
        if allow_invalid is not UNSET:
            field_dict["allow_invalid"] = allow_invalid
        if dryRun is not UNSET:
            field_dict["dryRun"] = dryRun
        if dry_run is not UNSET:
            field_dict["dry_run"] = dry_run
        if request_id is not UNSET:
            field_dict["requestId"] = request_id

        return field_dict

    @classmethod
    def from_dict(cls: type[T], src_dict: Mapping[str, Any]) -> T:
        d = dict(src_dict)
        sha256sum = d.pop("sha256sum")

        new_content = d.pop("newContent")

        entryHash = d.pop("entryHash", UNSET)

        entry_hash = d.pop("entry_hash", UNSET)

        allowInvalid = d.pop("allowInvalid", UNSET)

        allow_invalid = d.pop("allow_invalid", UNSET)

        dryRun = d.pop("dryRun", UNSET)

        dry_run = d.pop("dry_run", UNSET)

        def _parse_request_id(data: object) -> None | str | Unset:
            if data is None:
                return data
            if isinstance(data, Unset):
                return data
            return cast(None | str | Unset, data)

        request_id = _parse_request_id(d.pop("requestId", UNSET))

        put_api_gateway_v1_ledgers_owner_name_entry_source_body = cls(
            sha256sum=sha256sum,
            new_content=new_content,
            entryHash=entryHash,
            entry_hash=entry_hash,
            allowInvalid=allowInvalid,
            allow_invalid=allow_invalid,
            dryRun=dryRun,
            dry_run=dry_run,
            request_id=request_id,
        )

        return put_api_gateway_v1_ledgers_owner_name_entry_source_body
