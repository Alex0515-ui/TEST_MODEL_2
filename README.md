# StockFlow — Inventory & Reservation Management

A full-stack admin panel for stock levels and reservations:
FastAPI + SQLAlchemy 2.0 + SQLite on the backend, React + TypeScript + Vite on the frontend.

## Requirements
- Python 3.11+ (tested with 3.12)
- Node.js 20+ (tested with 22)

## Run

### 1. Backend (port 8010)
```bash
cd backend
python -m venv .venv
# Windows:  .venv\Scripts\activate      macOS/Linux:  source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --host 127.0.0.1 --port 8010
```
On first start the server creates `backend/stockflow.db` and seeds 11 demo products.
Data is kept between restarts. To start over, stop the server and delete `backend/stockflow.db*`.
Interactive API docs: http://127.0.0.1:8010/docs
(Optional: set `STOCKFLOW_DATABASE_URL` to use a different SQLite file.)

### 2. Frontend (port 5173)
```bash
cd frontend
npm install
npm run dev
```
Open http://localhost:5173. The Vite dev server proxies `/api` to `http://127.0.0.1:8010`.
To change the backend port, edit `frontend/vite.config.ts`.

## Tests
```bash
cd backend
pytest -q            # with the venv active; or: .venv/Scripts/python -m pytest -q
```
Each test gets its own temporary SQLite file, so tests never touch `stockflow.db`.

Frontend type-check and production build:
```bash
cd frontend
npm run build
```

## API
| Method | Path | Notes |
|---|---|---|
| GET | `/api/products?search=&category=` | search matches name or SKU (case-insensitive) |
| GET | `/api/categories` | distinct categories (for the filter) |
| GET | `/api/reservations?status=pending\|confirmed\|cancelled` | newest first |
| GET | `/api/reservations/{id}` | 404 if unknown |
| POST | `/api/reservations` | `{"customer": "Acme", "items": [{"product_id": 1, "quantity": 2}]}` → 201 |
| POST | `/api/reservations/{id}/confirm` | pending only, otherwise 409 |
| POST | `/api/reservations/{id}/cancel` | pending only, otherwise 409 |
| GET | `/api/stats` | dashboard numbers |

Errors always look like `{"detail": "<readable message>"}`:
- **422**: invalid payload (empty items, quantity ≤ 0 or not an integer, duplicate products, unknown fields, unknown product id)
- **409**: not enough stock, or the reservation is already confirmed/cancelled
- **404**: reservation not found

## Business rules and data integrity
- `available = quantity - reserved`.
- **Create**: increases `reserved` only. **Confirm**: decreases both `quantity` and `reserved`. **Cancel**: decreases `reserved`.
- One reservation is one transaction: if any line fails, the whole reservation is rejected and no stock changes.
- **Concurrency**: every transaction opens with `BEGIN IMMEDIATE`, which takes SQLite's write lock up front, so check-then-update cannot interleave between requests (WAL mode and a 30 s busy timeout are set). As a second guard, every stock UPDATE is conditional (`WHERE quantity - reserved >= :qty`) and its row count is checked. The schema also has CHECK constraints (`0 <= reserved <= quantity`).
- Each reservation line stores the unit price at the time it was reserved.

## Project layout
```
backend/
  app/database.py   engine, BEGIN IMMEDIATE / WAL setup, session dependency
  app/models.py     Product, Reservation, ReservationItem (with constraints)
  app/schemas.py    Pydantic request/response models and validation
  app/services.py   business logic and transactions
  app/seed.py       demo data
  app/main.py       FastAPI app factory, routes, error handlers
  tests/            pytest suite (isolated temp DB per test)
frontend/
  src/api.ts        typed API client
  src/hooks.ts      useAsync / useDebounced
  src/components/   toasts, loading/empty/error states, badges
  src/pages/        Dashboard, Inventory, Reservations, NewReservation
```
