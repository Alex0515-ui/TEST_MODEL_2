from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Annotated

from fastapi import Depends, FastAPI, Query, Request
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import Engine
from sqlalchemy.orm import Session, sessionmaker

from . import services
from .database import Base, engine as default_engine, get_session
from .models import ReservationStatus
from .schemas import ErrorOut, ProductOut, ReservationCreate, ReservationOut, StatsOut
from .seed import seed_if_empty

SessionDep = Annotated[Session, Depends(get_session)]
ERRORS = {404: {"model": ErrorOut}, 409: {"model": ErrorOut}, 422: {"model": ErrorOut}}


def init_db(engine: Engine) -> None:
    Base.metadata.create_all(engine)
    with sessionmaker(bind=engine)() as session:
        seed_if_empty(session)


def create_app(engine: Engine = default_engine, seed: bool = True) -> FastAPI:
    @asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncIterator[None]:
        if seed:
            init_db(engine)
        else:
            Base.metadata.create_all(engine)
        yield

    app = FastAPI(title="StockFlow API", version="1.0.0", lifespan=lifespan)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
        allow_methods=["*"],
        allow_headers=["*"],
    )

    @app.exception_handler(services.DomainError)
    async def domain_error_handler(_: Request, exc: services.DomainError) -> JSONResponse:
        return JSONResponse(status_code=exc.status_code, content={"detail": exc.message})

    @app.exception_handler(RequestValidationError)
    async def validation_error_handler(_: Request, exc: RequestValidationError) -> JSONResponse:
        messages = []
        for err in exc.errors():
            loc = ".".join(str(p) for p in err["loc"] if p not in ("body", "query", "path"))
            msg = str(err["msg"]).removeprefix("Value error, ")
            messages.append(f"{loc}: {msg}" if loc else msg)
        return JSONResponse(
            status_code=422,
            content={"detail": "; ".join(messages) or "Invalid request", "errors": jsonable(exc.errors())},
        )

    @app.get("/api/health")
    def health() -> dict[str, str]:
        return {"status": "ok"}

    @app.get("/api/products", response_model=list[ProductOut])
    def list_products(
        session: SessionDep,
        search: Annotated[str | None, Query(max_length=100)] = None,
        category: Annotated[str | None, Query(max_length=100)] = None,
    ) -> list[ProductOut]:
        return [services.product_out(p) for p in services.list_products(session, search, category)]

    @app.get("/api/categories", response_model=list[str])
    def list_categories(session: SessionDep) -> list[str]:
        return services.list_categories(session)

    @app.get("/api/reservations", response_model=list[ReservationOut])
    def list_reservations(
        session: SessionDep, status: ReservationStatus | None = None
    ) -> list[ReservationOut]:
        return [services.reservation_out(r) for r in services.list_reservations(session, status)]

    @app.get("/api/reservations/{reservation_id}", response_model=ReservationOut, responses=ERRORS)
    def get_reservation(reservation_id: int, session: SessionDep) -> ReservationOut:
        return services.reservation_out(services.get_reservation(session, reservation_id))

    @app.post("/api/reservations", response_model=ReservationOut, status_code=201, responses=ERRORS)
    def create_reservation(data: ReservationCreate, session: SessionDep) -> ReservationOut:
        return services.reservation_out(services.create_reservation(session, data))

    @app.post("/api/reservations/{reservation_id}/confirm", response_model=ReservationOut, responses=ERRORS)
    def confirm_reservation(reservation_id: int, session: SessionDep) -> ReservationOut:
        return services.reservation_out(services.confirm_reservation(session, reservation_id))

    @app.post("/api/reservations/{reservation_id}/cancel", response_model=ReservationOut, responses=ERRORS)
    def cancel_reservation(reservation_id: int, session: SessionDep) -> ReservationOut:
        return services.reservation_out(services.cancel_reservation(session, reservation_id))

    @app.get("/api/stats", response_model=StatsOut)
    def stats(session: SessionDep) -> StatsOut:
        return services.get_stats(session)

    return app


def jsonable(errors: object) -> object:
    return jsonable_encoder(errors, custom_encoder={Exception: str})


app = create_app()
