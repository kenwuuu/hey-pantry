import type { InventoryItem } from '../contracts/inventory'
import { seedInventory } from '../config/seedInventory'

/**
 * Storage seam for inventory. The UI and the voice executor depend on this
 * interface only. LocalInventoryRepository backs simulation; the HTTP
 * implementation talks to the FastAPI + SQLite service that replaces Airtable.
 */
export interface InventoryRepository {
  readonly kind: 'local' | 'http'
  list(): Promise<InventoryItem[]>
  upsert(item: InventoryItem): Promise<InventoryItem>
  remove(id: string): Promise<void>
}

const KEY = 'heypantry.inventory.v1'

export class LocalInventoryRepository implements InventoryRepository {
  readonly kind = 'local' as const
  private items: InventoryItem[]

  constructor() {
    let stored: InventoryItem[] | null = null
    try {
      const raw = globalThis.localStorage?.getItem(KEY)
      stored = raw ? (JSON.parse(raw) as InventoryItem[]) : null
    } catch {
      stored = null
    }
    this.items = stored ?? seedInventory()
  }

  private persist() {
    try {
      globalThis.localStorage?.setItem(KEY, JSON.stringify(this.items))
    } catch {
      /* storage full or unavailable: keep in memory */
    }
  }

  async list() {
    return this.items.map((i) => ({ ...i }))
  }

  async upsert(item: InventoryItem) {
    const next = { ...item, updatedAt: new Date().toISOString() }
    const i = this.items.findIndex((x) => x.id === item.id)
    if (i >= 0) this.items[i] = next
    else this.items.push(next)
    this.persist()
    return next
  }

  async remove(id: string) {
    this.items = this.items.filter((i) => i.id !== id)
    this.persist()
  }

  /** Restores the seed data set. */
  reset() {
    this.items = seedInventory()
    this.persist()
  }
}

/** REST client for the FastAPI inventory service (see docs/backend-integration.md). */
export class HttpInventoryRepository implements InventoryRepository {
  readonly kind = 'http' as const
  private baseUrl: string
  constructor(baseUrl: string) {
    this.baseUrl = baseUrl
  }

  private async req<T>(path: string, init?: RequestInit): Promise<T> {
    const r = await fetch(`${this.baseUrl}${path}`, { headers: { 'content-type': 'application/json' }, ...init })
    if (!r.ok) throw new Error(`${init?.method ?? 'GET'} ${path} → ${r.status}`)
    return r.status === 204 ? (undefined as T) : ((await r.json()) as T)
  }

  list() {
    return this.req<InventoryItem[]>('/api/inventory')
  }
  upsert(item: InventoryItem) {
    return this.req<InventoryItem>(`/api/inventory/${encodeURIComponent(item.id)}`, { method: 'PUT', body: JSON.stringify(item) })
  }
  async remove(id: string) {
    await this.req<void>(`/api/inventory/${encodeURIComponent(id)}`, { method: 'DELETE' })
  }
}

export function newItemId(): string {
  return `inv-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e4).toString(36)}`
}
