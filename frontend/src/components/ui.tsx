import { createContext, useCallback, useContext, useState, type ReactNode } from 'react'
import { AlertTriangle, CheckCircle2, Inbox, Loader2, RefreshCw, X, XCircle } from 'lucide-react'
import type { ReservationStatus } from '../api'

// ---------- toasts ----------

type ToastKind = 'success' | 'error'
interface Toast {
  id: number
  kind: ToastKind
  title: string
  message?: string
}

const ToastCtx = createContext<(kind: ToastKind, title: string, message?: string) => void>(() => {})
export const useToast = () => useContext(ToastCtx)

let toastSeq = 0

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([])
  const dismiss = useCallback((id: number) => setToasts((ts) => ts.filter((t) => t.id !== id)), [])
  const push = useCallback(
    (kind: ToastKind, title: string, message?: string) => {
      const id = ++toastSeq
      setToasts((ts) => [...ts.slice(-3), { id, kind, title, message }])
      setTimeout(() => dismiss(id), kind === 'error' ? 7000 : 4000)
    },
    [dismiss],
  )
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts" role="region" aria-live="polite" aria-label="Notifications">
        {toasts.map((t) => (
          <div key={t.id} className={`toast toast-${t.kind}`} role={t.kind === 'error' ? 'alert' : 'status'}>
            {t.kind === 'success' ? <CheckCircle2 size={18} /> : <XCircle size={18} />}
            <div className="toast-body">
              <strong>{t.title}</strong>
              {t.message && <span>{t.message}</span>}
            </div>
            <button className="icon-btn" onClick={() => dismiss(t.id)} aria-label="Dismiss">
              <X size={16} />
            </button>
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  )
}

// ---------- states ----------

export function Loading({ label = 'Loading…' }: { label?: string }) {
  return (
    <div className="state">
      <Loader2 className="spin" size={22} />
      <span>{label}</span>
    </div>
  )
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="state state-error">
      <AlertTriangle size={22} />
      <div>
        <strong>Something went wrong</strong>
        <p>{message}</p>
      </div>
      {onRetry && (
        <button className="btn btn-secondary" onClick={onRetry}>
          <RefreshCw size={16} /> Retry
        </button>
      )}
    </div>
  )
}

export function Empty({ title, hint, action }: { title: string; hint?: string; action?: ReactNode }) {
  return (
    <div className="state">
      <Inbox size={26} />
      <div>
        <strong>{title}</strong>
        {hint && <p>{hint}</p>}
      </div>
      {action}
    </div>
  )
}

export function StatusBadge({ status }: { status: ReservationStatus }) {
  return <span className={`badge badge-${status}`}>{status[0].toUpperCase() + status.slice(1)}</span>
}

export function StockBar({ quantity, reserved }: { quantity: number; reserved: number }) {
  const pct = quantity ? Math.min(100, (reserved / quantity) * 100) : 0
  return (
    <div className="stockbar" title={`${reserved} of ${quantity} reserved`}>
      <div style={{ width: `${pct}%` }} />
    </div>
  )
}
