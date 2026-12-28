"""The database tables. Times are UTC and prices are exact decimals, never floats."""
import uuid
from datetime import datetime
from decimal import Decimal
from typing import Any

from sqlalchemy import (BigInteger, Boolean, CheckConstraint, DateTime, ForeignKey, ForeignKeyConstraint, Index, Integer, MetaData, Numeric, String, Text,
                        UniqueConstraint, func, text)
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column

TIMEFRAMES = ("5m", "15m", "1h", "4h", "1d")
RUN_STATES = ("RUNNING", "SUCCESS", "PARTIAL_SUCCESS", "FAILED", "SKIPPED")


class Base(DeclarativeBase):
    metadata = MetaData(naming_convention={
        "ix": "ix_%(table_name)s_%(column_0_N_name)s", "uq": "uq_%(table_name)s_%(column_0_N_name)s",
        "ck": "ck_%(table_name)s_%(constraint_name)s", "fk": "fk_%(table_name)s_%(column_0_name)s", "pk": "pk_%(table_name)s"})
    type_annotation_map = {datetime: DateTime(timezone=True), Decimal: Numeric, dict[str, Any]: JSONB, uuid.UUID: UUID(as_uuid=True), str: Text}


def key() -> Mapped[uuid.UUID]:
    return mapped_column(primary_key=True, default=uuid.uuid4, server_default=text("gen_random_uuid()"))


def ref(column: str, **kw) -> Mapped[Any]:
    return mapped_column(ForeignKey(column, ondelete="RESTRICT"), **kw)


def created() -> Mapped[datetime]:
    return mapped_column(server_default=func.now())


def one_of(column: str, values: tuple[str, ...]) -> CheckConstraint:
    return CheckConstraint(f"{column} IN ({', '.join(repr(v) for v in values)})", name=column)


def amount(column: str, low: str = ">=") -> CheckConstraint:
    """A real, finite number. Postgres sorts NaN above infinity, so this keeps out both."""
    return CheckConstraint(f"{column} {low} 0 AND {column} < 'Infinity'::numeric", name=column)


class Chain(Base):
    __tablename__ = "chains"
    __table_args__ = (one_of("family", ("evm", "solana")),)
    id: Mapped[uuid.UUID] = key()
    slug: Mapped[str] = mapped_column(String(32), unique=True)
    name: Mapped[str]
    family: Mapped[str] = mapped_column(String(16))
    evm_chain_id: Mapped[int | None] = mapped_column(BigInteger, unique=True)
    enabled: Mapped[bool] = mapped_column(Boolean, server_default=text("false"))
    created_at: Mapped[datetime] = created()


class Provider(Base):
    __tablename__ = "providers"
    id: Mapped[uuid.UUID] = key()
    slug: Mapped[str] = mapped_column(String(32), unique=True)
    name: Mapped[str]
    created_at: Mapped[datetime] = created()
    chains: Mapped[dict[str, Any] | None]          # its own names of the chains it has, as it said itself. NULL = never asked
    chains_whole: Mapped[bool | None]              # false = it has no list, so we only know about the chains we asked for
    chains_checked_at: Mapped[datetime | None]


class ProviderNetwork(Base):
    """What a provider calls one of our chains."""
    __tablename__ = "provider_networks"
    __table_args__ = (UniqueConstraint("provider_id", "chain_id"), UniqueConstraint("provider_id", "network"))
    id: Mapped[uuid.UUID] = key()
    provider_id: Mapped[uuid.UUID] = ref("providers.id")
    chain_id: Mapped[uuid.UUID] = ref("chains.id")
    network: Mapped[str] = mapped_column(String(64))


