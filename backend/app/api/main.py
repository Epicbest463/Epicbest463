"""The API. Run it with: uvicorn app.api.main:app --host 127.0.0.1"""
from datetime import UTC, datetime, timedelta
from typing import Annotated, Any

from fastapi import Depends, FastAPI, Response
from pydantic import BaseModel, ConfigDict
from sqlalchemy import func, select, text
from sqlalchemy.dialects.postgresql import distinct_on
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.db import get_session
from app.models import Chain, IngestionRun, Provider

app = FastAPI(title="Market data", version="0.1.0", description="Market data for research. It cannot trade.")
DB = Annotated[Session, Depends(get_session)]


class Health(BaseModel):
    status: str
    database: str


class ChainOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    slug: str
    name: str
    family: str
    evm_chain_id: int | None
    enabled: bool


class ChainList(BaseModel):
    data: list[ChainOut]


@app.get("/api/v1/health")
def health(session: DB, response: Response) -> Health:
    """Says 503 when the database can't be reached."""
    try:
        session.execute(text("SELECT 1"))
    except SQLAlchemyError:
        response.status_code = 503
        return Health(status="down", database="unreachable")
    return Health(status="ok", database="ok")


@app.get("/api/v1/chains")
def chains(session: DB) -> ChainList:
    return ChainList(data=[ChainOut.model_validate(c) for c in session.scalars(select(Chain).order_by(Chain.enabled.desc(), Chain.slug))])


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


STALE = timedelta(hours=3)


@app.get("/api/v1/system/status")
def system_status(session: DB) -> SystemStatus:
    """The newest result of every job, per provider and chain. Data older than 3 hours is called stale, never live."""
    now, key = datetime.now(UTC), (IngestionRun.kind, IngestionRun.provider_id, IngestionRun.chain_id)
    times = {tuple(r[:3]): (r[3], r[4]) for r in session.execute(select(
        *key, func.max(IngestionRun.finished_at).filter(IngestionRun.status == "SUCCESS"),
        func.max(IngestionRun.finished_at).filter(IngestionRun.saved > 0)).group_by(*key))}
    jobs = []
    for run, chain_slug, provider in session.execute(
            select(IngestionRun, Chain.slug, Provider.slug).join(Chain).join(Provider).ext(distinct_on(*key)).order_by(*key, IngestionRun.started_at.desc())):
        ok, saved = times[run.kind, run.provider_id, run.chain_id]
        jobs.append(JobStatus(kind=run.kind, chain=chain_slug, provider=provider, status=run.status, last_attempt=run.started_at, last_success=ok, last_saved=saved,
                              stale=run.kind == "snapshots" and (saved is None or now - saved > STALE), processed=run.processed, saved=run.saved,
                              rejected=run.rejected, missing=run.missing, errors=run.errors, note=run.note))
    good = jobs and all(j.status in ("SUCCESS", "SKIPPED") and not j.stale for j in jobs)
    return SystemStatus(status="ok" if good else "attention" if jobs else "no data", checked_at=now, jobs=sorted(jobs, key=lambda j: (j.kind, j.chain, j.provider)))
