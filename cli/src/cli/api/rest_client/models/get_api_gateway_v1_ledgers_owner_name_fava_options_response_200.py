from __future__ import annotations

from collections.abc import Mapping
from typing import TYPE_CHECKING, Any, TypeVar, cast

from attrs import define as _attrs_define
from attrs import field as _attrs_field

if TYPE_CHECKING:
    from ..models.get_api_gateway_v1_ledgers_owner_name_fava_options_response_200_fiscal_year_end import (
        GetApiGatewayV1LedgersOwnerNameFavaOptionsResponse200FiscalYearEnd,
    )


T = TypeVar("T", bound="GetApiGatewayV1LedgersOwnerNameFavaOptionsResponse200")


@_attrs_define
class GetApiGatewayV1LedgersOwnerNameFavaOptionsResponse200:
    """
    Attributes:
        account_journal_include_children (bool): Whether an account's journal includes its sub-accounts
        auto_reload (bool):
        collapse_pattern (list[str]): Patterns of accounts collapsed in account trees
        conversion_currencies (list[str]):  Example: ['USD'].
        currency_column (int):  Example: 61.
        default_page (str):  Example: income_statement/.
        fiscal_year_end (GetApiGatewayV1LedgersOwnerNameFavaOptionsResponse200FiscalYearEnd): The last day of the fiscal
            year Example: {'month': 12, 'day': 31}.
        indent (int):  Example: 2.
        invert_income_liabilities_equity (bool):
        language (None | str):
        locale (None | str):
        show_accounts_with_zero_balance (bool):
        show_accounts_with_zero_transactions (bool):
        show_closed_accounts (bool):
        sidebar_show_queries (int):  Example: 5.
        unrealized (str):  Example: Unrealized.
        upcoming_events (int): Days ahead within which an event counts as upcoming Example: 7.
        uptodate_indicator_grey_lookback_days (int):  Example: 60.
        use_external_editor (bool):
    """

    account_journal_include_children: bool
    auto_reload: bool
    collapse_pattern: list[str]
    conversion_currencies: list[str]
    currency_column: int
    default_page: str
    fiscal_year_end: GetApiGatewayV1LedgersOwnerNameFavaOptionsResponse200FiscalYearEnd
    indent: int
    invert_income_liabilities_equity: bool
    language: None | str
    locale: None | str
    show_accounts_with_zero_balance: bool
    show_accounts_with_zero_transactions: bool
    show_closed_accounts: bool
    sidebar_show_queries: int
    unrealized: str
    upcoming_events: int
    uptodate_indicator_grey_lookback_days: int
    use_external_editor: bool
    additional_properties: dict[str, Any] = _attrs_field(init=False, factory=dict)

    def to_dict(self) -> dict[str, Any]:
        account_journal_include_children = self.account_journal_include_children

        auto_reload = self.auto_reload

        collapse_pattern = self.collapse_pattern

        conversion_currencies = self.conversion_currencies

        currency_column = self.currency_column

        default_page = self.default_page

        fiscal_year_end = self.fiscal_year_end.to_dict()

        indent = self.indent

        invert_income_liabilities_equity = self.invert_income_liabilities_equity

        language: None | str
        language = self.language

        locale: None | str
        locale = self.locale

        show_accounts_with_zero_balance = self.show_accounts_with_zero_balance

        show_accounts_with_zero_transactions = self.show_accounts_with_zero_transactions

        show_closed_accounts = self.show_closed_accounts

        sidebar_show_queries = self.sidebar_show_queries

        unrealized = self.unrealized

        upcoming_events = self.upcoming_events

        uptodate_indicator_grey_lookback_days = self.uptodate_indicator_grey_lookback_days

        use_external_editor = self.use_external_editor

        field_dict: dict[str, Any] = {}
        field_dict.update(self.additional_properties)
        field_dict.update(
            {
                "accountJournalIncludeChildren": account_journal_include_children,
                "autoReload": auto_reload,
                "collapsePattern": collapse_pattern,
                "conversionCurrencies": conversion_currencies,
                "currencyColumn": currency_column,
                "defaultPage": default_page,
                "fiscalYearEnd": fiscal_year_end,
                "indent": indent,
                "invertIncomeLiabilitiesEquity": invert_income_liabilities_equity,
                "language": language,
                "locale": locale,
                "showAccountsWithZeroBalance": show_accounts_with_zero_balance,
                "showAccountsWithZeroTransactions": show_accounts_with_zero_transactions,
                "showClosedAccounts": show_closed_accounts,
                "sidebarShowQueries": sidebar_show_queries,
                "unrealized": unrealized,
                "upcomingEvents": upcoming_events,
                "uptodateIndicatorGreyLookbackDays": uptodate_indicator_grey_lookback_days,
                "useExternalEditor": use_external_editor,
            }
        )

        return field_dict

    @classmethod
    def from_dict(cls: type[T], src_dict: Mapping[str, Any]) -> T:
        from ..models.get_api_gateway_v1_ledgers_owner_name_fava_options_response_200_fiscal_year_end import (
            GetApiGatewayV1LedgersOwnerNameFavaOptionsResponse200FiscalYearEnd,  # noqa: PLC0415
        )

        d = dict(src_dict)
        account_journal_include_children = d.pop("accountJournalIncludeChildren")

        auto_reload = d.pop("autoReload")

        collapse_pattern = cast(list[str], d.pop("collapsePattern"))

        conversion_currencies = cast(list[str], d.pop("conversionCurrencies"))

        currency_column = d.pop("currencyColumn")

        default_page = d.pop("defaultPage")

        fiscal_year_end = GetApiGatewayV1LedgersOwnerNameFavaOptionsResponse200FiscalYearEnd.from_dict(
            d.pop("fiscalYearEnd")
        )

        indent = d.pop("indent")

        invert_income_liabilities_equity = d.pop("invertIncomeLiabilitiesEquity")

        def _parse_language(data: object) -> None | str:
            if data is None:
                return data
            return cast(None | str, data)

        language = _parse_language(d.pop("language"))

        def _parse_locale(data: object) -> None | str:
            if data is None:
                return data
            return cast(None | str, data)

        locale = _parse_locale(d.pop("locale"))

        show_accounts_with_zero_balance = d.pop("showAccountsWithZeroBalance")

        show_accounts_with_zero_transactions = d.pop("showAccountsWithZeroTransactions")

        show_closed_accounts = d.pop("showClosedAccounts")

        sidebar_show_queries = d.pop("sidebarShowQueries")

        unrealized = d.pop("unrealized")

        upcoming_events = d.pop("upcomingEvents")

        uptodate_indicator_grey_lookback_days = d.pop("uptodateIndicatorGreyLookbackDays")

        use_external_editor = d.pop("useExternalEditor")

        get_api_gateway_v1_ledgers_owner_name_fava_options_response_200 = cls(
            account_journal_include_children=account_journal_include_children,
            auto_reload=auto_reload,
            collapse_pattern=collapse_pattern,
            conversion_currencies=conversion_currencies,
            currency_column=currency_column,
            default_page=default_page,
            fiscal_year_end=fiscal_year_end,
            indent=indent,
            invert_income_liabilities_equity=invert_income_liabilities_equity,
            language=language,
            locale=locale,
            show_accounts_with_zero_balance=show_accounts_with_zero_balance,
            show_accounts_with_zero_transactions=show_accounts_with_zero_transactions,
            show_closed_accounts=show_closed_accounts,
            sidebar_show_queries=sidebar_show_queries,
            unrealized=unrealized,
            upcoming_events=upcoming_events,
            uptodate_indicator_grey_lookback_days=uptodate_indicator_grey_lookback_days,
            use_external_editor=use_external_editor,
        )

        get_api_gateway_v1_ledgers_owner_name_fava_options_response_200.additional_properties = d
        return get_api_gateway_v1_ledgers_owner_name_fava_options_response_200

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