class Asset(Base):
    """A coin. The symbol is only a label: many coins share one."""
    __tablename__ = "assets"
    __table_args__ = (UniqueConstraint("chain_id", "address"), CheckConstraint("is_native = (address = 'native')", name="native"),
                      CheckConstraint("decimals BETWEEN 0 AND 255", name="decimals"), Index(None, "symbol"))
    id: Mapped[uuid.UUID] = key()
    chain_id: Mapped[uuid.UUID] = ref("chains.id")
    address: Mapped[str] = mapped_column(String(80))
    symbol: Mapped[str | None]
    name: Mapped[str | None]
    decimals: Mapped[int | None]
    is_native: Mapped[bool] = mapped_column(server_default=text("false"))
    created_at: Mapped[datetime] = created()


class AssetMetadataHistory(Base):
    __tablename__ = "asset_metadata_history"
    __table_args__ = (Index(None, "asset_id", "observed_at"),)
    id: Mapped[uuid.UUID] = key()
    asset_id: Mapped[uuid.UUID] = ref("assets.id")
    provider_id: Mapped[uuid.UUID] = ref("providers.id")
    observed_at: Mapped[datetime]
    changes: Mapped[dict[str, Any]]


class Venue(Base):
    """An exchange on a chain, such as one version of Uniswap."""
    __tablename__ = "venues"
    __table_args__ = (UniqueConstraint("chain_id", "slug"),)
    id: Mapped[uuid.UUID] = key()
    chain_id: Mapped[uuid.UUID] = ref("chains.id")
    slug: Mapped[str] = mapped_column(String(80))
    name: Mapped[str | None]


class Pool(Base):
    __tablename__ = "pools"
    __table_args__ = (UniqueConstraint("chain_id", "address"), CheckConstraint("base_asset_id <> quote_asset_id", name="two_assets"),
                      Index(None, "base_asset_id"), Index(None, "quote_asset_id"), Index(None, "chain_id", "followed_until"))
    id: Mapped[uuid.UUID] = key()
    chain_id: Mapped[uuid.UUID] = ref("chains.id")
    venue_id: Mapped[uuid.UUID | None] = ref("venues.id")
    address: Mapped[str] = mapped_column(String(80))
    base_asset_id: Mapped[uuid.UUID] = ref("assets.id")
    quote_asset_id: Mapped[uuid.UUID] = ref("assets.id")
    pool_created_at: Mapped[datetime | None]
    first_seen_at: Mapped[datetime]
    found_by: Mapped[str] = mapped_column(String(40))
    followed_until: Mapped[datetime]  # set once when found, so a pool that dies is still followed to the end


class IngestionRun(Base):
    """What one job did for one provider on one chain. The rules below make a dishonest SUCCESS impossible to store."""
    __tablename__ = "ingestion_runs"
    __table_args__ = (
        one_of("status", RUN_STATES), Index(None, "provider_id", "chain_id", "started_at"),
        CheckConstraint("processed >= 0 AND saved >= 0 AND rejected >= 0 AND missing >= 0", name="counts"),
        CheckConstraint("(status = 'RUNNING') = (finished_at IS NULL)", name="finished"),
        CheckConstraint("status <> 'SUCCESS' OR (saved > 0 AND rejected = 0 AND errors = '[]'::jsonb)", name="success_is_clean"),
        CheckConstraint("status <> 'PARTIAL_SUCCESS' OR (saved > 0 AND (rejected > 0 OR errors <> '[]'::jsonb))", name="partial_has_reason"),
        CheckConstraint("status <> 'FAILED' OR errors <> '[]'::jsonb", name="failed_has_reason"),
        CheckConstraint("status <> 'SKIPPED' OR note IS NOT NULL", name="skipped_has_reason"))
    id: Mapped[uuid.UUID] = key()
    kind: Mapped[str] = mapped_column(String(40))
    provider_id: Mapped[uuid.UUID] = ref("providers.id")
    chain_id: Mapped[uuid.UUID] = ref("chains.id")
    status: Mapped[str] = mapped_column(String(16), server_default="RUNNING")
    processed: Mapped[int] = mapped_column(server_default="0")  # pools we asked about
    saved: Mapped[int] = mapped_column(server_default="0")
    rejected: Mapped[int] = mapped_column(server_default="0")  # arrived, but unusable: see data_quality_checks
    missing: Mapped[int] = mapped_column(server_default="0")  # asked for, but not in the answer
    errors: Mapped[list[Any]] = mapped_column(JSONB, server_default=text("'[]'::jsonb"))
    note: Mapped[str | None]
    params: Mapped[dict[str, Any]] = mapped_column(server_default=text("'{}'::jsonb"))
    started_at: Mapped[datetime]
    finished_at: Mapped[datetime | None]


