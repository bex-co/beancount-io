from enum import StrEnum


class BankCategorySuggestionSource(StrEnum):
    AI = "ai"

    def __str__(self) -> str:
        return str(self.value)
