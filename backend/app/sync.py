"""Copies the chain registry into the database: python -m app.sync"""
from sqlalchemy.orm import Session

from app.chains.registry import CHAINS, sync_registry
from app.db import engine

if __name__ == "__main__":
    with Session(engine()) as session, session.begin():
        sync_registry(session)
    print(len(CHAINS), "chains in the database")