class MarketCandle(Base):
    """Price candles, split by month. Only finished candles belong here."""
    __tablename__ = "market_candles"
    __table_args__ = (
        one_of("timeframe", TIMEFRAMES), amount("open", ">"), amount("high", ">"), amount("low", ">"), amount("close", ">"), amount("volume_usd"),
        CheckConstraint("low <= open AND low <= close AND high >= open AND high >= close", name="shape"),
        Index(None, "open_time"), {"postgresql_partition_by": "RANGE (open_time)"})
    pool_id: Mapped[uuid.UUID] = ref("pools.id", primary_key=True)
    provider_id: Mapped[uuid.UUID] = ref("providers.id", primary_key=True)
    timeframe: Mapped[str] = mapped_column(String(4), primary_key=True)
    open_time: Mapped[datetime] = mapped_column(primary_key=True)
    open: Mapped[Decimal]
    high: Mapped[Decimal]
    low: Mapped[Decimal]
    close: Mapped[Decimal]
    volume_usd: Mapped[Decimal | None]
    seen_at: Mapped[datetime]  # when we first had it, so a backtest can't use it earlier
    run_id: Mapped[uuid.UUID] = ref("ingestion_runs.id")


class MarketSnapshot(Base):
    """What a provider said about a pool at the moment we asked. NULL means it didn't say. Zero means it said zero."""
    __tablename__ = "market_snapshots"
    __table_args__ = (UniqueConstraint("pool_id", "provider_id", "seen_at"), amount("price_usd", ">"), amount("volume_24h_usd"), amount("liquidity_usd"),
                      amount("fdv_usd"), amount("market_cap_usd"), CheckConstraint("trades_24h >= 0", name="trades_24h"),
                      amount("change_1h_pct", ">= -100 AND change_1h_pct + 100 >="), amount("change_24h_pct", ">= -100 AND change_24h_pct + 100 >="), Index(None, "seen_at"))
    id: Mapped[uuid.UUID] = key()
    pool_id: Mapped[uuid.UUID] = ref("pools.id")
    provider_id: Mapped[uuid.UUID] = ref("providers.id")
    asset_id: Mapped[uuid.UUID] = ref("assets.id")  # the coin the price is of: providers don't always agree which side comes first
    seen_at: Mapped[datetime]
    price_usd: Mapped[Decimal]
    liquidity_usd: Mapped[Decimal | None]
    volume_24h_usd: Mapped[Decimal | None]
    fdv_usd: Mapped[Decimal | None]
    market_cap_usd: Mapped[Decimal | None]
    trades_24h: Mapped[int | None]
    change_1h_pct: Mapped[Decimal | None]
    change_24h_pct: Mapped[Decimal | None]
    run_id: Mapped[uuid.UUID] = ref("ingestion_runs.id")


class Dataset(Base):
    """One fixed version of a set of data. A change makes a new version."""
    __tablename__ = "datasets"
    __table_args__ = (UniqueConstraint("name", "version"), CheckConstraint("version > 0", name="version"))
    id: Mapped[uuid.UUID] = key()
    name: Mapped[str] = mapped_column(String(120))
    version: Mapped[int] = mapped_column(Integer)
    definition: Mapped[dict[str, Any]]
    checksum: Mapped[str] = mapped_column(String(64))
    row_count: Mapped[int] = mapped_column(BigInteger)
    known_limits: Mapped[str]  # such as dead coins that are missing
    created_at: Mapped[datetime] = created()


