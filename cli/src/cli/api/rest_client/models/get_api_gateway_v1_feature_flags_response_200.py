from __future__ import annotations

from collections.abc import Mapping
from typing import Any, TypeVar

from attrs import define as _attrs_define
from attrs import field as _attrs_field

from ..types import UNSET, Unset

T = TypeVar("T", bound="GetApiGatewayV1FeatureFlagsResponse200")


@_attrs_define
class GetApiGatewayV1FeatureFlagsResponse200:
    """
    Attributes:
        spending_report_subscription (bool):
        email_delivery (bool): Whether this deployment can send email. False on a server with no mail provider, where
            password-reset mail never arrives and the operator restores access.
        self_host (bool): Whether the operator runs this whole stack for their own users (`SELF_HOST`). False on the
            managed service.
        app_store_purchase (bool | Unset): Whether the iOS app may offer new App Store purchases. Off stops new
            purchases only: verified plans keep their access, and purchases are still confirmed and restored. Absent from
            servers older than this switch, which means off.
        google_play_purchase (bool | Unset): Whether the Android app may offer new Google Play purchases. Off stops new
            purchases only: verified plans keep their access, and purchases are still confirmed and restored. Absent from
            servers older than this switch, which means off.
    """

    spending_report_subscription: bool
    email_delivery: bool
    self_host: bool
    app_store_purchase: bool | Unset = UNSET
    google_play_purchase: bool | Unset = UNSET
    additional_properties: dict[str, Any] = _attrs_field(init=False, factory=dict)

    def to_dict(self) -> dict[str, Any]:
        spending_report_subscription = self.spending_report_subscription

        email_delivery = self.email_delivery

        self_host = self.self_host

        app_store_purchase = self.app_store_purchase

        google_play_purchase = self.google_play_purchase

        field_dict: dict[str, Any] = {}
        field_dict.update(self.additional_properties)
        field_dict.update(
            {
                "spendingReportSubscription": spending_report_subscription,
                "emailDelivery": email_delivery,
                "selfHost": self_host,
            }
        )
        if app_store_purchase is not UNSET:
            field_dict["appStorePurchase"] = app_store_purchase
        if google_play_purchase is not UNSET:
            field_dict["googlePlayPurchase"] = google_play_purchase

        return field_dict

    @classmethod
    def from_dict(cls: type[T], src_dict: Mapping[str, Any]) -> T:
        d = dict(src_dict)
        spending_report_subscription = d.pop("spendingReportSubscription")

        email_delivery = d.pop("emailDelivery")

        self_host = d.pop("selfHost")

        app_store_purchase = d.pop("appStorePurchase", UNSET)

        google_play_purchase = d.pop("googlePlayPurchase", UNSET)

        get_api_gateway_v1_feature_flags_response_200 = cls(
            spending_report_subscription=spending_report_subscription,
            email_delivery=email_delivery,
            self_host=self_host,
            app_store_purchase=app_store_purchase,
            google_play_purchase=google_play_purchase,
        )

        get_api_gateway_v1_feature_flags_response_200.additional_properties = d
        return get_api_gateway_v1_feature_flags_response_200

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
