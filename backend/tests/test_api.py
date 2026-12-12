import threading
from concurrent.futures import ThreadPoolExecutor

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import update
from sqlalchemy.orm import Session, sessionmaker

from app import services
from app.models import Product
from app.schemas import ReservationCreate
from tests.conftest import get_product

MOUSE = "ELE-MOU-220"  # quantity 140
KEYBOARD = "ELE-KEY-008"  # quantity 35
HUB = "ELE-HUB-071"  # quantity 8
DESK = "FUR-DSK-140"  # quantity 4


def reserve(client: TestClient, items: list[tuple[int, int]], customer: str = "Acme Corp"):
    return client.post(
        "/api/reservations",
        json={"customer": customer, "items": [{"product_id": p, "quantity": q} for p, q in items]},
    )


# ---------- products / stats ----------


def test_seed_and_product_fields(client: TestClient, products: dict[str, dict]) -> None:
    assert 8 <= len(products) <= 12
    mouse = products[MOUSE]
    assert mouse["quantity"] == 140 and mouse["reserved"] == 0 and mouse["available"] == 140


def test_product_search_and_category_filter(client: TestClient) -> None:
    by_name = client.get("/api/products", params={"search": "keyboard"}).json()
    assert [p["sku"] for p in by_name] == [KEYBOARD]
    by_sku = client.get("/api/products", params={"search": "fur-"}).json()
    assert by_sku and all(p["category"] == "Furniture" for p in by_sku)
    cat = client.get("/api/products", params={"category": "Electronics"}).json()
    assert cat and all(p["category"] == "Electronics" for p in cat)
    assert client.get("/api/products", params={"search": "zzz-nothing"}).json() == []


def test_stats(client: TestClient, products: dict[str, dict]) -> None:
    reserve(client, [(products[MOUSE]["id"], 10)])
    stats = client.get("/api/stats").json()
    assert stats["total_products"] == len(products)
    assert stats["total_units"] == sum(p["quantity"] for p in products.values())
    assert stats["reserved_units"] == 10
    assert stats["active_reservations"] == 1


# ---------- reservation lifecycle ----------


def test_create_reservation_success(client: TestClient, products: dict[str, dict]) -> None:
    mouse, kb = products[MOUSE], products[KEYBOARD]
    res = reserve(client, [(mouse["id"], 5), (kb["id"], 3)])
    assert res.status_code == 201, res.text
    body = res.json()
    assert body["status"] == "pending"
    assert body["total_units"] == 8
    assert float(body["total_amount"]) == pytest.approx(5 * 24.99 + 3 * 89.00)

    after = {p["sku"]: p for p in client.get("/api/products").json()}
    assert after[MOUSE]["quantity"] == 140  # physical stock unchanged
    assert after[MOUSE]["reserved"] == 5
    assert after[MOUSE]["available"] == 135
    assert after[KEYBOARD]["reserved"] == 3

    fetched = client.get(f"/api/reservations/{body['id']}")
    assert fetched.status_code == 200 and len(fetched.json()["items"]) == 2


def test_insufficient_stock_rejected(client: TestClient, products: dict[str, dict]) -> None:
    hub = products[HUB]
    res = reserve(client, [(hub["id"], 9)])
    assert res.status_code == 409
    assert "Insufficient stock" in res.json()["detail"]
    assert client.get("/api/reservations").json() == []

    # Reserved stock also counts: 5 reserved leaves only 3 available.
    assert reserve(client, [(hub["id"], 5)]).status_code == 201
    assert reserve(client, [(hub["id"], 4)]).status_code == 409
    assert reserve(client, [(hub["id"], 3)]).status_code == 201


def test_confirm_reservation(client: TestClient, products: dict[str, dict]) -> None:
    mouse = products[MOUSE]
    rid = reserve(client, [(mouse["id"], 10)]).json()["id"]
    res = client.post(f"/api/reservations/{rid}/confirm")
    assert res.status_code == 200 and res.json()["status"] == "confirmed"
    after = {p["sku"]: p for p in client.get("/api/products").json()}[MOUSE]
    assert (after["quantity"], after["reserved"], after["available"]) == (130, 0, 130)


