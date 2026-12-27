"""The blockchains we know, in one place. Adding a chain means adding an entry here, nothing else.

networks = what each provider calls the chain. Every name was confirmed with a real request in December 2026.
"""
from dataclasses import dataclass, field

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app.models import Asset, Chain, Provider, ProviderNetwork

NATIVE = "native"
PROVIDERS = {"geckoterminal": "GeckoTerminal", "dexscreener": "DexScreener"}


@dataclass(frozen=True)
class ChainSpec:
    slug: str
    name: str
    family: str  # how its addresses work: "evm" or "solana"
    evm_chain_id: int | None
    native_symbol: str
    native_decimals: int
    enabled: bool
    wrapped: str       # the native coin as a token. It always trades, so it shows whether a provider has the chain
    networks: dict[str, str] = field(default_factory=dict)


CHAINS = {c.slug: c for c in [
    ChainSpec("solana", "Solana", "solana", None, "SOL", 9, True, "So11111111111111111111111111111111111111112", {"geckoterminal": "solana", "dexscreener": "solana"}),
    ChainSpec("ethereum", "Ethereum", "evm", 1, "ETH", 18, True, "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2", {"geckoterminal": "eth", "dexscreener": "ethereum"}),
    ChainSpec("bnb", "BNB Chain", "evm", 56, "BNB", 18, True, "0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c", {"geckoterminal": "bsc", "dexscreener": "bsc"}),
    ChainSpec("base", "Base", "evm", 8453, "ETH", 18, True, "0x4200000000000000000000000000000000000006", {"geckoterminal": "base", "dexscreener": "base"}),
    ChainSpec("arbitrum", "Arbitrum", "evm", 42161, "ETH", 18, False, "0x82aF49447D8a07e3bd95BD0d56f35241523fBab1", {"geckoterminal": "arbitrum", "dexscreener": "arbitrum"}),
    ChainSpec("polygon", "Polygon", "evm", 137, "POL", 18, False, "0x0d500B1d8E8eF31E21C99d1Db9A6444d3ADf1270", {"geckoterminal": "polygon_pos", "dexscreener": "polygon"}),
    ChainSpec("avalanche", "Avalanche", "evm", 43114, "AVAX", 18, False, "0xB31f66AA3C1e785363F0875A1B74E27b85FD66c7", {"geckoterminal": "avax", "dexscreener": "avalanche"}),
    ChainSpec("optimism", "Optimism", "evm", 10, "ETH", 18, False, "0x4200000000000000000000000000000000000006", {"geckoterminal": "optimism", "dexscreener": "optimism"}),
]}


class UnknownChain(ValueError):
    pass


def chain(slug: str) -> ChainSpec:
    try:
        return CHAINS[slug]
    except KeyError:
        raise UnknownChain(f"Unknown chain: {slug!r}") from None


def chain_for(provider: str, network: str) -> ChainSpec:
    """Our chain for a provider's own network name."""
    for c in CHAINS.values():
        if c.networks.get(provider) == network:
            return c
    raise UnknownChain(f"{provider} network {network!r} is not in the registry")


def _upsert(session: Session, model, keys: dict, values: dict):
    stmt = insert(model).values(**keys, **values)
    session.execute(stmt.on_conflict_do_update(index_elements=list(keys), set_=values))
    return session.scalars(select(model).filter_by(**keys).execution_options(populate_existing=True)).one()


def sync_registry(session: Session) -> None:
    """Copies this file into the database. Running it again changes nothing."""
    providers = {s: _upsert(session, Provider, {"slug": s}, {"name": n}) for s, n in PROVIDERS.items()}
    for c in CHAINS.values():
        row = _upsert(session, Chain, {"slug": c.slug}, {"name": c.name, "family": c.family, "evm_chain_id": c.evm_chain_id, "enabled": c.enabled})
        _upsert(session, Asset, {"chain_id": row.id, "address": NATIVE}, {"symbol": c.native_symbol, "name": f"{c.native_symbol} on {c.name}", "decimals": c.native_decimals, "is_native": True})
        for p, network in c.networks.items():
            _upsert(session, ProviderNetwork, {"provider_id": providers[p].id, "chain_id": row.id}, {"network": network})
