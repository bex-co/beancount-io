from __future__ import annotations

from collections.abc import Mapping
from typing import Any, TypeVar

from attrs import define as _attrs_define
from attrs import field as _attrs_field

from ..models.bank_category_suggestion_source import BankCategorySuggestionSource
from ..types import UNSET, Unset

T = TypeVar("T", bound="BankCategorySuggestion")


@_attrs_define
class BankCategorySuggestion:
    """
    Attributes:
        row_index (int):
        target_account (str):
        confidence (float):
        source (BankCategorySuggestionSource):
        transaction_id (str): The staged row's Plaid `transactionId`, the id `POST …/bank-transactions/submit` takes;
            pair suggestions with rows by it, not by `rowIndex`, since the staging queue can change between reads
        reasoning (str | Unset):
    """

    row_index: int
    target_account: str
    confidence: float
    source: BankCategorySuggestionSource
    transaction_id: str
    reasoning: str | Unset = UNSET
    additional_properties: dict[str, Any] = _attrs_field(init=False, factory=dict)

    def to_dict(self) -> dict[str, Any]:
        row_index = self.row_index

        target_account = self.target_account

        confidence = self.confidence

        source = self.source.value

        transaction_id = self.transaction_id

        reasoning = self.reasoning

        field_dict: dict[str, Any] = {}
        field_dict.update(self.additional_properties)
        field_dict.update(
            {
                "rowIndex": row_index,
                "targetAccount": target_account,
                "confidence": confidence,
                "source": source,
                "transactionId": transaction_id,
            }
        )
        if reasoning is not UNSET:
            field_dict["reasoning"] = reasoning

        return field_dict

    @classmethod
    def from_dict(cls: type[T], src_dict: Mapping[str, Any]) -> T:
        d = dict(src_dict)
        row_index = d.pop("rowIndex")

        target_account = d.pop("targetAccount")

        confidence = d.pop("confidence")

        source = BankCategorySuggestionSource(d.pop("source"))

        transaction_id = d.pop("transactionId")

        reasoning = d.pop("reasoning", UNSET)

        bank_category_suggestion = cls(
            row_index=row_index,
            target_account=target_account,
            confidence=confidence,
            source=source,
            transaction_id=transaction_id,
            reasoning=reasoning,
        )

        bank_category_suggestion.additional_properties = d
        return bank_category_suggestion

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