def test_cancel_reservation(client: TestClient, products: dict[str, dict]) -> None:
    mouse = products[MOUSE]
    rid = reserve(client, [(mouse["id"], 10)]).json()["id"]
    res = client.post(f"/api/reservations/{rid}/cancel")
    assert res.status_code == 200 and res.json()["status"] == "cancelled"
    after = {p["sku"]: p for p in client.get("/api/products").json()}[MOUSE]
    assert (after["quantity"], after["reserved"], after["available"]) == (140, 0, 140)


@pytest.mark.parametrize(
    "first,second",
    [("confirm", "confirm"), ("confirm", "cancel"), ("cancel", "cancel"), ("cancel", "confirm")],
)
def test_repeat_operation_on_finalized_reservation(
    client: TestClient, products: dict[str, dict], first: str, second: str
) -> None:
    mouse = products[MOUSE]
    rid = reserve(client, [(mouse["id"], 10)]).json()["id"]
    assert client.post(f"/api/reservations/{rid}/{first}").status_code == 200
    snapshot = client.get("/api/products").json()
    res = client.post(f"/api/reservations/{rid}/{second}")
    assert res.status_code == 409
    assert "already" in res.json()["detail"]
    assert client.get("/api/products").json() == snapshot  # no stock change


def test_unknown_reservation_returns_404(client: TestClient) -> None:
    assert client.get("/api/reservations/999").status_code == 404
    assert client.post("/api/reservations/999/confirm").status_code == 404
    assert client.post("/api/reservations/999/cancel").status_code == 404


def test_filter_reservations_by_status(client: TestClient, products: dict[str, dict]) -> None:
    mid = products[MOUSE]["id"]
    r1 = reserve(client, [(mid, 1)]).json()["id"]
    r2 = reserve(client, [(mid, 1)]).json()["id"]
    reserve(client, [(mid, 1)])
    client.post(f"/api/reservations/{r1}/confirm")
    client.post(f"/api/reservations/{r2}/cancel")
    assert len(client.get("/api/reservations").json()) == 3
    for status in ("pending", "confirmed", "cancelled"):
        rows = client.get("/api/reservations", params={"status": status}).json()
        assert len(rows) == 1 and rows[0]["status"] == status
    assert client.get("/api/reservations", params={"status": "bogus"}).status_code == 422


# ---------- atomicity ----------


def test_multi_item_reservation_is_atomic(client: TestClient, products: dict[str, dict]) -> None:
    mouse, kb, desk = products[MOUSE], products[KEYBOARD], products[DESK]
    before = client.get("/api/products").json()
    # First two lines are fine, the last one exceeds stock -> whole request rejected.
    res = reserve(client, [(mouse["id"], 10), (kb["id"], 5), (desk["id"], 5)])
    assert res.status_code == 409
    assert DESK in res.json()["detail"]
    assert client.get("/api/products").json() == before
    assert client.get("/api/reservations").json() == []


def test_unknown_product_rolls_back_everything(client: TestClient, products: dict[str, dict]) -> None:
    before = client.get("/api/products").json()
    res = reserve(client, [(products[MOUSE]["id"], 1), (9999, 1)])
    assert res.status_code == 422
    assert "9999" in res.json()["detail"]
    assert client.get("/api/products").json() == before


def test_failure_mid_write_rolls_back(
    session_factory: sessionmaker[Session], products: dict[str, dict], monkeypatch: pytest.MonkeyPatch
) -> None:
    """Even if the DB rejects a later line after earlier UPDATEs ran, nothing is committed."""
    mouse, desk = products[MOUSE], products[DESK]
    data = ReservationCreate.model_validate(
        {"customer": "X", "items": [{"product_id": mouse["id"], "quantity": 3},
                                     {"product_id": desk["id"], "quantity": 2}]}
    )
    real_execute = Session.execute
    calls = {"n": 0}

    def flaky_execute(self, stmt, *args, **kwargs):  # type: ignore[no-untyped-def]
        result = real_execute(self, stmt, *args, **kwargs)
        if getattr(stmt, "is_update", False):
            calls["n"] += 1
            if calls["n"] == 2:
                # Simulate another writer draining stock between check and update.
                real_execute(self, update(Product).where(Product.id == desk["id"]).values(reserved=4))
                return real_execute(
                    self,
                    update(Product).where(Product.id == desk["id"], Product.quantity - Product.reserved >= 2)
                    .values(reserved=Product.reserved + 2),
                )
        return result

    monkeypatch.setattr(Session, "execute", flaky_execute)
    with session_factory() as s, pytest.raises(services.ConflictError):
        services.create_reservation(s, data)
    monkeypatch.undo()
    assert get_product(session_factory, mouse["id"]).reserved == 0
    assert get_product(session_factory, desk["id"]).reserved == 0


