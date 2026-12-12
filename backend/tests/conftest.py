from collections.abc import Iterator
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine
from sqlalchemy.orm import Session, sessionmaker

from app.database import get_session, make_engine
from app.main import create_app
from app.models import Product


@pytest.fixture()
def engine(tmp_path: Path) -> Iterator[Engine]:
    # A fresh file-backed DB per test: isolated from the working DB and
    # still exercises real SQLite locking for the concurrency tests.
    eng = make_engine(f"sqlite:///{tmp_path / 'test.db'}")
    yield eng
    eng.dispose()


@pytest.fixture()
def session_factory(engine: Engine) -> sessionmaker[Session]:
    return sessionmaker(bind=engine, expire_on_commit=False)


@pytest.fixture()
def client(engine: Engine, session_factory: sessionmaker[Session]) -> Iterator[TestClient]:
    app = create_app(engine=engine, seed=True)

    def _get_session() -> Iterator[Session]:
        with session_factory() as s:
            yield s

    app.dependency_overrides[get_session] = _get_session
    with TestClient(app) as c:
        yield c


@pytest.fixture()
def products(client: TestClient) -> dict[str, dict]:
    """Seeded products keyed by SKU."""
    return {p["sku"]: p for p in client.get("/api/products").json()}


def get_product(session_factory: sessionmaker[Session], product_id: int) -> Product:
    with session_factory() as s:
        p = s.get(Product, product_id)
        assert p is not None
        s.expunge(p)
        return p
