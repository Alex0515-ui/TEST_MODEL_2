from datetime import datetime
from decimal import Decimal
from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator

from .models import ReservationStatus

MAX_ITEM_QUANTITY = 100_000
MAX_ITEMS = 100


class ProductOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    sku: str
    category: str
    price: Decimal
    quantity: int
    reserved: int
    available: int
    low_stock_threshold: int
    is_low_stock: bool


class ReservationItemIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    product_id: Annotated[int, Field(gt=0, strict=True)]
    quantity: Annotated[int, Field(gt=0, le=MAX_ITEM_QUANTITY, strict=True)]


class ReservationCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    customer: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
    items: Annotated[list[ReservationItemIn], Field(min_length=1, max_length=MAX_ITEMS)]

    @field_validator("items")
    @classmethod
    def no_duplicate_products(cls, items: list[ReservationItemIn]) -> list[ReservationItemIn]:
        seen: set[int] = set()
        dupes: set[int] = set()
        for item in items:
            (dupes if item.product_id in seen else seen).add(item.product_id)
        if dupes:
            ids = ", ".join(str(i) for i in sorted(dupes))
            raise ValueError(f"Duplicate product(s) in reservation: {ids}. Merge them into one line.")
        return items


class ReservationItemOut(BaseModel):
    id: int
    product_id: int
    product_name: str
    sku: str
    quantity: int
    unit_price: Decimal
    line_total: Decimal


class ReservationOut(BaseModel):
    id: int
    customer: str
    status: ReservationStatus
    created_at: datetime
    updated_at: datetime
    items: list[ReservationItemOut]
    total_units: int
    total_amount: Decimal


class StatsOut(BaseModel):
    total_products: int
    total_units: int
    reserved_units: int
    available_units: int
    low_stock_products: int
    active_reservations: int
    confirmed_reservations: int
    cancelled_reservations: int
    inventory_value: Decimal


class ErrorOut(BaseModel):
    detail: str
