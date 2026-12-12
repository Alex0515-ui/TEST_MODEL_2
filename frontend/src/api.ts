export type ReservationStatus = 'pending' | 'confirmed' | 'cancelled'

export interface Product {
  id: number
  name: string
  sku: string
  category: string
  price: string
  quantity: number
  reserved: number
  available: number
  low_stock_threshold: number
  is_low_stock: boolean
}

export interface ReservationItem {
  id: number
  product_id: number
  product_name: string
  sku: string
  quantity: number
  unit_price: string
  line_total: string
}

export interface Reservation {
  id: number
  customer: string
  status: ReservationStatus
  created_at: string
  updated_at: string
  items: ReservationItem[]
  total_units: number
  total_amount: string
}

export interface Stats {
  total_products: number
  total_units: number
  reserved_units: number
  available_units: number
  low_stock_products: number
  active_reservations: number
  confirmed_reservations: number
  cancelled_reservations: number
  inventory_value: string
}

export interface ReservationInput {
  customer: string
  items: { product_id: number; quantity: number }[]
}

export class ApiError extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response
  try {
    res = await fetch(`/api${path}`, {
      ...init,
      headers: { 'Content-Type': 'application/json', ...init?.headers },
    })
  } catch {
    throw new ApiError(0, 'Cannot reach the StockFlow server. Is the backend running?')
  }
  const body: unknown = await res.json().catch(() => null)
  if (!res.ok) {
    const detail =
      body && typeof body === 'object' && 'detail' in body && typeof body.detail === 'string'
        ? body.detail
        : `Request failed (HTTP ${res.status})`
    throw new ApiError(res.status, detail)
  }
  return body as T
}

function qs(params: Record<string, string | undefined>): string {
  const entries = Object.entries(params).filter((e): e is [string, string] => !!e[1])
  return entries.length ? `?${new URLSearchParams(entries)}` : ''
}

export const api = {
  products: (search?: string, category?: string) =>
    request<Product[]>(`/products${qs({ search, category })}`),
  categories: () => request<string[]>('/categories'),
  reservations: (status?: ReservationStatus) =>
    request<Reservation[]>(`/reservations${qs({ status })}`),
  reservation: (id: number) => request<Reservation>(`/reservations/${id}`),
  createReservation: (input: ReservationInput) =>
    request<Reservation>('/reservations', { method: 'POST', body: JSON.stringify(input) }),
  confirm: (id: number) => request<Reservation>(`/reservations/${id}/confirm`, { method: 'POST' }),
  cancel: (id: number) => request<Reservation>(`/reservations/${id}/cancel`, { method: 'POST' }),
  stats: () => request<Stats>('/stats'),
}

const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
const num = new Intl.NumberFormat('en-US')
export const fmtMoney = (v: string | number) => money.format(Number(v))
export const fmtNum = (v: number) => num.format(v)
export const fmtDate = (iso: string) =>
  new Date(iso).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })
