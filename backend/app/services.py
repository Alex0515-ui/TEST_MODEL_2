"""Business logic for inventory and reservations.

All stock mutations run inside a single transaction that begins with
``BEGIN IMMEDIATE`` (see database.py), so the check-then-update sequence is
atomic with respect to other writers. Each stock UPDATE is also conditional
(``WHERE available >= qty``) and its rowcount is verified, and the schema has
CHECK constraints, so an inconsistency can never be committed silently.
"""

from collections.abc import Sequence
from datetime import datetime, timezone
from decimal import Decimal

from sqlalchemy import func, or_, select, update
from sqlalchemy.orm import Session

from .models import Product, Reservation, ReservationItem, ReservationStatus
from .schemas import (
    ProductOut,
    ReservationCreate,
    ReservationItemOut,
    ReservationOut,
    StatsOut,
)


class DomainError(Exception):
    status_code = 400

    def __init__(self, message: str) -> None:
        super().__init__(message)
        self.message = message


class NotFoundError(DomainError):
    status_code = 404


class ConflictError(DomainError):
    status_code = 409


class UnprocessableError(DomainError):
    status_code = 422


# ---------- serialisation ----------


def _utc(dt: datetime) -> datetime:
    # SQLite drops tzinfo; values are always stored in UTC.
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def product_out(p: Product) -> ProductOut:
    return ProductOut(
        id=p.id,
        name=p.name,
        sku=p.sku,
        category=p.category,
        price=p.price,
        quantity=p.quantity,
        reserved=p.reserved,
        available=p.available,
        low_stock_threshold=p.low_stock_threshold,
        is_low_stock=p.available <= p.low_stock_threshold,
    )


def reservation_out(r: Reservation) -> ReservationOut:
    items = [
        ReservationItemOut(
            id=i.id,
            product_id=i.product_id,
            product_name=i.product.name,
            sku=i.product.sku,
            quantity=i.quantity,
            unit_price=i.unit_price,
            line_total=i.unit_price * i.quantity,
        )
        for i in r.items
    ]
    return ReservationOut(
        id=r.id,
        customer=r.customer,
        status=r.status,
        created_at=_utc(r.created_at),
        updated_at=_utc(r.updated_at),
        items=items,
        total_units=sum(i.quantity for i in items),
        total_amount=sum((i.line_total for i in items), Decimal("0")),
    )


# ---------- products ----------


def list_products(
    session: Session, search: str | None = None, category: str | None = None
) -> Sequence[Product]:
    stmt = select(Product).order_by(Product.name)
    if search and search.strip():
        pattern = f"%{search.strip().lower()}%"
        stmt = stmt.where(
            or_(func.lower(Product.name).like(pattern), func.lower(Product.sku).like(pattern))
        )
    if category:
        stmt = stmt.where(Product.category == category)
    return session.scalars(stmt).all()


def list_categories(session: Session) -> list[str]:
    return list(session.scalars(select(Product.category).distinct().order_by(Product.category)))


# ---------- reservations ----------


def list_reservations(
    session: Session, status: ReservationStatus | None = None
) -> Sequence[Reservation]:
    stmt = select(Reservation).order_by(Reservation.created_at.desc(), Reservation.id.desc())
    if status is not None:
        stmt = stmt.where(Reservation.status == status)
    return session.scalars(stmt).all()


def get_reservation(session: Session, reservation_id: int) -> Reservation:
    reservation = session.get(Reservation, reservation_id)
    if reservation is None:
        raise NotFoundError(f"Reservation {reservation_id} not found")
    return reservation


