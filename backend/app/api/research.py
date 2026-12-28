"""Results of the market bots. Fake money only."""
from datetime import datetime
from pathlib import Path
from typing import Annotated, Any

from fastapi import APIRouter, Depends
from pydantic import BaseModel

from app.api.schemas import One
from app.bots import replay
from app.collective import manager
from app.config import settings

router = APIRouter(prefix="/api/v1", tags=["research"])


class Held(BaseModel):
    coin: str
    chain: str
    bought: datetime
    put: float
    worth: float


class Finished(BaseModel):
    coin: str
    chain: str
    bought: datetime
    sold: datetime
    put: float
    got: float
    move: float
    buy: str
    sell: str


class BotOut(BaseModel):
    id: str
    name: str
    buys: str
    why: str
    sells: str
    value: float
    beat: int
    done: int
    won: int
    move: float | None
    held: list[Held]
    trades: list[Finished]
    checks: dict[str, bool]
    passed: bool | None


class BotTest(BaseModel):
    start: datetime
    end: datetime
    rounds: int
    last: datetime | None
    over: bool
    controls: int
    luck: dict[str, Any]
    bots: list[BotOut]
    times: list[int]
    curve: dict[str, list[float]]


def history() -> Path:
    return settings().data_dir / "market"


@router.get("/research/bots")
def bots(folder: Annotated[Path, Depends(history)]) -> One[BotTest]:
    """9 bots with a fake $100 each against 100 random ones, worked out again from the saved rounds every time."""
    return One(data=BotTest(**replay.summary(manager.played(folder)[0])))


class CollectiveOut(BaseModel):
    start: datetime
    end: datetime
    rounds: int
    last: datetime | None
    over: bool
    controls: int
    value: float
    beat: int
    market: str | None
    up: float | None
    trust: dict[str, float]
    luck: dict[str, Any]
    held: list[Held]
    trades: list[Finished]
    done: int
    checks: dict[str, bool]
    passed: bool | None
    times: list[int]
    curve: list[float]
    middle: list[float]


@router.get("/research/collective")
def collective(folder: Annotated[Path, Depends(history)]) -> One[CollectiveOut]:
    """The portfolio manager with its own fake $100, against 100 managers that get the bots' findings shuffled over the coins."""
    return One(data=CollectiveOut(**manager.summary(*manager.played(folder))))
