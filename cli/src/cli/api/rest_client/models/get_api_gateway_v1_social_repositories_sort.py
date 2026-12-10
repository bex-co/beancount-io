from enum import StrEnum


class GetApiGatewayV1SocialRepositoriesSort(StrEnum):
    NAME = "name"
    UPDATED = "updated"

    def __str__(self) -> str:
        return str(self.value)