# ---------- concurrency ----------


def test_concurrent_reservations_never_oversell(
    session_factory: sessionmaker[Session], products: dict[str, dict]
) -> None:
    desk = products[DESK]  # 4 units in stock
    workers = 12
    barrier = threading.Barrier(workers)

    def attempt(i: int) -> str:
        data = ReservationCreate.model_validate(
            {"customer": f"C{i}", "items": [{"product_id": desk["id"], "quantity": 1}]}
        )
        barrier.wait()
        with session_factory() as s:
            try:
                services.create_reservation(s, data)
                return "ok"
            except services.ConflictError:
                return "conflict"

    with ThreadPoolExecutor(max_workers=workers) as pool:
        outcomes = list(pool.map(attempt, range(workers)))

    assert outcomes.count("ok") == 4
    assert outcomes.count("conflict") == workers - 4
    p = get_product(session_factory, desk["id"])
    assert (p.quantity, p.reserved) == (4, 4)


def test_concurrent_confirm_only_applies_once(
    client: TestClient, session_factory: sessionmaker[Session], products: dict[str, dict]
) -> None:
    mouse = products[MOUSE]
    rid = reserve(client, [(mouse["id"], 10)]).json()["id"]
    workers = 8
    barrier = threading.Barrier(workers)

    def attempt(_: int) -> str:
        barrier.wait()
        with session_factory() as s:
            try:
                services.confirm_reservation(s, rid)
                return "ok"
            except services.ConflictError:
                return "conflict"

    with ThreadPoolExecutor(max_workers=workers) as pool:
        outcomes = list(pool.map(attempt, range(workers)))
    assert outcomes.count("ok") == 1
    p = get_product(session_factory, mouse["id"])
    assert (p.quantity, p.reserved) == (130, 0)


# ---------- validation ----------


@pytest.mark.parametrize(
    "payload",
    [
        {"customer": "A", "items": []},  # empty reservation
        {"customer": "A"},  # missing items
        {"customer": "", "items": [{"product_id": 1, "quantity": 1}]},  # empty customer
        {"customer": "   ", "items": [{"product_id": 1, "quantity": 1}]},  # blank customer
        {"customer": "A", "items": [{"product_id": 1, "quantity": 0}]},
        {"customer": "A", "items": [{"product_id": 1, "quantity": -3}]},
        {"customer": "A", "items": [{"product_id": 1, "quantity": 1.5}]},
        {"customer": "A", "items": [{"product_id": 1, "quantity": "2"}]},
        {"customer": "A", "items": [{"product_id": 1, "quantity": True}]},
        {"customer": "A", "items": [{"product_id": 1, "quantity": 10_000_000}]},
        {"customer": "A", "items": [{"product_id": 0, "quantity": 1}]},
        {"customer": "A", "items": [{"product_id": 1}]},
        {"customer": "A", "items": [{"product_id": 1, "quantity": 1, "extra": 1}]},
        {"customer": "A", "items": "nope"},
    ],
)
def test_invalid_payloads_rejected(client: TestClient, payload: dict) -> None:
    before = client.get("/api/products").json()
    res = client.post("/api/reservations", json=payload)
    assert res.status_code == 422, res.text
    assert isinstance(res.json()["detail"], str) and res.json()["detail"]
    assert client.get("/api/products").json() == before


def test_duplicate_items_rejected(client: TestClient, products: dict[str, dict]) -> None:
    mid = products[MOUSE]["id"]
    res = reserve(client, [(mid, 1), (mid, 2)])
    assert res.status_code == 422
    assert "Duplicate" in res.json()["detail"]
    assert client.get("/api/reservations").json() == []


def test_malformed_json_rejected(client: TestClient) -> None:
    res = client.post(
        "/api/reservations", content="{not json", headers={"Content-Type": "application/json"}
    )
    assert res.status_code == 422
