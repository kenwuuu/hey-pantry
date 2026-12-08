import type { InventoryItem, StockStatus } from '../contracts/inventory'

export const EXPIRING_WITHIN_DAYS = 7

export function daysUntil(iso: string | null, now = new Date()): number | null {
  if (!iso) return null
  const d = new Date(iso + 'T00:00:00')
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  return Math.round((d.getTime() - today.getTime()) / 86400000)
}

/** DER: stock status from quantity, reorder level and expiry. Expiry dominates. */
export function stockStatus(item: InventoryItem, now = new Date()): StockStatus {
  const days = daysUntil(item.expiresOn, now)
  if (days !== null && days < 0) return 'expired'
  if (item.quantity <= 0) return 'out'
  if (days !== null && days <= EXPIRING_WITHIN_DAYS) return 'expiring'
  if (item.reorderAt > 0 && item.quantity <= item.reorderAt) return 'low'
  return 'ok'
}

/** Case-insensitive fuzzy lookup by name: exact, then contains, then token overlap. */
export function findItem(items: InventoryItem[], query: string): InventoryItem | null {
  const q = query.toLowerCase().trim().replace(/s$/, '')
  if (!q) return null
  const exact = items.find((i) => i.name.toLowerCase() === q || i.name.toLowerCase() === q + 's')
  if (exact) return exact
  const contains = items.find((i) => i.name.toLowerCase().includes(q))
  if (contains) return contains
  const tokens = q.split(' ').filter((t) => t.length > 2)
  let best: InventoryItem | null = null
  let bestScore = 0
  for (const i of items) {
    const name = i.name.toLowerCase()
    const score = tokens.filter((t) => name.includes(t.replace(/s$/, ''))).length
    if (score > bestScore) {
      best = i
      bestScore = score
    }
  }
  return best
}
