"""The API. Run it with: uvicorn app.api.main:app --host 127.0.0.1 --port 8000

It has no sign-in, so it must only listen on this computer. It reads and collects data. It cannot trade.
"""
from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse
from sqlalchemy.exc import OperationalError
from starlette.exceptions import HTTPException as AnyHTTPException

from app.api import jobs, markets, portfolios, research, system
from app.api.schemas import ErrorOut
from app.config import settings

ERRORS = {code: {"model": ErrorOut} for code in (404, 409, 422, 503)}
CODES = {404: "not_found", 405: "not_allowed", 409: "busy", 422: "invalid_request", 503: "unavailable"}
app = FastAPI(title="Market data", version="1.0.0", description="Crypto market data for research. It cannot trade.")
for module in (system, markets, jobs, research, portfolios):
    app.include_router(module.router, responses=ERRORS)


def problem(status: int, message: str, details: list | None = None) -> JSONResponse:
    return JSONResponse({"error": {"code": CODES.get(status, "error"), "message": message, "details": details or []}}, status)


@app.exception_handler(AnyHTTPException)
def http_problem(_: Request, e: AnyHTTPException) -> JSONResponse:
    return problem(e.status_code, str(e.detail))


@app.exception_handler(RequestValidationError)
def bad_request(_: Request, e: RequestValidationError) -> JSONResponse:
    return problem(422, "The request isn't right", [{"where": ".".join(map(str, x["loc"])), "what": x["msg"]} for x in e.errors()])


@app.exception_handler(OperationalError)
def no_database(_: Request, e: OperationalError) -> JSONResponse:
    return problem(503, "The database can't be reached")


@app.exception_handler(Exception)
def unexpected(_: Request, e: Exception) -> JSONResponse:
    return problem(500, "Something went wrong here. It was not your request")


@app.get("/", include_in_schema=False)
def site() -> FileResponse:
    """The website itself, so on this computer the page can talk to the API."""
    if not settings().site_file.is_file():
        raise HTTPException(404, "The page is not built yet. Run: node botarena/build.mjs")
    return FileResponse(settings().site_file)