class DataQualityCheck(Base):
    """A record that failed a check, kept as it arrived. Nothing is repaired or thrown away silently."""
    __tablename__ = "data_quality_checks"
    __table_args__ = (one_of("severity", ("info", "warning", "error")), Index(None, "check_name", "created_at"), Index(None, "run_id"))
    id: Mapped[uuid.UUID] = key()
    run_id: Mapped[uuid.UUID | None] = ref("ingestion_runs.id")
    pool_id: Mapped[uuid.UUID | None] = ref("pools.id")
    check_name: Mapped[str] = mapped_column(String(60))
    severity: Mapped[str] = mapped_column(String(8))
    reason: Mapped[str]
    record: Mapped[dict[str, Any] | None]
    created_at: Mapped[datetime] = created()


# Everything below is SIMULATED. Real market data is only in the tables above, and nothing here is ever written back to them.

class MarketCondition(Base):
    """How the followed coins moved in one round. The only table here that is worked out from real prices alone."""
    __tablename__ = "market_conditions"
    __table_args__ = (one_of("condition", ("Rising", "Falling", "Mixed", "Unknown")), CheckConstraint("up_share BETWEEN 0 AND 1", name="up_share"), CheckConstraint("(condition = 'Unknown') = (up_share IS NULL)", name="known"), amount("coins"))
    at: Mapped[datetime] = mapped_column(primary_key=True)
    condition: Mapped[str] = mapped_column(String(10))
    up_share: Mapped[float | None]
    coins: Mapped[int]


class Finding(Base):
    """A coin that fits a bot's rule, also when the bot had no room for it. Research, not a trade."""
    __tablename__ = "findings"
    at: Mapped[datetime] = ref("market_conditions.at", primary_key=True)
    portfolio_id: Mapped[uuid.UUID] = ref("portfolios.id", primary_key=True)
    pool_id: Mapped[uuid.UUID] = ref("pools.id", primary_key=True)


class Portfolio(Base):
    """Fake money that belongs to one bot, or to the collective. No two portfolios ever share a dollar."""
    __tablename__ = "portfolios"
    __table_args__ = (one_of("kind", ("bot", "collective")), amount("start_cash", ">"))
    id: Mapped[uuid.UUID] = key()
    slug: Mapped[str] = mapped_column(String(32), unique=True)
    kind: Mapped[str] = mapped_column(String(12))
    name: Mapped[str]
    specialization: Mapped[str]
    start_cash: Mapped[Decimal]
    start_at: Mapped[datetime]


class Decision(Base):
    """Every choice, also the choice to do nothing. saw = the market numbers it had at that moment."""
    __tablename__ = "decisions"
    __table_args__ = (
        one_of("action", ("BUY", "SELL", "HOLD")), one_of("outcome", ("WAITING", "FILLED", "CANCELLED", "NONE")),
        CheckConstraint("(action = 'HOLD') = (pool_id IS NULL)", name="hold_has_no_coin"), CheckConstraint("(action = 'HOLD') = (outcome = 'NONE')", name="hold_has_no_outcome"),
        CheckConstraint("(outcome = 'CANCELLED') = (outcome_why IS NOT NULL)", name="cancelled_has_reason"), CheckConstraint("n > 0", name="n"), Index(None, "decided_at"))
    portfolio_id: Mapped[uuid.UUID] = ref("portfolios.id", primary_key=True)
    n: Mapped[int] = mapped_column(primary_key=True)
    decided_at: Mapped[datetime]
    action: Mapped[str] = mapped_column(String(8))
    pool_id: Mapped[uuid.UUID | None] = ref("pools.id")
    why: Mapped[str]
    saw: Mapped[dict[str, Any] | None]
    outcome: Mapped[str] = mapped_column(String(10))
    outcome_why: Mapped[str | None]


