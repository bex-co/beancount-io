from __future__ import annotations

from collections.abc import Mapping
from typing import Any, TypeVar, cast

from attrs import define as _attrs_define
from attrs import field as _attrs_field

T = TypeVar("T", bound="GetApiGatewayV1LedgersOwnerNameBcioOptionsResponse200")


@_attrs_define
class GetApiGatewayV1LedgersOwnerNameBcioOptionsResponse200:
    """
    Attributes:
        default_file (str):  Example: main.bean.
        transaction_file (None | str): The file new transactions go to; null routes them to defaultFile Example:
            txns/{year}.bean.
        account_file (None | str): The file new open and close directives go to; null routes them to defaultFile
        price_file (None | str): The file new prices go to; null routes them to defaultFile
        balance_file (None | str): The file new balance assertions go to; null routes them to defaultFile
        note_file (None | str): The file new notes go to; null routes them to defaultFile
        pad_file (None | str): The file new pads go to; null routes them to defaultFile
        budget_file (None | str): The file new budget entries go to; null routes them to defaultFile
        document_file (None | str): The file new document directives go to; null routes them to defaultFile
        receipt_base_folder (None | str):
        receipt_storage (None | str):
    """

    default_file: str
    transaction_file: None | str
    account_file: None | str
    price_file: None | str
    balance_file: None | str
    note_file: None | str
    pad_file: None | str
    budget_file: None | str
    document_file: None | str
    receipt_base_folder: None | str
    receipt_storage: None | str
    additional_properties: dict[str, Any] = _attrs_field(init=False, factory=dict)

    def to_dict(self) -> dict[str, Any]:
        default_file = self.default_file

        transaction_file: None | str
        transaction_file = self.transaction_file

        account_file: None | str
        account_file = self.account_file

        price_file: None | str
        price_file = self.price_file

        balance_file: None | str
        balance_file = self.balance_file

        note_file: None | str
        note_file = self.note_file

        pad_file: None | str
        pad_file = self.pad_file

        budget_file: None | str
        budget_file = self.budget_file

        document_file: None | str
        document_file = self.document_file

        receipt_base_folder: None | str
        receipt_base_folder = self.receipt_base_folder

        receipt_storage: None | str
        receipt_storage = self.receipt_storage

        field_dict: dict[str, Any] = {}
        field_dict.update(self.additional_properties)
        field_dict.update(
            {
                "defaultFile": default_file,
                "transactionFile": transaction_file,
                "accountFile": account_file,
                "priceFile": price_file,
                "balanceFile": balance_file,
                "noteFile": note_file,
                "padFile": pad_file,
                "budgetFile": budget_file,
                "documentFile": document_file,
                "receiptBaseFolder": receipt_base_folder,
                "receiptStorage": receipt_storage,
            }
        )

        return field_dict

    @classmethod
    def from_dict(cls: type[T], src_dict: Mapping[str, Any]) -> T:
        d = dict(src_dict)
        default_file = d.pop("defaultFile")

        def _parse_transaction_file(data: object) -> None | str:
            if data is None:
                return data
            return cast(None | str, data)

        transaction_file = _parse_transaction_file(d.pop("transactionFile"))

        def _parse_account_file(data: object) -> None | str:
            if data is None:
                return data
            return cast(None | str, data)

        account_file = _parse_account_file(d.pop("accountFile"))

        def _parse_price_file(data: object) -> None | str:
            if data is None:
                return data
            return cast(None | str, data)

        price_file = _parse_price_file(d.pop("priceFile"))

        def _parse_balance_file(data: object) -> None | str:
            if data is None:
                return data
            return cast(None | str, data)

        balance_file = _parse_balance_file(d.pop("balanceFile"))

        def _parse_note_file(data: object) -> None | str:
            if data is None:
                return data
            return cast(None | str, data)

        note_file = _parse_note_file(d.pop("noteFile"))

        def _parse_pad_file(data: object) -> None | str:
            if data is None:
                return data
            return cast(None | str, data)

        pad_file = _parse_pad_file(d.pop("padFile"))

        def _parse_budget_file(data: object) -> None | str:
            if data is None:
                return data
            return cast(None | str, data)

        budget_file = _parse_budget_file(d.pop("budgetFile"))

        def _parse_document_file(data: object) -> None | str:
            if data is None:
                return data
            return cast(None | str, data)

        document_file = _parse_document_file(d.pop("documentFile"))

        def _parse_receipt_base_folder(data: object) -> None | str:
            if data is None:
                return data
            return cast(None | str, data)

        receipt_base_folder = _parse_receipt_base_folder(d.pop("receiptBaseFolder"))

        def _parse_receipt_storage(data: object) -> None | str:
            if data is None:
                return data
            return cast(None | str, data)

        receipt_storage = _parse_receipt_storage(d.pop("receiptStorage"))

        get_api_gateway_v1_ledgers_owner_name_bcio_options_response_200 = cls(
            default_file=default_file,
            transaction_file=transaction_file,
            account_file=account_file,
            price_file=price_file,
            balance_file=balance_file,
            note_file=note_file,
            pad_file=pad_file,
            budget_file=budget_file,
            document_file=document_file,
            receipt_base_folder=receipt_base_folder,
            receipt_storage=receipt_storage,
        )

        get_api_gateway_v1_ledgers_owner_name_bcio_options_response_200.additional_properties = d
        return get_api_gateway_v1_ledgers_owner_name_bcio_options_response_200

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
