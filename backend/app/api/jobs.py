"""Data jobs, their problems, and datasets."""
from datetime import UTC, datetime
from pathlib import Path
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.markets import missing
from app.api.schemas import (DB, CheckOut, DatasetOut, DatasetRequest, JobRequest, Many, One, Paged, RunOut, Validation, page_of)
from app.config import settings
from app.datasets import service
from app.db import engine
from app.history import backfill
from app.ingestion import archive
from app.ingestion.collect import close_dead_runs
from app.models import Chain, DataQualityCheck, Dataset, IngestionRun, Pool, Provider
from app.providers.geckoterminal import GeckoTerminal

router = APIRouter(prefix="/api/v1", tags=["data jobs"])


def candle_provider() -> backfill.CandleProvider:
    return GeckoTerminal(per_minute=15)


def bind():
    return engine()


def candle_dir() -> Path:
    return settings().data_dir / "candles"


def _work(where, run_id: UUID, provider: backfill.CandleProvider, folder: Path) -> None:
    with Session(where, expire_on_commit=False) as session:
        archive.write(session, [backfill.work(session, run_id, provider)], folder)


def run_out(r: IngestionRun, chain: str, provider: str) -> RunOut:
    return RunOut(chain=chain, provider=provider, **{k: getattr(r, k) for k in RunOut.model_fields if k not in ("chain", "provider")})


def _runs():
    return select(IngestionRun, Chain.slug, Provider.slug).join(Chain, Chain.id == IngestionRun.chain_id).join(Provider, Provider.id == IngestionRun.provider_id)


@router.post("/ingestion/jobs", status_code=202)
def start_job(session: DB, job: JobRequest, tasks: BackgroundTasks, where: Annotated[object, Depends(bind)], provider: Annotated[object, Depends(candle_provider)],
              folder: Annotated[Path, Depends(candle_dir)]) -> One[RunOut]:
    """Starts a download and answers at once with its id. Ask /ingestion/jobs/{id} how it went."""
    if job.since > datetime.now(UTC):
        raise HTTPException(422, "since is in the future")
    if job.pool_ids:
        found = session.scalars(select(Pool.id).join(Chain).where(Pool.id.in_(job.pool_ids), Chain.slug == job.chain)).all()
        if len(found) != len(set(job.pool_ids)):
            raise HTTPException(422, "A pool doesn't exist on this chain")
    close_dead_runs(session, datetime.now(UTC))
    busy = session.scalars(select(IngestionRun.id).join(Chain).where(IngestionRun.kind == "candles", IngestionRun.status == "RUNNING", Chain.slug == job.chain)).first()
    if busy:
        raise HTTPException(409, f"Job {busy} is still busy with this chain")
    run = backfill.begin(session, job.provider, job.chain, job.timeframe, job.since, job.until, job.pool_ids)
    tasks.add_task(_work, where, run.id, provider, folder)
    return One(data=run_out(run, job.chain, job.provider))


@router.get("/ingestion/jobs")
def jobs(session: DB, paging: Paged, status: Literal["RUNNING", "SUCCESS", "PARTIAL_SUCCESS", "FAILED", "SKIPPED"] | None = None, kind: str | None = None) -> Many[RunOut]:
    q = _runs().order_by(IngestionRun.started_at.desc(), IngestionRun.id)
    q = q.where(IngestionRun.status == status) if status else q
    q = q.where(IngestionRun.kind == kind) if kind else q
    rows, page = page_of(session, q, paging)
    return Many(data=[run_out(*r) for r in rows], page=page)


@router.get("/ingestion/jobs/{job_id}")
def job(session: DB, job_id: UUID) -> One[RunOut]:
    row = session.execute(_runs().where(IngestionRun.id == job_id)).first()
    if not row:
        raise missing("job")
    return One(data=run_out(*row))


@router.get("/ingestion/quality")
def quality(session: DB, paging: Paged, severity: Literal["info", "warning", "error"] | None = None, check: str | None = None, run_id: UUID | None = None, pool_id: UUID | None = None) -> Many[CheckOut]:
    """Every problem found, newest first, with the record as it arrived."""
    q = select(DataQualityCheck).order_by(DataQualityCheck.created_at.desc(), DataQualityCheck.id)
    for column, value in ((DataQualityCheck.severity, severity), (DataQualityCheck.check_name, check), (DataQualityCheck.run_id, run_id), (DataQualityCheck.pool_id, pool_id)):
        q = q.where(column == value) if value is not None else q
    rows, page = page_of(session, q, paging)
    return Many(data=[CheckOut(**{k: getattr(c, k) for k in CheckOut.model_fields}) for c, in rows], page=page)


def data_dir() -> Path:
    return settings().data_dir / "datasets"


@router.post("/datasets", status_code=201)
def make_dataset(session: DB, d: DatasetRequest, response: Response, folder: Annotated[Path, Depends(data_dir)]) -> One[DatasetOut]:
    """Makes a new version, or gives back the newest one (200) when nothing changed."""
    before = datetime.now(UTC)
    try:
        made = service.create(session, d.name, d.kind, d.chains, d.since, d.until, d.timeframe)
    except service.Busy as problem:
        raise HTTPException(409, str(problem)) from None
    except ValueError as problem:
        raise HTTPException(422, str(problem)) from None
    service.write_file(made, folder)
    session.commit()
    if datetime.fromisoformat(made.definition["seen_until"]) < before:
        response.status_code = 200
    return One(data=DatasetOut.model_validate(made))


@router.get("/datasets")
def datasets(session: DB, paging: Paged) -> Many[DatasetOut]:
    rows, page = page_of(session, select(Dataset).order_by(Dataset.name, Dataset.version.desc()), paging)
    return Many(data=[DatasetOut.model_validate(x) for x, in rows], page=page)


def _dataset(session: Session, dataset_id: UUID) -> Dataset:
    d = session.get(Dataset, dataset_id)
    if not d:
        raise missing("dataset")
    return d


@router.get("/datasets/{dataset_id}")
def dataset(session: DB, dataset_id: UUID) -> One[DatasetOut]:
    return One(data=DatasetOut.model_validate(_dataset(session, dataset_id)))


@router.get("/datasets/{dataset_id}/versions")
def versions(session: DB, dataset_id: UUID, paging: Paged) -> Many[DatasetOut]:
    rows, page = page_of(session, select(Dataset).filter_by(name=_dataset(session, dataset_id).name).order_by(Dataset.version.desc()), paging)
    return Many(data=[DatasetOut.model_validate(x) for x, in rows], page=page)


@router.post("/datasets/{dataset_id}/validate")
def validate(session: DB, dataset_id: UUID) -> One[Validation]:
    """Works out the checksum again. valid = the data is still exactly what it was."""
    return One(data=Validation(**service.validate(session, _dataset(session, dataset_id))))
