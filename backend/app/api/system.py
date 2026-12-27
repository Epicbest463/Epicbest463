"""Is everything working?"""
from datetime import UTC, datetime
from typing import Any

from fastapi import APIRouter, Response
from pydantic import BaseModel
from sqlalchemy import func, select, text
from sqlalchemy.dialects.postgresql import distinct_on
from sqlalchemy.exc import SQLAlchemyError

from app.api.schemas import DB, Many, One, Page, is_stale
from app.models import Chain, IngestionRun, Provider, ProviderNetwork

router = APIRouter(prefix="/api/v1", tags=["system"])


class Health(BaseModel):
    status: str
    database: str


class JobStatus(BaseModel):
    kind: str
    chain: str
    provider: str
    status: str
    last_attempt: datetime
    last_success: datetime | None
    last_saved: datetime | None
    stale: bool
    processed: int
    saved: int
    rejected: int
    missing: int
    errors: list[Any]
    note: str | None


class SystemStatus(BaseModel):
    status: str
    checked_at: datetime
    jobs: list[JobStatus]


class ProviderChain(BaseModel):
    chain: str
    provider_name: str
    supported: bool | None  # null = never asked


class ProviderOut(BaseModel):
    """other_chains = chains the provider has and we don't know. null = it has no full list, or was never asked."""
    slug: str
    name: str
    networks: dict[str, str]
    chains: list[ProviderChain]
    chains_checked_at: datetime | None
    other_chains: int | None
    status: str
    last_attempt: datetime | None
    last_success: datetime | None
    rounds_24h: int
    failed_24h: int


@router.get("/health")
def health(session: DB, response: Response) -> One[Health]:
    """Says 503 when the database can't be reached."""
    try:
        session.execute(text("SELECT 1"))
    except SQLAlchemyError:
        response.status_code = 503
        return One(data=Health(status="down", database="unreachable"))
    return One(data=Health(status="ok", database="ok"))


def job_states(session) -> list[JobStatus]:
    key = (IngestionRun.kind, IngestionRun.provider_id, IngestionRun.chain_id)
    times = {tuple(r[:3]): (r[3], r[4]) for r in session.execute(select(
        *key, func.max(IngestionRun.finished_at).filter(IngestionRun.status == "SUCCESS"),
        func.max(IngestionRun.finished_at).filter(IngestionRun.saved > 0)).group_by(*key))}
    jobs = []
    for run, chain, provider in session.execute(select(IngestionRun, Chain.slug, Provider.slug).join(Chain, Chain.id == IngestionRun.chain_id)
                                                .join(Provider, Provider.id == IngestionRun.provider_id).ext(distinct_on(*key)).order_by(*key, IngestionRun.started_at.desc())):
        ok, saved = times[run.kind, run.provider_id, run.chain_id]
        jobs.append(JobStatus(chain=chain, provider=provider, last_attempt=run.started_at, last_success=ok, last_saved=saved, stale=run.kind == "snapshots" and is_stale(saved),
                              **{k: getattr(run, k) for k in ("kind", "status", "processed", "saved", "rejected", "missing", "errors", "note")}))
    return sorted(jobs, key=lambda j: (j.kind, j.chain, j.provider))


@router.get("/system/status")
def system_status(session: DB) -> One[SystemStatus]:
    """The newest result of every job, per provider and chain. Data older than 3 hours is called stale, never live."""
    jobs = job_states(session)
    good = all(j.status in ("SUCCESS", "SKIPPED", "RUNNING") and not j.stale for j in jobs)
    return One(data=SystemStatus(status="no data" if not jobs else "ok" if good else "attention", checked_at=datetime.now(UTC), jobs=jobs))


@router.get("/system/providers")
def providers(session: DB) -> Many[ProviderOut]:
    jobs, out = [j for j in job_states(session) if j.kind == "snapshots"], []
    day = func.now() - text("interval '24 hours'")
    for p in session.scalars(select(Provider).order_by(Provider.slug)):
        mine = [j for j in jobs if j.provider == p.slug]
        n, bad = session.execute(select(func.count(), func.count().filter(IngestionRun.status == "FAILED")).where(
            IngestionRun.provider_id == p.id, IngestionRun.kind == "snapshots", IngestionRun.started_at > day)).one()
        states = {j.status for j in mine}
        ours = dict(session.execute(select(Chain.slug, ProviderNetwork.network).join(Chain).filter(ProviderNetwork.provider_id == p.id).order_by(Chain.slug)).all())
        out.append(ProviderOut(
            slug=p.slug, name=p.name, networks=ours, chains_checked_at=p.chains_checked_at,
            chains=[ProviderChain(chain=c, provider_name=n, supported=None if p.chains is None else n in p.chains) for c, n in ours.items()],
            other_chains=len(p.chains.keys() - set(ours.values())) if p.chains is not None and p.chains_whole else None,
            status="no data" if not mine else "down" if states == {"FAILED"} else "stale" if all(j.stale for j in mine) else "trouble" if states & {"FAILED", "PARTIAL_SUCCESS"} else "ok",
            last_attempt=max((j.last_attempt for j in mine), default=None), last_success=max((j.last_success for j in mine if j.last_success), default=None), rounds_24h=n, failed_24h=bad))
    return Many(data=out, page=Page(limit=len(out), offset=0, total=len(out)))
