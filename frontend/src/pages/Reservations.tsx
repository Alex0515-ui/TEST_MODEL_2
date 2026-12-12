import { useEffect, useState } from 'react'
import { Check, ChevronRight, Loader2, Plus, X } from 'lucide-react'
import { api, fmtDate, fmtMoney, fmtNum, type Reservation, type ReservationStatus } from '../api'
import { useAsync } from '../hooks'
import { Empty, ErrorState, Loading, StatusBadge, useToast } from '../components/ui'
import type { Page } from '../App'

const FILTERS: { value: ReservationStatus | ''; label: string }[] = [
  { value: '', label: 'All' },
  { value: 'pending', label: 'Pending' },
  { value: 'confirmed', label: 'Confirmed' },
  { value: 'cancelled', label: 'Cancelled' },
]

interface Props {
  refreshKey: number
  onChanged: () => void
  go: (p: Page) => void
}

export function Reservations({ refreshKey, onChanged, go }: Props) {
  const [status, setStatus] = useState<ReservationStatus | ''>('')
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const list = useAsync(() => api.reservations(status || undefined), [status, refreshKey])

  return (
    <div className="stack">
      <section className="card">
        <div className="toolbar">
          <div className="segmented" role="tablist" aria-label="Filter by status">
            {FILTERS.map((f) => (
              <button
                key={f.value}
                role="tab"
                aria-selected={status === f.value}
                className={status === f.value ? 'active' : ''}
                onClick={() => setStatus(f.value)}
              >
                {f.label}
              </button>
            ))}
          </div>
          <span className="spacer" />
          <button className="btn btn-primary" onClick={() => go('new')}>
            <Plus size={16} /> New reservation
          </button>
        </div>

        {list.error ? (
          <ErrorState message={list.error} onRetry={list.reload} />
        ) : !list.data ? (
          <Loading />
        ) : list.data.length === 0 ? (
          <Empty
            title={status ? `No ${status} reservations` : 'No reservations yet'}
            hint="Reservations hold stock for a customer until they are confirmed or cancelled."
          />
        ) : (
          <div className={`table-wrap ${list.loading ? 'is-refreshing' : ''}`}>
            <table className="table table-click">
              <thead>
                <tr>
                  <th>ID</th>
                  <th>Customer</th>
                  <th>Created</th>
                  <th className="num">Lines</th>
                  <th className="num">Units</th>
                  <th className="num">Total</th>
                  <th>Status</th>
                  <th aria-label="Open" />
                </tr>
              </thead>
              <tbody>
                {list.data.map((r) => (
                  <tr
                    key={r.id}
                    onClick={() => setSelectedId(r.id)}
                    tabIndex={0}
                    onKeyDown={(e) => e.key === 'Enter' && setSelectedId(r.id)}
                    className={r.id === selectedId ? 'row-selected' : ''}
                  >
                    <td data-label="ID" className="mono strong">#{r.id}</td>
                    <td data-label="Customer">{r.customer}</td>
                    <td data-label="Created" className="muted">{fmtDate(r.created_at)}</td>
                    <td data-label="Lines" className="num">{r.items.length}</td>
                    <td data-label="Units" className="num">{fmtNum(r.total_units)}</td>
                    <td data-label="Total" className="num strong">{fmtMoney(r.total_amount)}</td>
                    <td data-label="Status"><StatusBadge status={r.status} /></td>
                    <td className="chev"><ChevronRight size={16} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {selectedId !== null && (
        <ReservationDrawer
          id={selectedId}
          refreshKey={refreshKey}
          onClose={() => setSelectedId(null)}
          onChanged={onChanged}
        />
      )}
    </div>
  )
}

function ReservationDrawer({
  id,
  refreshKey,
  onClose,
  onChanged,
}: {
  id: number
  refreshKey: number
  onClose: () => void
  onChanged: () => void
}) {
  const detail = useAsync(() => api.reservation(id), [id, refreshKey])
  const [override, setOverride] = useState<Reservation>()
  useEffect(() => setOverride(undefined), [detail.data])
  const r = override ?? detail.data

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div className="overlay" onClick={onClose}>
      <aside className="drawer" role="dialog" aria-modal="true" aria-label={`Reservation ${id}`} onClick={(e) => e.stopPropagation()}>
        {detail.error && !r ? (
          <>
            <div className="drawer-head">
              <h2>Reservation #{id}</h2>
              <button className="icon-btn" onClick={onClose} aria-label="Close"><X size={18} /></button>
            </div>
            <ErrorState message={detail.error} onRetry={detail.reload} />
          </>
        ) : !r ? (
          <Loading />
        ) : (
          <DrawerBody r={r} onClose={onClose} onChanged={onChanged} onUpdated={setOverride} />
        )}
      </aside>
    </div>
  )
}

function DrawerBody({
  r,
  onClose,
  onChanged,
  onUpdated,
}: {
  r: Reservation
  onClose: () => void
  onChanged: () => void
  onUpdated: (r: Reservation) => void
}) {
  const toast = useToast()
  const [busy, setBusy] = useState<'confirm' | 'cancel' | null>(null)

  async function act(action: 'confirm' | 'cancel') {
    if (action === 'cancel' && !window.confirm(`Cancel reservation #${r.id}? Reserved stock will be released.`)) return
    setBusy(action)
    try {
      onUpdated(await (action === 'confirm' ? api.confirm(r.id) : api.cancel(r.id)))
      toast(
        'success',
        action === 'confirm' ? `Reservation #${r.id} confirmed` : `Reservation #${r.id} cancelled`,
        action === 'confirm' ? 'Stock has been shipped out of inventory.' : 'Reserved stock was released.',
      )
    } catch (e) {
      toast('error', `Could not ${action} reservation #${r.id}`, e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(null)
      onChanged()
    }
  }

  return (
    <>
        <header className="drawer-head">
          <div>
            <div className="muted">Reservation</div>
            <h2>#{r.id} · {r.customer}</h2>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Close"><X size={18} /></button>
        </header>

        <div className="drawer-meta">
          <div><span className="muted">Status</span><StatusBadge status={r.status} /></div>
          <div><span className="muted">Created</span>{fmtDate(r.created_at)}</div>
          <div><span className="muted">Updated</span>{fmtDate(r.updated_at)}</div>
        </div>

        <table className="table compact">
          <thead>
            <tr>
              <th>Item</th>
              <th className="num">Qty</th>
              <th className="num">Unit</th>
              <th className="num">Total</th>
            </tr>
          </thead>
          <tbody>
            {r.items.map((i) => (
              <tr key={i.id}>
                <td>
                  <div className="strong">{i.product_name}</div>
                  <div className="muted mono">{i.sku}</div>
                </td>
                <td className="num">{i.quantity}</td>
                <td className="num">{fmtMoney(i.unit_price)}</td>
                <td className="num strong">{fmtMoney(i.line_total)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td>Total</td>
              <td className="num">{r.total_units}</td>
              <td />
              <td className="num">{fmtMoney(r.total_amount)}</td>
            </tr>
          </tfoot>
        </table>

        {r.status === 'pending' ? (
          <footer className="drawer-actions">
            <button className="btn btn-danger-ghost" disabled={!!busy} onClick={() => act('cancel')}>
              {busy === 'cancel' ? <Loader2 className="spin" size={16} /> : <X size={16} />} Cancel reservation
            </button>
            <button className="btn btn-primary" disabled={!!busy} onClick={() => act('confirm')}>
              {busy === 'confirm' ? <Loader2 className="spin" size={16} /> : <Check size={16} />} Confirm
            </button>
          </footer>
        ) : (
          <p className="muted note">This reservation is {r.status} and can no longer be changed.</p>
        )}
    </>
  )
}
