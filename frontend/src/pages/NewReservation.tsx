import { useMemo, useState, type FormEvent } from 'react'
import { AlertCircle, Loader2, Minus, Plus, Search, ShoppingCart, Trash2 } from 'lucide-react'
import { api, fmtMoney, fmtNum, type Product } from '../api'
import { useAsync } from '../hooks'
import { Empty, ErrorState, Loading, useToast } from '../components/ui'
import type { Page } from '../App'

interface Line {
  productId: number
  quantity: number
}

interface Props {
  refreshKey: number
  onChanged: () => void
  go: (p: Page) => void
}

export function NewReservation({ refreshKey, onChanged, go }: Props) {
  const toast = useToast()
  const products = useAsync(() => api.products(), [refreshKey])
  const [customer, setCustomer] = useState('')
  const [lines, setLines] = useState<Line[]>([])
  const [filter, setFilter] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [serverError, setServerError] = useState<string>()

  const byId = useMemo(() => new Map((products.data ?? []).map((p) => [p.id, p])), [products.data])
  const inCart = new Set(lines.map((l) => l.productId))
  const picker = (products.data ?? []).filter(
    (p) => !inCart.has(p.id) && `${p.name} ${p.sku}`.toLowerCase().includes(filter.trim().toLowerCase()),
  )

  const lineErrors = lines.map((l) => {
    const p = byId.get(l.productId)
    if (!p) return 'Product no longer exists'
    if (!Number.isInteger(l.quantity) || l.quantity < 1) return 'Quantity must be at least 1'
    if (l.quantity > p.available) return `Only ${p.available} available`
    return null
  })
  const total = lines.reduce((sum, l) => sum + Number(byId.get(l.productId)?.price ?? 0) * (l.quantity || 0), 0)
  const units = lines.reduce((s, l) => s + (l.quantity || 0), 0)
  const canSubmit = customer.trim().length > 0 && lines.length > 0 && lineErrors.every((e) => !e) && !submitting

  const add = (p: Product) => setLines((ls) => [...ls, { productId: p.id, quantity: 1 }])
  const setQty = (id: number, q: number) =>
    setLines((ls) => ls.map((l) => (l.productId === id ? { ...l, quantity: q } : l)))
  const remove = (id: number) => setLines((ls) => ls.filter((l) => l.productId !== id))

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!canSubmit) return
    setSubmitting(true)
    setServerError(undefined)
    try {
      const r = await api.createReservation({
        customer: customer.trim(),
        items: lines.map((l) => ({ product_id: l.productId, quantity: l.quantity })),
      })
      toast('success', `Reservation #${r.id} created`, `${r.total_units} units held for ${r.customer}.`)
      setLines([])
      setCustomer('')
      onChanged()
      go('reservations')
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      setServerError(msg)
      toast('error', 'Reservation rejected', msg)
      onChanged() // stock may have changed elsewhere; refresh availability
    } finally {
      setSubmitting(false)
    }
  }

  if (products.error) return <ErrorState message={products.error} onRetry={products.reload} />
  if (!products.data) return <Loading />

  return (
    <form className="grid-new" onSubmit={submit}>
      <section className="card">
        <header className="card-head">
          <h2>Add products</h2>
        </header>
        <label className="search">
          <Search size={16} />
          <input placeholder="Filter products…" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filter products" />
        </label>
        {picker.length === 0 ? (
          <Empty title={lines.length === products.data.length ? 'All products added' : 'No matching products'} />
        ) : (
          <ul className="list picker">
            {picker.map((p) => (
              <li key={p.id}>
                <div>
                  <div className="strong">{p.name}</div>
                  <div className="muted"><span className="mono">{p.sku}</span> · {fmtMoney(p.price)}</div>
                </div>
                <div className="right-row">
                  <span className={`pill ${p.available === 0 ? 'pill-red' : p.is_low_stock ? 'pill-amber' : 'pill-green'}`}>
                    {fmtNum(p.available)} avail.
                  </span>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={p.available === 0}
                    onClick={() => add(p)}
                    aria-label={`Add ${p.name}`}
                  >
                    <Plus size={14} /> Add
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card summary">
        <header className="card-head">
          <h2><ShoppingCart size={18} className="text-indigo" /> Reservation</h2>
        </header>
        <label className="field">
          <span>Customer / reference</span>
          <input
            value={customer}
            onChange={(e) => setCustomer(e.target.value)}
            placeholder="e.g. Acme Corp — PO 4471"
            maxLength={200}
            required
          />
        </label>

        {lines.length === 0 ? (
          <Empty title="No items yet" hint="Add products from the list to start a reservation." />
        ) : (
          <ul className="lines">
            {lines.map((l, idx) => {
              const p = byId.get(l.productId)
              const err = lineErrors[idx]
              return (
                <li key={l.productId} className={err ? 'has-error' : ''}>
                  <div className="line-main">
                    <div>
                      <div className="strong">{p?.name ?? `Product #${l.productId}`}</div>
                      <div className="muted">
                        {p ? `${fmtMoney(p.price)} · ${fmtNum(p.available)} available` : ''}
                      </div>
                    </div>
                    <button type="button" className="icon-btn danger" onClick={() => remove(l.productId)} aria-label="Remove line">
                      <Trash2 size={16} />
                    </button>
                  </div>
                  <div className="line-controls">
                    <div className="stepper">
                      <button type="button" onClick={() => setQty(l.productId, Math.max(1, (l.quantity || 1) - 1))} aria-label="Decrease">
                        <Minus size={14} />
                      </button>
                      <input
                        type="number"
                        min={1}
                        max={p?.available}
                        value={Number.isNaN(l.quantity) ? '' : l.quantity}
                        onChange={(e) => setQty(l.productId, e.target.valueAsNumber)}
                        aria-label="Quantity"
                      />
                      <button type="button" onClick={() => setQty(l.productId, (l.quantity || 0) + 1)} aria-label="Increase">
                        <Plus size={14} />
                      </button>
                    </div>
                    <span className="strong">{p ? fmtMoney(Number(p.price) * (l.quantity || 0)) : '—'}</span>
                  </div>
                  {err && <div className="field-error"><AlertCircle size={14} /> {err}</div>}
                </li>
              )
            })}
          </ul>
        )}

        {serverError && (
          <div className="alert" role="alert">
            <AlertCircle size={16} /> {serverError}
          </div>
        )}

        <div className="totals">
          <div><span className="muted">Units</span><span>{fmtNum(units)}</span></div>
          <div className="grand"><span>Total</span><span>{fmtMoney(total)}</span></div>
        </div>
        <button type="submit" className="btn btn-primary btn-block" disabled={!canSubmit}>
          {submitting ? <Loader2 className="spin" size={16} /> : <ShoppingCart size={16} />}
          Create reservation
        </button>
      </section>
    </form>
  )
}