def create_reservation(session: Session, data: ReservationCreate) -> Reservation:
    try:
        # Deterministic order keeps lock/update order stable.
        lines = sorted(data.items, key=lambda i: i.product_id)
        ids = [line.product_id for line in lines]
        products = {p.id: p for p in session.scalars(select(Product).where(Product.id.in_(ids)))}

        missing = [pid for pid in ids if pid not in products]
        if missing:
            raise UnprocessableError(
                f"Unknown product id(s): {', '.join(map(str, missing))}"
            )

        shortages = [
            f"{products[l.product_id].sku} (requested {l.quantity}, available "
            f"{products[l.product_id].available})"
            for l in lines
            if l.quantity > products[l.product_id].available
        ]
        if shortages:
            raise ConflictError("Insufficient stock: " + "; ".join(shortages))

        reservation = Reservation(customer=data.customer, status=ReservationStatus.PENDING)
        for line in lines:
            result = session.execute(
                update(Product)
                .where(
                    Product.id == line.product_id,
                    Product.quantity - Product.reserved >= line.quantity,
                )
                .values(reserved=Product.reserved + line.quantity)
                .execution_options(synchronize_session=False)
            )
            if result.rowcount != 1:  # defensive: stock changed under us
                raise ConflictError(
                    f"Insufficient stock for {products[line.product_id].sku}"
                )
            reservation.items.append(
                ReservationItem(
                    product_id=line.product_id,
                    quantity=line.quantity,
                    unit_price=products[line.product_id].price,
                )
            )
        session.add(reservation)
        session.commit()
    except Exception:
        session.rollback()
        raise
    session.refresh(reservation)
    return reservation


def _finalize(session: Session, reservation_id: int, target: ReservationStatus) -> Reservation:
    try:
        reservation = get_reservation(session, reservation_id)
        if reservation.status != ReservationStatus.PENDING:
            raise ConflictError(
                f"Reservation {reservation_id} is already {reservation.status.value}; "
                f"only pending reservations can be {target.value}"
            )
        for item in reservation.items:
            if target == ReservationStatus.CONFIRMED:
                stmt = (
                    update(Product)
                    .where(
                        Product.id == item.product_id,
                        Product.reserved >= item.quantity,
                        Product.quantity >= item.quantity,
                    )
                    .values(
                        quantity=Product.quantity - item.quantity,
                        reserved=Product.reserved - item.quantity,
                    )
                )
            else:
                stmt = (
                    update(Product)
                    .where(Product.id == item.product_id, Product.reserved >= item.quantity)
                    .values(reserved=Product.reserved - item.quantity)
                )
            result = session.execute(stmt.execution_options(synchronize_session=False))
            if result.rowcount != 1:
                raise ConflictError(
                    f"Stock inconsistency detected for product {item.product_id}"
                )
        reservation.status = target
        session.commit()
    except Exception:
        session.rollback()
        raise
    session.expire_all()
    return get_reservation(session, reservation_id)


def confirm_reservation(session: Session, reservation_id: int) -> Reservation:
    return _finalize(session, reservation_id, ReservationStatus.CONFIRMED)


def cancel_reservation(session: Session, reservation_id: int) -> Reservation:
    return _finalize(session, reservation_id, ReservationStatus.CANCELLED)


# ---------- stats ----------


def get_stats(session: Session) -> StatsOut:
    total_products, total_units, reserved_units, value = session.execute(
        select(
            func.count(Product.id),
            func.coalesce(func.sum(Product.quantity), 0),
            func.coalesce(func.sum(Product.reserved), 0),
            func.coalesce(func.sum(Product.price * Product.quantity), 0),
        )
    ).one()
    low_stock = session.scalar(
        select(func.count(Product.id)).where(
            Product.quantity - Product.reserved <= Product.low_stock_threshold
        )
    )
    counts = dict(
        session.execute(
            select(Reservation.status, func.count(Reservation.id)).group_by(Reservation.status)
        ).all()
    )
    return StatsOut(
        total_products=total_products,
        total_units=total_units,
        reserved_units=reserved_units,
        available_units=total_units - reserved_units,
        low_stock_products=low_stock or 0,
        active_reservations=counts.get(ReservationStatus.PENDING, 0),
        confirmed_reservations=counts.get(ReservationStatus.CONFIRMED, 0),
        cancelled_reservations=counts.get(ReservationStatus.CANCELLED, 0),
        inventory_value=Decimal(str(value)).quantize(Decimal("0.01")),
    )