class Position(Base):
    """A coin held by one portfolio. Opened by one of its own decisions."""
    __tablename__ = "positions"
    __table_args__ = (
        ForeignKeyConstraint(["portfolio_id", "opened_by"], ["decisions.portfolio_id", "decisions.n"], name="fk_positions_own_decision"), amount("units", ">"), amount("cost", ">"), amount("got"),
        CheckConstraint("(closed_at IS NULL) = (got IS NULL)", name="closed"), CheckConstraint("closed_at >= opened_at", name="order"),
        Index("uq_positions_open", "portfolio_id", "pool_id", unique=True, postgresql_where=text("closed_at IS NULL")))
    portfolio_id: Mapped[uuid.UUID] = ref("portfolios.id", primary_key=True)
    opened_by: Mapped[int] = mapped_column(primary_key=True)
    pool_id: Mapped[uuid.UUID] = ref("pools.id")
    units: Mapped[Decimal]
    cost: Mapped[Decimal]          # everything paid, fee included
    opened_at: Mapped[datetime]
    closed_at: Mapped[datetime | None]
    got: Mapped[Decimal | None]    # everything received, after the fee


class SimulatedTrade(Base):
    """One filled order. The keys make it impossible to use another portfolio's decision or coin, or to fill an order twice."""
    __tablename__ = "simulated_trades"
    __table_args__ = (
        ForeignKeyConstraint(["portfolio_id", "decision_n"], ["decisions.portfolio_id", "decisions.n"], name="fk_simulated_trades_own_decision"), ForeignKeyConstraint(["portfolio_id", "opened_by"], ["positions.portfolio_id", "positions.opened_by"], name="fk_simulated_trades_own_position"),
        one_of("side", ("BUY", "SELL", "WRITE_OFF")), amount("price_usd"), amount("units", ">"), amount("value_usd"), amount("fee_usd"), amount("slip_usd", ">= -0.000001 AND slip_usd + 0.000001 >="), amount("cash_after"),
        CheckConstraint("(side = 'BUY') = (cash_change < 0)", name="direction"),
        CheckConstraint("side = 'BUY' OR abs(value_usd - fee_usd - slip_usd - cash_change) < 0.000001", name="sale_adds_up"),
        CheckConstraint("side <> 'BUY' OR abs(value_usd + fee_usd + slip_usd + cash_change) < 0.000001", name="purchase_adds_up"), Index(None, "traded_at"))
    portfolio_id: Mapped[uuid.UUID] = ref("portfolios.id", primary_key=True)
    decision_n: Mapped[int] = mapped_column(primary_key=True)
    opened_by: Mapped[int]
    side: Mapped[str] = mapped_column(String(10))
    traded_at: Mapped[datetime]
    price_usd: Mapped[Decimal]     # the real price a source gave
    units: Mapped[Decimal]
    value_usd: Mapped[Decimal]
    fee_usd: Mapped[Decimal]
    slip_usd: Mapped[Decimal]      # lost because a small pool gives a worse price
    cash_change: Mapped[Decimal]
    cash_after: Mapped[Decimal]


class PortfolioValue(Base):
    """What a portfolio had after each round. The check makes sure no money appears from nowhere or is counted twice."""
    __tablename__ = "portfolio_values"
    __table_args__ = (
        amount("cash"), amount("holdings"), amount("fees_paid"), amount("slip_paid", ">= -0.000001 AND slip_paid + 0.000001 >="),
        CheckConstraint("abs(cash + holdings - start_cash - realized - unrealized) < 0.000001", name="adds_up"))
    portfolio_id: Mapped[uuid.UUID] = ref("portfolios.id", primary_key=True)
    at: Mapped[datetime] = mapped_column(primary_key=True)
    start_cash: Mapped[Decimal]
    cash: Mapped[Decimal]
    holdings: Mapped[Decimal]      # what selling everything now would bring, after costs
    realized: Mapped[Decimal]
    unrealized: Mapped[Decimal]
    fees_paid: Mapped[Decimal]
    slip_paid: Mapped[Decimal]
