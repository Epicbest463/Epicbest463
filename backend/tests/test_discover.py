from sqlalchemy import select

from app.chains.discover import discover, restore, save
from app.chains.registry import CHAINS
from app.models import Chain, Provider
from app.providers.base import Networks, ProviderError
from tests.test_api import api, data  # noqa: F401 - api is a fixture


class Says:
    def __init__(self, slug, without=(), extra=(), whole=True, down=False):
        self.slug, self.down = slug, down
        self.answer = Networks({c.networks[slug]: c.name for c in CHAINS.values() if c.slug not in without} | {x: x for x in extra}, whole)

    def networks(self):
        if self.down:
            raise ProviderError(self.slug, "timeout, after 5 tries")
        return self.answer


def test_all_names_work_and_nothing_is_switched_on(session, api):  # noqa: F811
    on = set(session.scalars(select(Chain.slug).where(Chain.enabled)))
    assert data(api, "/system/providers")[0]["chains"][0]["supported"] is None
    r = discover(session, [Says("geckoterminal", extra=["zeta", "sei"]), Says("dexscreener", whole=False)])
    assert (r.status, r.checked, r.found, r.errors) == ("SUCCESS", 16, 16, [])
    p = {x["slug"]: x for x in data(api, "/system/providers")}
    assert all(c["supported"] for x in p.values() for c in x["chains"]) and p["geckoterminal"]["other_chains"] == 2 and p["dexscreener"]["other_chains"] is None
    assert set(session.scalars(select(Chain.slug).where(Chain.enabled))) == on


def test_a_chain_that_is_gone_is_named(session, api):  # noqa: F811
    r = discover(session, [Says("geckoterminal", without=["base"]), Says("dexscreener")])
    assert r.status == "PARTIAL_SUCCESS" and r.lost == ["GeckoTerminal has no Base (base)"]
    assert [c["chain"] for x in data(api, "/system/providers") for c in x["chains"] if not c["supported"]] == ["base"]


def test_when_a_provider_is_down_its_last_list_stays(session):
    discover(session, [Says("geckoterminal")])
    old = session.scalars(select(Provider).filter_by(slug="geckoterminal")).one().chains_checked_at
    r = discover(session, [Says("geckoterminal", down=True), Says("dexscreener")])
    now = session.scalars(select(Provider).filter_by(slug="geckoterminal")).one()
    assert r.status == "PARTIAL_SUCCESS" and "timeout" in r.errors[0]["what"] and now.chains_checked_at == old and len(now.chains) == 8
    assert discover(session, [Says("geckoterminal", down=True)]).status == "FAILED"


def test_the_list_comes_back_from_the_file_but_never_replaces_a_newer_one(session, tmp_path):
    f = tmp_path / "providers.json"
    restore(session, f)
    discover(session, [Says("geckoterminal", extra=["zeta"])])
    save(session, f)
    row = session.scalars(select(Provider).filter_by(slug="geckoterminal")).one()
    names, row.chains, row.chains_whole, row.chains_checked_at = row.chains, None, None, None
    session.commit()
    restore(session, f)
    assert row.chains == names and row.chains_whole
    discover(session, [Says("geckoterminal")])
    restore(session, f)
    assert "zeta" not in row.chains
