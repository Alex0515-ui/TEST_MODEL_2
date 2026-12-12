import { useState } from 'react'
import { AlertTriangle, Search, X } from 'lucide-react'
import { api, fmtMoney, fmtNum } from '../api'
import { useAsync, useDebounced } from '../hooks'
import { Empty, ErrorState, Loading, StockBar } from '../components/ui'

export function Inventory({ refreshKey }: { refreshKey: number }) {
  const [search, setSearch] = useState('')
  const [category, setCategory] = useState('')
  const q = useDebounced(search)
  const categories = useAsync(() => api.categories(), [refreshKey])
  const products = useAsync(() => api.products(q, category), [q, category, refreshKey])
  const filtered = !!(q || category)

  return (
    <section className="card">
      <div className="toolbar">
        <label className="search">
          <Search size={16} />
          <input
            placeholder="Search by name or SKU…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label="Search products"
          />
          {search && (
            <button className="icon-btn" onClick={() => setSearch('')} aria-label="Clear search">
              <X size={14} />
            </button>
          )}
        </label>
        <select value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Filter by category">
          <option value="">All categories</option>
          {categories.data?.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
        {products.data && <span className="muted count">{products.data.length} products</span>}
      </div>

      {products.error ? (
        <ErrorState message={products.error} onRetry={products.reload} />
      ) : !products.data ? (
        <Loading />
      ) : products.data.length === 0 ? (
        <Empty
          title="No products found"
          hint={filtered ? 'Try a different search or category.' : undefined}
          action={filtered && (
            <button className="btn btn-secondary" onClick={() => { setSearch(''); setCategory('') }}>
              Clear filters
            </button>
          )}
        />
      ) : (
        <div className={`table-wrap ${products.loading ? 'is-refreshing' : ''}`}>
          <table className="table">
            <thead>
              <tr>
                <th>Product</th>
                <th>Category</th>
                <th className="num">Price</th>
                <th className="num">On hand</th>
                <th className="num">Reserved</th>
                <th className="num">Available</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {products.data.map((p) => (
                <tr key={p.id} className={p.is_low_stock ? 'row-low' : ''}>
                  <td data-label="Product">
                    <div className="strong">{p.name}</div>
                    <div className="muted mono">{p.sku}</div>
                  </td>
                  <td data-label="Category"><span className="tag">{p.category}</span></td>
                  <td data-label="Price" className="num">{fmtMoney(p.price)}</td>
                  <td data-label="On hand" className="num">{fmtNum(p.quantity)}</td>
                  <td data-label="Reserved" className="num">
                    <div className="reserved-cell">
                      {fmtNum(p.reserved)}
                      <StockBar quantity={p.quantity} reserved={p.reserved} />
                    </div>
                  </td>
                  <td data-label="Available" className="num strong">{fmtNum(p.available)}</td>
                  <td data-label="Status">
                    {p.available === 0 ? (
                      <span className="pill pill-red"><AlertTriangle size={12} /> Out of stock</span>
                    ) : p.is_low_stock ? (
                      <span className="pill pill-amber"><AlertTriangle size={12} /> Low stock</span>
                    ) : (
                      <span className="pill pill-green">In stock</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
