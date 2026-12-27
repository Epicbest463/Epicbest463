"""Finds or adds coins. A coin is a chain plus an address. A symbol never identifies one."""
from datetime import UTC, datetime

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app.chains.addresses import asset_address
from app.chains.registry import NATIVE
from app.models import Asset, AssetMetadataHistory, Chain, Provider


def upsert_asset(session: Session, chain_slug: str, address: str, *, provider: str, symbol: str | None = None,
                 name: str | None = None, decimals: int | None = None, seen_at: datetime | None = None) -> Asset:
    """Adds the coin or updates what we know. Every change is also kept in the history, with who said it."""
    canonical, seen_at = asset_address(chain_slug, address), seen_at or datetime.now(UTC)
    chain_id = session.scalars(select(Chain.id).filter_by(slug=chain_slug)).one()
    provider_id = session.scalars(select(Provider.id).filter_by(slug=provider)).one()
    session.execute(insert(Asset).values(chain_id=chain_id, address=canonical, is_native=canonical == NATIVE)
                    .on_conflict_do_nothing(index_elements=["chain_id", "address"]))
    asset = session.scalars(select(Asset).filter_by(chain_id=chain_id, address=canonical).with_for_update()
                            .execution_options(populate_existing=True)).one()
    if asset.is_native:
        return asset  # our registry decides these, not a provider
    new = {k: v for k, v in {"symbol": symbol, "name": name, "decimals": decimals}.items() if v is not None and v != getattr(asset, k)}
    if new:
        for k, v in new.items():
            setattr(asset, k, v)
        session.add(AssetMetadataHistory(asset_id=asset.id, provider_id=provider_id, observed_at=seen_at, changes=new))
        session.flush()
    return asset
