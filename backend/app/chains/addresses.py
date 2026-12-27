"""One spelling for every address, so the same coin is never stored twice."""
import re

from app.chains.registry import NATIVE, chain

_B58 = {c: i for i, c in enumerate("123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz")}
_EVM_TOKEN = re.compile(r"0x[0-9a-f]{40}")
_EVM_POOL = re.compile(r"0x(?:[0-9a-f]{40}|[0-9a-f]{64})")  # newer Uniswap pools have a 32-byte id, not an address
# Stand-ins that services use for a chain's own coin, which has no contract.
_NATIVE_ALIASES = {
    "evm": {"0x" + "0" * 40, "0x" + "e" * 40},
    "solana": {"1" * 32},
}


class BadAddress(ValueError):
    pass


def _solana_bytes(text: str) -> int | None:
    """How many bytes a base58 text holds, or None if it isn't base58."""
    n = 0
    for ch in text:
        if ch not in _B58:
            return None
        n = n * 58 + _B58[ch]
    return (n.bit_length() + 7) // 8 + len(text) - len(text.lstrip("1"))


def _canonical(slug: str, raw: str, evm: re.Pattern[str]) -> str:
    text, family = raw.strip(), chain(slug).family
    if family == "evm":
        text = text.lower()  # capitals are only a checksum there
        if evm.fullmatch(text):
            return text
    elif family == "solana" and 32 <= len(text) <= 44 and _solana_bytes(text) == 32:
        return text  # capitals are part of the address here
    raise BadAddress(f"Not a {slug} address: {raw!r}")


def asset_address(slug: str, raw: str) -> str:
    if raw.strip() == NATIVE:
        chain(slug)
        return NATIVE
    text = _canonical(slug, raw, _EVM_TOKEN)
    return NATIVE if text in _NATIVE_ALIASES[chain(slug).family] else text


def pool_address(slug: str, raw: str) -> str:
    return _canonical(slug, raw, _EVM_POOL)
