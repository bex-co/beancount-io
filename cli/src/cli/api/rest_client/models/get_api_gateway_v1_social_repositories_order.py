from enum import StrEnum


class GetApiGatewayV1SocialRepositoriesOrder(StrEnum):
    ASC = "asc"
    DESC = "desc"

    def __str__(self) -> str:
        return str(self.value)
