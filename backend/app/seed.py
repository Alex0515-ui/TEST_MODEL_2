from decimal import Decimal

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .models import Product

DEMO_PRODUCTS: list[dict] = [
    dict(name="Wireless Mouse M220", sku="ELE-MOU-220", category="Electronics", price="24.99", quantity=140, low_stock_threshold=20),
    dict(name="Mechanical Keyboard K8", sku="ELE-KEY-008", category="Electronics", price="89.00", quantity=35, low_stock_threshold=10),
    dict(name="USB-C Hub 7-in-1", sku="ELE-HUB-071", category="Electronics", price="45.50", quantity=8, low_stock_threshold=10),
    dict(name='27" 4K Monitor', sku="ELE-MON-274", category="Electronics", price="329.00", quantity=12, low_stock_threshold=5),
    dict(name="Ergonomic Office Chair", sku="FUR-CHR-001", category="Furniture", price="249.00", quantity=18, low_stock_threshold=5),
    dict(name="Standing Desk 140cm", sku="FUR-DSK-140", category="Furniture", price="499.00", quantity=4, low_stock_threshold=5),
    dict(name="A4 Copy Paper (500 sheets)", sku="OFF-PAP-A4", category="Office Supplies", price="6.49", quantity=600, low_stock_threshold=100),
    dict(name="Gel Pen Set (12 pcs)", sku="OFF-PEN-012", category="Office Supplies", price="9.90", quantity=75, low_stock_threshold=25),
    dict(name="Stainless Water Bottle", sku="LIF-BOT-750", category="Lifestyle", price="19.00", quantity=2, low_stock_threshold=10),
    dict(name="Noise-Cancelling Headphones", sku="ELE-HDP-500", category="Electronics", price="199.99", quantity=0, low_stock_threshold=5),
    dict(name="Desk Lamp LED", sku="FUR-LMP-010", category="Furniture", price="39.00", quantity=52, low_stock_threshold=10),
]


def seed_if_empty(session: Session) -> int:
    if session.scalar(select(func.count(Product.id))):
        session.rollback()
        return 0
    for row in DEMO_PRODUCTS:
        session.add(Product(**{**row, "price": Decimal(row["price"]), "reserved": 0}))
    session.commit()
    return len(DEMO_PRODUCTS)
