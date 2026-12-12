import { useCallback, useEffect, useState } from 'react'
import { ClipboardList, LayoutDashboard, Package, PlusCircle, RefreshCw } from 'lucide-react'
import { ToastProvider } from './components/ui'
import { Dashboard } from './pages/Dashboard'
import { Inventory } from './pages/Inventory'
import { Reservations } from './pages/Reservations'
import { NewReservation } from './pages/NewReservation'

export type Page = 'dashboard' | 'inventory' | 'reservations' | 'new'

const NAV: { id: Page; label: string; icon: typeof Package; subtitle: string }[] = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, subtitle: 'Overview of stock and reservation activity' },
  { id: 'inventory', label: 'Inventory', icon: Package, subtitle: 'On-hand, reserved and available stock per product' },
  { id: 'reservations', label: 'Reservations', icon: ClipboardList, subtitle: 'Review, confirm or cancel stock holds' },
  { id: 'new', label: 'New Reservation', icon: PlusCircle, subtitle: 'Hold stock for a customer order' },
]

const pageFromHash = (): Page => {
  const h = window.location.hash.slice(1)
  return NAV.some((n) => n.id === h) ? (h as Page) : 'dashboard'
}

export default function App() {
  const [page, setPage] = useState<Page>(pageFromHash)
  const [refreshKey, setRefreshKey] = useState(0)
  const refresh = useCallback(() => setRefreshKey((k) => k + 1), [])

  useEffect(() => {
    const onHash = () => setPage(pageFromHash())
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  const go = useCallback((p: Page) => {
    window.location.hash = p
    setPage(p)
  }, [])

  const current = NAV.find((n) => n.id === page)!

  return (
    <ToastProvider>
      <div className="shell">
        <aside className="sidebar">
          <div className="brand">
            <div className="logo"><Package size={18} /></div>
            <span>StockFlow</span>
          </div>
          <nav>
            {NAV.map((n) => (
              <a
                key={n.id}
                href={`#${n.id}`}
                aria-label={n.label}
                title={n.label}
                className={page === n.id ? 'active' : ''}
                aria-current={page === n.id ? 'page' : undefined}
              >
                <n.icon size={18} />
                <span>{n.label}</span>
              </a>
            ))}
          </nav>
        </aside>

        <main className="main">
          <header className="page-head">
            <div>
              <h1>{current.label}</h1>
              <p className="muted">{current.subtitle}</p>
            </div>
            <button className="btn btn-secondary" onClick={refresh} title="Reload data">
              <RefreshCw size={16} /> <span className="hide-sm">Refresh</span>
            </button>
          </header>

          {page === 'dashboard' && <Dashboard refreshKey={refreshKey} go={go} />}
          {page === 'inventory' && <Inventory refreshKey={refreshKey} />}
          {page === 'reservations' && <Reservations refreshKey={refreshKey} onChanged={refresh} go={go} />}
          {page === 'new' && <NewReservation refreshKey={refreshKey} onChanged={refresh} go={go} />}
        </main>
      </div>
    </ToastProvider>
  )
}
