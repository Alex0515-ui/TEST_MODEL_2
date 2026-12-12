import { AlertTriangle, ArrowRight, Boxes, ClipboardList, Lock, Package } from 'lucide-react'
import { api, fmtMoney, fmtNum } from '../api'
import { useAsync } from '../hooks'
import { Empty, ErrorState, Loading, StatusBadge } from '../components/ui'
import type { Page } from '../App'

export function Dashboard({ refreshKey, go }: { refreshKey: number; go: (p: Page) => void }) {
  const stats = useAsync(() => api.stats(), [refreshKey])
  const products = useAsync(() => api.products(), [refreshKey])
  const pending = useAsync(() => api.reservations('pending'), [refreshKey])

  if (stats.error) return <ErrorState message={stats.error} onRetry={stats.reload} />
  if (!stats.data) return <Loading />
  const s = stats.data
  const lowStock = (products.data ?? []).filter((p) => p.is_low_stock).sort((a, b) => a.available - b.available)

  const cards = [
    { label: 'Total products', value: fmtNum(s.total_products), sub: `${s.low_stock_products} low on stock`, icon: Package, tone: 'indigo' },
    { label: 'Units on hand', value: fmtNum(s.total_units), sub: `${fmtMoney(s.inventory_value)} inventory value`, icon: Boxes, tone: 'blue' },
    { label: 'Reserved units', value: fmtNum(s.reserved_units), sub: `${fmtNum(s.available_units)} available to reserve`, icon: Lock, tone: 'amber' },
    { label: 'Active reservations', value: fmtNum(s.active_reservations), sub: `${s.confirmed_reservations} confirmed · ${s.cancelled_reservations} cancelled`, icon: ClipboardList, tone: 'green' },
  ] as const

  return (
    <div className="stack">
      <div className="cards">
        {cards.map((c) => (
          <div key={c.label} className="card stat">
            <div className={`stat-icon tone-${c.tone}`}>
              <c.icon size={20} />
            </div>
            <div>
              <div className="stat-label">{c.label}</div>
              <div className="stat-value">{c.value}</div>
              <div className="stat-sub">{c.sub}</div>
            </div>
          </div>
        ))}
      </div>

      <div className="grid-2">
        <section className="card">
          <header className="card-head">
            <h2><AlertTriangle size={18} className="text-amber" /> Low stock</h2>
            <button className="btn btn-ghost" onClick={() => go('inventory')}>
              Inventory <ArrowRight size={16} />
            </button>
          </header>
          {products.error ? (
            <ErrorState message={products.error} onRetry={products.reload} />
          ) : !products.data ? (
            <Loading />
          ) : lowStock.length === 0 ? (
            <Empty title="All products are well stocked" />
          ) : (
            <ul className="list">
              {lowStock.map((p) => (
                <li key={p.id}>
                  <div>
                    <div className="strong">{p.name}</div>
                    <div className="muted mono">{p.sku}</div>
                  </div>
                  <span className={`pill ${p.available === 0 ? 'pill-red' : 'pill-amber'}`}>
                    {p.available === 0 ? 'Out of stock' : `${p.available} available`}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="card">
          <header className="card-head">
            <h2><ClipboardList size={18} className="text-indigo" /> Awaiting action</h2>
            <button className="btn btn-ghost" onClick={() => go('reservations')}>
              Reservations <ArrowRight size={16} />
            </button>
          </header>
          {pending.error ? (
            <ErrorState message={pending.error} onRetry={pending.reload} />
          ) : !pending.data ? (
            <Loading />
          ) : pending.data.length === 0 ? (
            <Empty
              title="No pending reservations"
              action={<button className="btn btn-primary" onClick={() => go('new')}>Create reservation</button>}
            />
          ) : (
            <ul className="list">
              {pending.data.slice(0, 6).map((r) => (
                <li key={r.id}>
                  <div>
                    <div className="strong">#{r.id} · {r.customer}</div>
                    <div className="muted">{r.items.length} line(s) · {r.total_units} units</div>
                  </div>
                  <div className="right">
                    <div className="strong">{fmtMoney(r.total_amount)}</div>
                    <StatusBadge status={r.status} />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  )
}
