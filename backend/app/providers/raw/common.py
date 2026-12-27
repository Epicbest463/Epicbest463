from decimal import Decimal
from typing import Annotated, Any

from pydantic import BaseModel, BeforeValidator, ConfigDict


def _no_yes_or_no(v: Any) -> Any:
    if isinstance(v, bool):
        raise ValueError("true or false is not a number")
    return v


# As sent: some numbers come as text. Nothing is rounded here, and whether a number makes sense is decided in the provider file.
Sent = Annotated[str | int | Decimal | None, BeforeValidator(_no_yes_or_no)]


class Raw(BaseModel):
    """Fields we don't use are ignored, so a provider may add new ones. A field with another type than expected is refused."""
    model_config = ConfigDict(extra="ignore", frozen=True)


class Day(Raw):
    h24: Sent = None


class Change(Raw):
    h1: Sent = None
    h24: Sent = None


class Trades(Raw):
    buys: int | None = None
    sells: int | None = None


class TradesByTime(Raw):
    h24: Trades | None = None
